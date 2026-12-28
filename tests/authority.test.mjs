import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import plugin from 'strapi-plugin-discovery/strapi-server';

const publishedAt = '2026-01-01T00:00:00Z';
const { project } = plugin.services.workProjection({ strapi: {} });
function record(id, documentId, extra = {}) {
  return project({
    documentId: id, publishedAt, titleEn: 'PRIVATE Work', titleAr: 'كتاب', iabCode: 'PRIVATE-' + id,
    institution: { documentId, nameEn: 'Shared museum', nameAr: 'متحف مشترك', publishedAt },
    themes: [{ documentId: 'other', labelEn: 'PRIVATE theme', publishedAt }], ...extra,
  });
}

const request = { scope: 'institution', release: 'r3', locale: 'en', query: '' };

// Exercise the real release, scroll, projection hash and vocabulary checks with
// independent engine hits and current publications.
function host(indexed) {
  const current = new Map(indexed.map(row => [row._source.documentId, row]));
  const parent = randomUUID();
  const engine = {
    search: async ({ index }) => {
      if (index !== 'release-g3') throw new Error('Wrong generation');
      return { body: {
        _scroll_id: 'cursor', timed_out: false, _shards: { failed: 0 },
        hits: { total: { relation: 'eq', value: indexed.length },
          hits: indexed.map(row => ({ ...row, _score: 1, _index: 'active' })) },
      } };
    },
    clearScroll: async () => {},
  };
  const services = {
    publicationSync: {
      enabled: () => true, hasReleases: () => true,
      release: () => ({ epoch: 3, revisionId: parent, alias: 'release-g3', index: 'active', config: {} }),
    },
    connection: { readClient: () => engine },
    workProjection: { readMany: () => current },
  };
  const strapi = { plugin: () => ({ service: key => services[key] }), config: { get: () => [] },
    contentTypes: {}, components: {}, contentType: () => undefined };
  services.catalogSearch = plugin.services.catalogSearch({ strapi });
  const controller = plugin.controllers.discovery({ strapi });
  async function post(body, expected = 200, action = 'authorities') {
    const ctx = { method: 'POST', request: { body }, query: {}, state: { user: { id: 7 } }, set() {} };
    assert.equal(typeof controller[action], 'function', action);
    await controller[action](ctx);
    assert.equal(ctx.status ?? 200, expected, JSON.stringify(ctx.body));
    assert.doesNotMatch(JSON.stringify(ctx.body), /PRIVATE|release-g3|_source|_index/);
    return ctx.body;
  }
  return { post, current, parent, services };
}

test('D28 scopes bilingual options by eligible Work, preserves identical names and ignores stale hits', async () => {
  const { post, current } = host([
    record('w1', 'a'), record('w2', 'b', { titleAr: null }), record('w3', 'a'),
    record('w4', 'withdrawn'), record('w5', 'changed'), record('w6', 'hidden', {
      institution: { documentId: 'hidden', nameEn: 'PRIVATE draft' },
    }),
    record('w7', 'unlabeled', { titleAr: null,
      institution: { documentId: 'unlabeled', publishedAt, nameAr: 'PRIVATE language' } }),
  ]);
  current.delete('w4');
  current.set('w5', record('w5', 'changed', { titleAr: null }));
  const a = { documentId: 'a', label: { en: 'Shared museum', ar: 'متحف مشترك' } };
  const b = { documentId: 'b', label: { en: 'Shared museum' } };
  assert.deepEqual(await post({ ...request, query: 'MUSEUM' }), { options: [a, b], more: false });
  assert.deepEqual(await post({ ...request, query: 'متحف', locale: 'ar' }), { options: [a], more: false });
  for (const query of ['w1', 'other', 'hidden', 'withdrawn', 'changed', 'unlabeled'])
    assert.deepEqual(await post({ ...request, query }), { options: [], more: false });
});

test('D28 permits exact ID selection beyond the bounded list and rejects unknown fields and stale releases', async () => {
  const { post, services } = host(Array.from({ length: 30 }, (_, i) => record('work' + i, 'id-' + i)));
  const all = await post(request);
  assert.equal(all.more, true);
  assert.equal(all.options.length, 12);
  assert.equal((await post({ ...request, query: 'id-29' })).options[0].documentId, 'id-29');
  for (const bad of [{ scope: 'work' }, { locale: 'fr' }, { query: 'x'.repeat(256) }, { index: '*' }])
    await post({ ...request, ...bad }, 400);
  await post({ ...request, release: 'r2' }, 409);
  services.workProjection.readMany = () => { throw new Error('PRIVATE source failure'); };
  assert.equal((await post(request, 503)).error.code, 'search_unavailable');
});

test('D28 rejects unmatched authority IDs directly on preview and draft save, including inactive rules', async () => {
  const { post, parent, current } = host([record('work', 'museum')]);
  const rule = { id: randomUUID(), from: 'Old name', to: 'museum', language: 'en', type: 'alias',
    scope: 'institution', direction: 'forward', approved: true, weight: 0.7, note: 'Former name' };
  const preview = { release: 'r3', query: 'Old name', rules: [rule] };
  assert.equal((await post(preview, 200, 'previewVocabulary')).additions[0].to, 'museum');
  for (const change of [{ scope: 'theme' }, { to: 'work' }, { type: 'historical', to: 'absent' },
    { to: 'MUSEUM', approved: false }]) {
    const rules = [{ ...rule, ...change }];
    assert.equal((await post({ ...preview, rules }, 400, 'previewVocabulary')).error.code, 'vocabulary_authority');
    assert.equal((await post({ parent, epoch: 3, rules }, 400, 'saveVocabulary')).error.code, 'vocabulary_authority');
  }
  current.clear();
  assert.equal((await post(preview, 400, 'previewVocabulary')).error.code, 'vocabulary_authority');
});
