import assert from 'node:assert/strict';
import test from 'node:test';
import plugin from 'strapi-plugin-discovery/strapi-server';

function fixture() {
  const shared = { kind: 'theme', documentId: 'gold', label: { ar: 'ذهب', en: 'Gold' } };
  const records = ['first','second','third'].map(documentId => ({
    documentId, title: { en: 'Work ' + documentId }, identifier: 'MS-' + documentId, authorities: [shared, shared],
  }));
  const hits = records.map((source, i) => ({ source, score: 1 / (i + 1) }));
  const catalog = {
    async search(input, admin, preview, saved) {
      const matches = saved?.rows?.map(({ documentId, score }) => ({
        source: records.find(r => r.documentId === documentId), score,
      })) ?? hits;
      return { matches, branch: input.profile, release: 'r4', candidateLimit: 2, local: false };
    },
  };
  const strapi = { plugin: () => ({ service: key => key === 'catalogSearch' ? catalog : { enabled: () => true } }) };
  const controller = plugin.controllers.discovery({ strapi });
  async function search(changes = {}) {
    const request = { profile: 'hybrid', query: 'gold', locale: 'ar', facets: ['themeIds'], pageSize: 2, ...changes };
    const ctx = { request: { body: request }, ip: 'local', set() {}, query: {} };
    await controller.search(ctx);
    return ctx;
  }
  return { search, hits, records };
}

test('D21 stable union exceeds one branch K, counts each Work once per bucket and flags exhaustion', async () => {
  const { search, hits, records } = fixture();
  const { body } = await search();
  assert.equal(body.meta.scope, 'candidates');
  assert.equal(body.meta.candidateLimit, 2);
  assert.equal(body.meta.total, 3);
  assert.equal(body.meta.exhausted, false);
  assert.deepEqual(body.facets.themeIds, [{ id: 'gold', count: 3, label: 'ذهب', locale: 'ar' }]);
  const next = { snapshot: body.meta.snapshot, page: 2 };
  hits.reverse();
  const last = (await search(next)).body;
  assert.deepEqual(last.facets, body.facets);
  assert.equal(last.meta.exhausted, true);
  assert.equal(last.meta.hasMore, false);
  assert.equal(last.meta.snapshot, body.meta.snapshot);
  assert.deepEqual([...body.items,...last.items].map(i => i.documentId), records.map(r => r.documentId));
  assert.deepEqual((await search({ ...next, page: 1 })).body, body);
  records[0].authorities[0].label.ar = 'سحب';
  const changed = await search(next);
  assert.equal(changed.status, 409);
  assert.doesNotMatch(JSON.stringify(changed.body), /ذهب|سحب|Work|facets/);
  records[0].authorities[0].label.ar = 'ذهب';
  assert.equal((await search(next)).status, 409);
});

test('D21 ranked continuation requires a matching token with a fixed two minute lifetime', async t => {
  const { search } = fixture();
  t.mock.timers.enable({ apis: ['Date'], now: 100000 });
  const { meta } = (await search()).body;
  const next = { page: 2, snapshot: meta.snapshot };
  for (const change of [{ snapshot: undefined }, { query: 'ink' }, { filters: { year: [1300,1500] } },
    { locale: 'en' }, { pageSize: 1 }, { facets: [] }, { profile: 'lexical' }, { profile: 'semantic' }]) {
    assert.equal((await search({ ...next, ...change })).status, 409);
  }
  t.mock.timers.tick(119999);
  assert.equal((await search(next)).body.items.length, 1);
  t.mock.timers.tick(1);
  assert.equal((await search(next)).status, 409);
  assert.notEqual((await search()).body.meta.snapshot, next.snapshot);
});
