import assert from 'node:assert/strict';
import { auditScreen } from '../acceptance/accessibility.mjs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { chromium } from 'playwright';
import { searchPlatform } from '../../examples/next/platform.ts';
import { createWorkIndex } from '../work-index.mjs';
import { openQueue } from '../../worker/queue.mts';

const frontend = fileURLToPath(new URL('../../.tmp/d22-stage/apps/frontend/', import.meta.url));
const host = createRequire(resolve('package.json'));
assert.equal(host('./package.json').name, '@almadar-platform/strapi');
const prefix = process.env.DISCOVERY_TEST_INDEX;
assert.match(prefix, /^discovery-[0-9a-f]{16}-smoke$/);
assert.match(process.env.DISCOVERY_TEST_ENDPOINT, /^http:\/\/127\.0\.0\.1:\d+$/);
const app = host('@strapi/strapi').createStrapi({ serveAdminPanel: false });

async function seed() {
  const plugin = app.plugin('discovery');
  const sync = plugin.service('publicationSync');
  await sync.enable({ prefix, generation: 'g1' });
  await createWorkIndex(app, plugin.service('connection').indexingClient(), prefix);
  const publish = (kind, data) => app.documents('api::' + kind + '.' + kind).create({ status: 'published', data });
  // The comparison backend has a separate empty index with its own sort field.
  await plugin.service('connection').indexingClient().indices.create({
    index: prefix + '-comparison', body: { mappings: { properties: { result_title_en: { type: 'keyword' } } } },
  });
  const type = await publish('work-type', { labelEn: 'Manuscripts', labelAr: 'مخطوطات', slug: 'manuscripts' });
  const museum = await publish('institution', { nameEn: 'Museum', nameAr: 'المتحف' });
  for (let n = 1; n <= 25; n++) {
    const code = 'MS-' + n;
    await publish('work', {
      titleEn: 'Manuscript ' + n, ...(n > 2 && { titleAr: 'مخطوطة ' + n }),
      earliestDate: 1500, latestDate: 1520, iabCode: code, workType: type.documentId,
      institution: museum.documentId, reviewNotes: 'PRIVATE',
      identifiers: [{ type: 'IAB', value: code, preferred: true }],
    });
  }
  const db = app.db.connection;
  // Minimal search columns for the previous backend in this disposable database.
  for (const table of ['works', 'curated_stories']) {
    await db.raw(`alter table ${table}
      add column search_vector_en tsvector generated always as (to_tsvector('english', coalesce(title_en,''))) stored,
      add column search_vector_ar tsvector generated always as (to_tsvector('simple', coalesce(title_ar,''))) stored,
      add column search_normalized_title text generated always as (lower(coalesce(title_en,''))) stored,
      add column search_normalized_text text generated always as (lower(coalesce(title_en,''))) stored`);
  }
  const { id: work_id } = await db('works').whereNotNull('published_at').first();
  // Published images are separate from the projection. Prefer the first
  // visible image even when a hidden one has an earlier sequence number.
  const [{ id: asset }] = await db('iiif_assets').insert({ published_at: db.fn.now() }).returning('id');
  await db('iiif_assets_work_lnk').insert({ iiif_asset_id: asset, work_id });
  for (const hidden of [false, true]) {
    const [{ id: image }] = await db('iiif_images').insert({
      published_at: db.fn.now(), is_visible: !hidden, sequence: hidden ? 1 : 2,
      cantaloupe_identifier: hidden ? 'PRIVATE' : 'sample', thumbnail_url: hidden ? '/PRIVATE' : '/thumb.jpg',
      width: 480, height: 320,
    }).returning('id');
    await db('iiif_images_iiif_asset_lnk').insert({ iiif_asset_id: asset, iiif_image_id: image });
    const slug = hidden ? 'hidden' : 'story';
    const [{ id }] = await db('curated_stories').insert({ document_id: slug, title_en: 'Manuscript story',
      slug, published_at: db.fn.now(), hide_from_listings: hidden }).returning('id');
    await db('curated_stories_works_lnk').insert({ curated_story_id: id, work_id });
  }
  const provider = plugin.service('embedding');
  provider.enabled = () => true;
  const vector = Array(768).fill(0);
  vector[0] = 1;
  provider.query = async text => {
    if (text === 'manuscript') throw new Error('PRIVATE');
    return { fingerprint: provider.fingerprint, vector };
  };
  provider.passages = async inputs => inputs.map(input => ({
    fingerprint: provider.fingerprint, digest: provider.workPassage(input).digest, vector,
    inputTokens: 9, usedTokens: 9, truncated: false, templateTruncated: false,
  }));
  const { revisionId: parent, epoch, config } = await sync.release();
  const { id: revision } = await sync.revisions.save({
    parent, epoch, config: { ...config, rankedProfiles: ['hybrid'] },
  }, 'editor');
  await sync.revisions.submit({ revision }, 'editor');
  await sync.begin('g22', revision);
  while (!(await sync.step('g22')).ready) { /* copy batches */ }
  for (let n = 0; n < 25; n++) assert.equal(await sync.vectors.process(), 'embedded');
  await sync.publish({ parent, epoch, revision, generation: 'g22', reason: 'Disposable pilot' }, 'publisher');
  console.log('D22 published 25 synthetic Works with controlled bilingual vectors');
}

