import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Client } from '@opensearch-project/opensearch';
import { importWorks } from '../scripts/library.mjs';
import { reindex } from '../scripts/reindex.mjs';
import { testPlatformProjection } from './platform-smoke.mjs';
import { checkAccess } from './access.mjs';
import { testAnalysis } from './analysis.mjs';
import { testBinding, testSetup } from './setup.mjs';
import { testProvision } from './provision.mjs';
import { testAuthority } from './authority.mjs';
import { testLexical } from './lexical.mjs';
import { testApi, testPreview } from './search-api.mjs';

export async function runSmoke(app, origin) {
  const index = process.env.DISCOVERY_TEST_INDEX;
  const node = process.env.DISCOVERY_TEST_ENDPOINT;
  assert.match(index, /^discovery-[0-9a-f]{16}-smoke$/);
  assert.match(node, /^http:\/\/127\.0\.0\.1:\d+$/);

  assert.equal((await fetch(origin + '/favicon.ico')).status, 200);
  assert.equal((await fetch(origin + '/admin/init')).status, 200);
  const registration = await fetch(origin + '/admin/register-admin', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      firstname: 'Test', lastname: 'Editor', email: 'editor@example.invalid',
      password: 'Test1!' + randomUUID(),
    }),
  });
  assert.ok(registration.ok, 'Could not register disposable administrator: ' + registration.status);
  const { data: { token } } = await registration.json();
  const accounts = await checkAccess(app, origin, token);
  if (process.argv[2] === 'editor') {
    const { verifyInitialSetup } = await import('./setup-browser.mjs');
    await verifyInitialSetup(origin, token);
  }
  if (process.argv[2] === 'test') {
    await testBinding(app);
    await testProvision(app);
    await testSetup(origin, token);
  }
  const embedding = app.plugin('discovery').service('embedding');
  assert.equal(embedding.enabled(), false);
  await assert.rejects(embedding.query('مصحف'), /unavailable/);

  const works = app.documents('api::work.work');
  const alias = index.replace(/-smoke$/, '-works');
  const seed = {
    documentId: 'a'.repeat(24), iabCode: 'SEED-001', titleEn: 'Book', titleAr: 'كتاب',
    descriptionAr: 'وصف', descriptionEn: null, earliestDate: 1200, latestDate: 1300,
  };
  assert.equal(await importWorks(app, [seed]), 1);
  assert.equal(await importWorks(app, [seed]), 0);
  const first = await reindex(app, node, alias);
  assert.equal(first.count, 1);
  await works.update({ documentId: seed.documentId, data: { titleAr: null, reviewNotes: 'private' } });
  await assert.rejects(importWorks(app, [seed]), /differ/);
  await works.publish({ documentId: seed.documentId });
  const projected = await app.plugin('discovery').service('workProjection').read(seed.documentId);
  assert.throws(() => embedding.workPassage({ source: projected._source, locale: 'ar' }), /Unavailable/);
  assert.equal(embedding.workPassage({ source: projected._source, locale: 'en' }).text, 'Book');
  console.log('D17 disabled provider and current publication template after Arabic withdrawal passed');
  const second = await reindex(app, node, alias);
  assert.equal(second.count, 1);
  assert.notEqual(first.index, second.index);
  const reader = new Client({ node });
  try {
    const { body } = await reader.get({ index: alias, id: seed.documentId });
    assert.equal(body._index, second.index);
    assert.equal(body._source.titleEn, 'Book');
    for (const key of ['titleAr', 'descriptionAr', 'reviewNotes']) assert.ok(!(key in body._source));
    await works.unpublish({ documentId: seed.documentId });
    assert.equal((await reindex(app, node, alias)).count, 0);
    assert.equal((await reader.count({ index: alias })).body.count, 0);
    await testPlatformProjection(app, reader, node, alias);
    await testAnalysis(app, reader, index);
  } finally {
    await reader.close();
  }
  console.log('Passed snapshot replay, draft protection, language removal and Work withdrawal.');
  const fixture = { iabCode: 'TEST-001', titleEn: 'Sample manuscript', titleAr: 'مخطوط تجريبي' };
  const { documentId } = await works.create({
    data: { ...fixture, reviewNotes: 'Synthetic private note' }, status: 'published',
  });
  const published = await works.findOne({ documentId, status: 'published', fields: Object.keys(fixture) });
  const client = new Client({ node });
  try {
    await client.indices.create({ index, body: { settings: { number_of_replicas: 0 } } });
    // Exercise transport only. The full public projection is D04.
    const { iabCode, titleEn, titleAr } = published;
    await client.index({ index, id: documentId, body: { iabCode, titleEn, titleAr }, refresh: true });
    for (const [field, word] of [['titleAr', 'مخطوط'], ['titleEn', 'manuscript']]) {
      const { body } = await client.search({ index, body: { query: { match: { [field]: word } } } });
      assert.deepEqual(body.hits.hits.map(hit => hit._source), [fixture]);
    }
    if (process.argv[2] === 'browser') await testPreview(app, origin, index, token, accounts.get('view'));
    else {
      await testLexical(app, client, index);
      if (process.argv[2] === 'test') {
        const { testRankingSources } = await import('./compat/ranking-sources.mjs');
        await testRankingSources(app);
        await testAuthority(app, origin, token);
        await testSetup(origin, accounts.get('all'), true);
      }
      if (process.argv[2] !== 'editor') await testApi(app, origin, client, token, accounts);
      else {
        const plugin = app.plugin('discovery');
        const target = await plugin.service('publicationSync').release();
        const link = async (kind, data) => (await app.documents('api::' + kind + '.' + kind)
          .create({ status: 'published', data })).documentId;
        const role = await link('agent-role', { labelEn: 'Creator' });
        const institution = await link('institution', { nameEn: 'Museum of Maps', nameAr: 'متحف الخرائط' });
        const theme = await link('theme', { labelEn: 'Cartography', labelAr: 'رسم الخرائط' });
        for (const [nameEn, nameAr] of [['Mary', 'مريم'], ['Salim', 'سليم']]) {
          const agent = await link('agent', { nameEn, nameAr });
          const work = await link('work', {
            titleEn: 'Atlas', titleAr: 'أطلس', iabCode: 'MAP-' + nameEn,
            institution, themes: [theme], earliestDate: 1580, latestDate: 1620,
            agentCredits: [{ agent, agent_role: role }],
          });
          const record = await plugin.service('workProjection').read(work);
          await client.index({ index: target.index, id: record._id, body: record._source, refresh: true });
        }
      }
    }
  } finally {
    await client.close();
  }
  console.log('Passed admin access, PostgreSQL publication and real Arabic and English OpenSearch queries.');
  return token;
}
