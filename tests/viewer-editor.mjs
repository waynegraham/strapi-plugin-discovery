// Fresh Strapi processes share only this disposable harness project.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { projectWork } from '../scripts/platform-index.mjs';
import { openViewerEditor, seedViewer } from '../scripts/platform-viewer.mjs';
import { login } from './access.mjs';

const prefix = process.env.DISCOVERY_TEST_INDEX;
assert.match(prefix, /^discovery-[0-9a-f]{16}-smoke$/);
assert.match(process.env.DISCOVERY_TEST_ENDPOINT, /^http:\/\/127\.0\.0\.1:\d+$/);
assert.equal(process.env.DISCOVERY_TEST_SYNC, '0');
const phase = process.argv[2];
const first = phase === 'first';
const legacy = phase === 'legacy' || phase === 'restore-legacy';
if (legacy) process.env.DISCOVERY_TEST_RANKING = '0';
const rows = [{ documentId: 'book1', iabCode: 'TEST-1', titleEn: 'Folio', titleAr: 'ورقة',
  descriptionEn: null, descriptionAr: null, earliestDate: null, latestDate: null,
  originEn: 'Cairo', originAr: 'القاهرة',
  relations: [{ kind: 'institution', documentId: 'library', labelEn: 'Library', labelAr: 'مكتبة' },
    { kind: 'material', documentId: 'ink', labelEn: 'Ink', labelAr: 'حبر', qualifier: 'medium' },
    { kind: 'material', documentId: 'paper', labelEn: 'PRIVATE', qualifier: 'support' },
    { kind: 'material', documentId: 'unknown', labelEn: 'PRIVATE', qualifier: ' medium ' },
    { kind: 'workType', documentId: 'book', labelEn: 'Codex', qualifier: 'codex' },
    { kind: 'agent', documentId: 'maker', labelEn: 'Salīm', labelAr: 'سليم', roleId: 'r1', roleEn: 'Maker' },
    { kind: 'agent', documentId: 'editor', labelEn: 'PRIVATE', roleId: 'r2', roleEn: 'Editor' },
    { kind: 'agent', documentId: 'hidden', labelEn: 'PRIVATE' }] }];