async function withNext(profile, run) {
  const child = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '-H', '127.0.0.1', '-p', '0'], {
    cwd: frontend, stdio: ['ignore', 'pipe', 'inherit'],
    env: {
      PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP,
      NODE_ENV: 'production', NEXT_TELEMETRY_DISABLED: '1', SITE_URL: 'http://127.0.0.1',
      STRAPI_INTERNAL_URL: 'http://127.0.0.1:' + app.server.httpServer.address().port,
      SEARCH_DATABASE_HOST: '127.0.0.1', SEARCH_DATABASE_USERNAME: 'discovery', SEARCH_DATABASE_NAME: 'discovery',
      SEARCH_DATABASE_PASSWORD: process.env.DISCOVERY_TEST_PASSWORD, SEARCH_DATABASE_PORT: process.env.DISCOVERY_PG_PORT,
      OPENSEARCH_URL: process.env.DISCOVERY_TEST_ENDPOINT, OPENSEARCH_INDEX: prefix + '-comparison',
      DISCOVERY_SEARCH_PROFILE: profile,
    },
  });
  const exited = once(child, 'exit');
  try {
    const origin = await new Promise((resolve, reject) => {
      let log = '';
      const timeout = setTimeout(() => reject(new Error('Next start timeout')), 30000);
      exited.then(() => { clearTimeout(timeout); reject(new Error('Next stopped')); });
      child.stdout.on('data', chunk => {
        log += chunk;
        const url = log.match(/http:\/\/127\.0\.0\.1:\d+/);
        if (url && log.includes('Ready')) { clearTimeout(timeout); resolve(url[0]); }
      });
    });
    const get = async (params, status = 200) => {
      const res = await fetch(origin + '/api/v1/search?' + params);
      const data = await res.json();
      assert.equal(res.status, status, params + ' ' + JSON.stringify(data).slice(0, 100));
      assert.doesNotMatch(JSON.stringify(data), /PRIVATE|_source|vector|fingerprint|127\.0\.0\.1/);
      return data;
    };
    await run(get, origin);
  } finally {
    if (child.exitCode === null) child.kill();
    await exited;
  }
}

const params = 'type=manuscripts&backend=discovery&q=Manuscript';
async function browserTest(origin) {
  const browser = await chromium.launch();
  try {
    for (const lang of ['en', 'ar']) {
      const page = await browser.newPage({ viewport: { width: 1440, height: 1040 } });
      page.setDefaultTimeout(12000);
      await page.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
      const url = origin + '/' + lang + '/search?view=list&type=manuscripts&q=Manuscript';
      await page.goto(url);
      const button = page.getByRole('button', { name: 'Discovery', exact: true });
      await button.press('Enter');
      // The platform briefly mounts the outgoing and incoming routes together.
      const count = async () => {
        await page.waitForFunction(() => document.querySelectorAll('.search-page__count').length === 1 &&
          document.querySelector('.search-page__count[aria-live]') !== null);
        return page.locator('.search-page__count[aria-live]').innerText();
      };
      const scope = page.locator('.search-page__scope');
      await scope.getByText(/100/).waitFor();
      assert.match(await count(), /25/);
      assert.equal(await page.locator('html').getAttribute('dir'), lang === 'ar' ? 'rtl' : 'ltr');
      const sidebar = await page.locator('.search-page__sidebar').boundingBox();
      assert.equal(sidebar.x > (await scope.boundingBox()).x, lang === 'ar');
      if (lang === 'ar') await scope.getByText(/بالإنجليزية/).waitFor();
      await page.evaluate(() => document.fonts.ready);
      await auditScreen(page, 'pilot', lang);
      await page.screenshot({ path: fileURLToPath(new URL('../../test-results/pilot-' + lang + '.png', import.meta.url)), animations: 'disabled' });
      await page.locator('.search-pagination__step').last().press('Enter');
      await page.waitForURL(/snapshot=/);
      await page.waitForFunction(() => document.querySelectorAll('.search-result-row').length === 1);
      // Replay a valid token with a changed query, then restart with the keyboard.
      const changed = new URL(page.url());
      changed.searchParams.set('q', 'Manuscript 1');
      await page.goto(changed.href);
      const restart = page.locator('.search-page__results [role=alert] button');
      await restart.waitFor();
      assert.equal(await page.locator('.search-result-row').count(), 0);
      await restart.press('Enter');
      await scope.getByText(/100/).waitFor();
      assert.ok(!new URL(page.url()).searchParams.has('snapshot'));
      await page.goto(url.replace('Manuscript', 'manuscript') + '&backend=discovery');
      await scope.getByText(lang === 'ar' ? /البحث الدلالي/ : /Semantic search/).waitFor();
      assert.match(await count(), /25/);
      await auditScreen(page, 'pilot-fallback', lang);
      await page.screenshot({ path: fileURLToPath(new URL('../../test-results/pilot-fallback-' + lang + '.png', import.meta.url)), animations: 'disabled' });
      await page.close();
      console.log('D22', lang, 'keyboard, layout, count, paging and fallback passed');
    }
  } finally { await browser.close(); }
}

try {
  await app.load();
  await app.listen();
  await seed();
  await withNext('hybrid', async (get, origin) => {
    assert.equal((await get('backend=opensearch&type=manuscripts')).meta.total, 0);
    assert.equal((await get('type=manuscripts')).meta.total, 25);
    const first = await get(params + '&pageSize=1');
    assert.equal(first.meta.scope, 'candidates');
    assert.equal(first.meta.total, 25);
    assert.equal(first.facets.find(f => f.key === 'type').terms[0].count, 25);
    assert.equal(first.results[0].href, '/en/objects/' + first.results[0].iabCode);
    const next = params + '&pageSize=1&page=2&snapshot=' + first.meta.snapshot;
    assert.notEqual((await get(next)).results[0].id, first.results[0].id);
    assert.equal((await get(params + '&locale=ar&dateFrom=1520&dateTo=1520&institution=المتحف')).meta.total, 25);
    const mixed = await get(params + '&type=story&pageSize=30');
    assert.equal(mixed.meta.total, 26);
    assert.deepEqual(mixed.results.filter(r => r.type === 'curated-story').map(r => r.id), ['story']);
    assert.equal((await get(params + '&pageSize=49')).meta.scope, undefined);
    const all = await get(params + '&pageSize=48');
    const image = all.results.find(item => item.cantaloupeId);
    assert.equal(image.thumbnailUrl, '/thumb.jpg');
    assert.deepEqual(image.cantaloupeIntrinsic, { width: 480, height: 320 });
    const arabic = await searchPlatform(origin, { q: 'مخطوطة', locale: 'ar', type: ['manuscripts'], pageSize: 48 });
    assert.equal(arabic.restart, false);
    assert.equal(arabic.items.filter(item => item.language === 'en').length, 2);
    const outage = await get(params.replace('Manuscript', 'manuscript'));
    assert.equal(outage.meta.scope, 'all');
    assert.equal(outage.meta.warning, 'semantic_unavailable');
    await browserTest(origin);
    const reader = app.plugin('discovery').service('connection').readClient();
    const search = reader.search;
    reader.search = async () => { throw new Error('PRIVATE failure'); };
    try { assert.deepEqual(await get(params, 503), { error: 'search_unavailable' }); }
    finally { reader.search = search; }
    await app.documents('api::work.work').unpublish({ documentId: first.results[0].id });
    assert.deepEqual(await get(next, 409), { error: 'results_changed' });
    assert.equal((await get(params)).meta.total, 24);
  });
  const pending = () => app.db.connection('discovery_sync.state').where({ dirty: true }).orderBy('document_id');
  const before = await pending();
  assert.ok(before.length);
  await withNext('', async get => {
    assert.equal((await get('backend=opensearch&type=manuscripts')).meta.total, 0);
    const original = await get(params);
    assert.equal(original.meta.total, 24);
    assert.equal(original.meta.scope, undefined);
    assert.equal((await get('q=Manuscript&type=story')).meta.total, 1);
    assert.deepEqual(await pending(), before);
    console.log('D22 public withdrawal, same-build rollback and unchanged pending jobs passed');

    // Keep serving PostgreSQL while the original outbox and its retained
    // generation catch up. Re-enable the pilot only after a clean scan.
    const plugin = app.plugin('discovery');
    const sync = plugin.service('publicationSync');
    const queue = await openQueue(app);
    try {
      while (await queue.dispatch()) assert.ok(['indexed', 'removed'].includes(await queue.consume()));
    } finally { await queue.close(); }
    assert.deepEqual(await pending(), []);
    const { index } = await sync.release();
    await plugin.service('connection').indexingClient().indices.refresh({ index });
    const scan = await sync.reconcile();
    assert.equal(scan.scanned, 25);
    assert.equal(scan.pending + scan.queued + scan.drift + scan.quarantined, 0);
    assert.equal((await get(params)).meta.total, 24);
  });
  await withNext('lexical', async get => {
    const recovered = await get(params);
    assert.equal(recovered.meta.total, 24);
    assert.equal(recovered.meta.scope, 'all');
    assert.equal(recovered.meta.effectiveMode, 'lexical');
  });
  console.log('D25 PostgreSQL fallback, continued delivery, reconciliation and lexical restart passed');
} finally { await app.destroy(); }