const app = createRequire(import.meta.url)('@strapi/strapi').createStrapi();
try {
  await app.load();
  await seedViewer(app, 'synthetic', phase === 'legacy' ? () => rows.map(row => projectWork(row)) : assert.fail);
  const plugin = app.plugin('discovery');
  const catalog = plugin.service('catalogSearch');
  assert.equal(await openViewerEditor(app, prefix, rows.map(row => projectWork(row, !legacy))), rows.length);
  const sync = plugin.service('publicationSync');
  assert.equal(sync.enabled(), false);
  assert.throws(() => sync.reconcile(), /disabled/);
  await assert.rejects(sync.beginVectors('g9'), /Local releases/);
  await app.listen();
  const origin = 'http://127.0.0.1:' + app.server.httpServer.address().port;
  const role = await app.db.query('admin::role').findOne({ where: { code: 'strapi-super-admin' } });
  const admin = await login(app, origin, role);
  async function api(path, body, expected = 200, token = admin) {
    const response = await fetch(origin + '/discovery/' + path, {
      method: body ? 'POST' : 'GET', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await response.json();
    assert.equal(response.status, expected, path + ' ' + JSON.stringify(data).slice(0, 120));
    assert.doesNotMatch(JSON.stringify(data), /PRIVATE|127\.0\.0\.1/);
    return data;
  }
  const source = app.documents('api::search-term-group.search-term-group');
  const info = await api('vocabulary');
  assert.equal(info.canCreateGroups, true, 'The local editor should offer Import term groups');
  assert.equal((await api('status')).localReleases, true);
  assert.equal((await api('releases')).localReleases, true);
  assert.deepEqual(await api('health'), { enabled: false });
  await api('operations/reconcile', { epoch: info.epoch }, 404);
  await api('operations/recovery', undefined, 404);
  assert.equal((await fetch(origin + '/api/discovery/config')).status, 404);
  assert.equal((await fetch(origin + '/api/discovery/search', { method: 'POST' })).status, 404);
  assert.equal(await catalog.search({}, false), null);
  const preview = query => api('preview', { query, locale: 'en' });
  const result = await preview('ورقة');
  assert.equal(result.meta.source, 'snapshot');
  assert.equal(result.meta.total, 1);
  assert.equal(result.items[0].identifier, 'TEST-1');
  const profiles = await api('profiles');
  assert.equal(profiles.hybridAvailable, false, 'The restored viewer is keyword-only');
  if (legacy) {
    assert.deepEqual(profiles.boostFields, ['institution']);
    assert.equal(info.epoch, 1);
    if (phase === 'legacy') {
      const { parent, epoch, ranking } = profiles;
      await api('profiles/drafts', { parent, epoch, ranking: { ...ranking, candidateLimit: 37 } });
    } else {
      const { items } = await api('revisions/list?state=saved');
      assert.equal(items.length, 1);
      assert.equal((await api('profiles?revision=' + items[0].id)).ranking.candidateLimit, 37);
      assert.equal(await source.count({ status: 'published' }), 1);
      assert.equal((await preview('Leaf')).meta.total, 0);
      console.log('D15 restored the previous snapshot draft with shared term records and separate release history');
    }
  } else await verifyExpandedSnapshot({ api, profiles, info, preview, origin, source, admin });
} finally {
  await app.destroy();
}

async function verifyExpandedSnapshot({ api, profiles, info, preview, origin, source, admin }) {
  if (first) assert.equal((await api('revisions/list?state=saved')).items.length, 0);
  assert.deepEqual(profiles.boostFields, ['material', 'workType', 'institution', 'creator', 'origin']);
  const overrides = { material: 9, workType: 3, creator: 7, origin: 4 };
  const ranking = { ...profiles.ranking, overrides };
  const check = (query, value = ranking, expected) => api('profiles/preview',
    { locale: 'en', release: profiles.release, query, ranking: value }, expected);
  const creator = phase === 'analyzer' ? 'Salīm' : 'Salim';
  for (const [field, query] of Object.entries({ material: 'حبر', workType: 'Codex', creator, origin: 'القاهرة' })) {
    const { items } = await check(query);
    assert.equal(items.length, 1, field);
    assert.deepEqual(items[0].signals, [{ field, boost: overrides[field] }]);
  }
  for (const query of ['Salim', 'Cairo', 'PRIVATE']) assert.equal((await preview(query)).meta.total, 0);
  assert.deepEqual((await check('PRIVATE')).items, []);
  await check('Folio', { ...ranking, overrides: { gallery: 5 } }, 409);
  await api('profiles/drafts', { parent: profiles.parent, epoch: profiles.epoch,
    ranking: { ...ranking, overrides: { gallery: 5 } } }, 409);
  await api('vocabulary/authorities', { release: info.release, scope: 'creator', locale: 'en', query: '' }, 400);
  console.log('D15 viewer verified medium, Work type, published creator roles, origin and unavailable overrides');
  const file = { format: 'csv', content: 'label,text,behavior\nPages,Folio,equivalent\nPages,Leaf,equivalent' };
  const lab = revision => api('lab/compare', { selection: { revision, locale: 'en' },
    corpusVersion: 'viewer-v1', querySetVersion: 'synonyms-v1',
    example: { id: 'one', family: 'folio', task: 'description', language: 'en', query: 'Leaf', split: 'dev' } });
  if (first) {
    const editor = await app.admin.services.role.create({ name: 'Without Content Manager grants' });
    await app.admin.services.role.assignPermissions(editor.id, ['view', 'edit'].map(key =>
      ({ action: 'plugin::discovery.' + key })));
    const restricted = await login(app, origin, editor);
    assert.equal((await api('vocabulary', undefined, 200, restricted)).canCreateGroups, false);
    await api('vocabulary/import/preview', file, 403, restricted);
    const { digest } = await api('vocabulary/import/preview', file);
    assert.deepEqual(await api('vocabulary/import/drafts', { ...file, digest, confirm: true }), { created: 1 });
    assert.equal((await api('vocabulary/groups')).groups.length, 0);
    const draft = await source.findFirst({ status: 'draft' });
    await source.publish({ documentId: draft.documentId });
    const imported = await api('vocabulary/groups');
    assert.equal(imported.groups.length, 1);
    const { parent, epoch } = info;
    const saved = await api('vocabulary/drafts', { parent, epoch, rules: [], importDigest: imported.digest });
    const comparison = await lab(saved.revision);
    assert.equal(comparison.active.items.length, 0);
    assert.equal(comparison.draft.items[0].identifier, 'TEST-1');
    assert.equal((await preview('Leaf')).meta.total, 0);
    await api('revisions/submit', saved);
    await api('releases/publish', { parent, epoch, ...saved, reason: 'Local test' });
    assert.equal((await preview('Leaf')).meta.total, 1);
    const active = await api('profiles');
    await api('profiles/drafts', { parent: active.parent, epoch: active.epoch,
      ranking: { ...active.ranking, overrides, boosts: { ...active.ranking.boosts, title: 9 } } });
    await app.documents('api::work.work').update({ documentId: 'book1', data: { titleEn: 'PRIVATE' } });
    assert.equal((await preview('PRIVATE')).meta.total, 0);
    console.log('D01b local term imports, draft comparisons, publication and private API boundary passed');
  } else if (phase === 'restart') {
    assert.equal(info.epoch, 2);
    assert.equal((await preview('Leaf')).meta.total, 1);
    assert.equal((await api('vocabulary/import/preview', file)).ready, 0);
    assert.equal((await app.documents('api::work.work').findOne({ documentId: 'book1' })).titleEn, 'PRIVATE');
    const [saved] = (await api('revisions/list?state=saved')).items;
    const reopened = await api('profiles?revision=' + saved.id);
    assert.equal(reopened.ranking.boosts.title, 9);
    assert.deepEqual(reopened.ranking.overrides, overrides);
    await api('releases/rollback', { parent: info.parent, epoch: info.epoch, generation: 'g1', reason: 'Local reversal' });
    assert.equal((await preview('Leaf')).meta.total, 0);
    assert.equal(await source.count({ status: 'published' }), 1);
    const { draft, sources } = await api('fields');
    assert.deepEqual(sources, []);
    assert.ok((await api('revisions', draft)).id);
    const { parent, epoch } = draft;
    const change = await api('languages/drafts', { parent, epoch,
      analysis: { normalizeArabic: false, foldAccents: false, protected: { ar: [], en: [] } } });
    await api('revisions/submit', change);
    await api('releases/stage', { ...change, generation: 'g2' });
    if (process.argv[3] === '--browser') {
      const { chromium } = await import('playwright');
      const browser = await chromium.launch();
      try {
        const page = await browser.newPage();
        page.setDefaultTimeout(15000);
        await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
        await page.addInitScript(token => {
          localStorage.setItem('jwtToken', JSON.stringify(token));
          localStorage.setItem('isLoggedIn', 'true');
        }, admin);
        await page.goto(origin + '/admin/plugins/discovery?view=releases&draft=' + change.revision);
        await page.locator('button.stage').press('Enter');
        const decision = page.locator('.decision');
        await decision.waitFor();
        assert.match(await decision.innerText(), /local search/);
        await decision.locator('textarea').fill('Local analyzer');
        await decision.locator('.activate').press('Enter');
        await page.getByText('Local release activated.').waitFor();
      } finally { await browser.close(); }
    } else {
      assert.equal((await api('releases/step', { generation: 'g2' })).ready, true);
      assert.equal((await lab(change.revision)).revision, change.revision);
      await api('releases/publish', { parent, epoch, ...change, generation: 'g2', reason: 'Local analyzer' });
    }
    assert.equal((await preview('Folio')).meta.total, 1);
  } else {
    assert.equal(phase, 'analyzer');
    assert.equal((await api('releases')).generation, 'g2');
    // The previous process saved a legacy revision. Preserve both original settings after restart.
    const { analysis } = await api('languages');
    assert.equal(analysis.ar.normalizeArabic, false);
    assert.equal(analysis.en.normalizeArabic, false);
    assert.equal(analysis.en.normalizeEnglish, true);
    assert.equal(analysis.en.foldAccents, false);
    await api('releases/rollback', { parent: info.parent, epoch: info.epoch, generation: 'g1', reason: 'Restore snapshot' });
    assert.equal((await preview('Folio')).meta.total, 1);
    console.log('D01b preserved local drafts, edits, releases and snapshot across restart, rebuild and rollback');
    if (process.argv[3] === '--browser') {
      const { chromium } = await import('playwright');
      const { verifyVocabularyImport } = await import('./vocabulary-import-browser.mjs');
      const browser = await chromium.launch();
      const { verifyTermGroups } = await import('./term-groups-browser.mjs');
      try {
        await verifyVocabularyImport(browser, origin, app, true);
        await verifyTermGroups(browser, origin, app, api, admin);
      }
      finally { await browser.close(); }
    }
  }
}
