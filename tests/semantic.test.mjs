import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import plugin from 'strapi-plugin-discovery/strapi-server';

const { nearest, rankWorks } = plugin.services.evaluation();
const { plan } = plugin.services.workSearch({});
const { fingerprint } = plugin.services.embedding({ strapi: { plugin: () => ({ config() {} }) } });
const field = { type: 'knn_vector', dimension: 768,
  method: { name: 'hnsw', engine: 'lucene', space_type: 'cosinesimil' } };
const vectorMappingHash = createHash('sha256').update(JSON.stringify({
  _source: { excludes: ['vectorAr', 'vectorEn'] }, properties: { vectorAr: field, vectorEn: field },
})).digest('hex');

test('semantic filters are inside each k-NN clause and share lexical eligibility', () => {
  const filters = { themeIds: ['gold', 'ink'], galleryIds: ['a'], year: [-20, 70] };
  const lexical = plan({ query: 'Book', filters }).fallback.bool.filter;
  for (const locale of ['ar', 'en']) {
    const body = nearest([1], filters, 3, locale);
    const branch = body.query.knn[locale === 'ar' ? 'vectorAr' : 'vectorEn'];
    assert.equal(body.size, 3);
    assert.equal(branch.k, 3);
    assert.deepEqual(branch.filter.bool.filter, [{ terms: { availableLocales: [locale] } }, ...lexical.slice(1)]);
    assert.equal(body.post_filter, undefined);
  }
});

test('maximum comparable similarity, stable ties and one rank per Work before the window cutoff', () => {
  const rows = [
    { documentId: 'b', score: .7, locale: 'ar' }, { documentId: 'a', score: .4, locale: 'ar' },
    { documentId: 'a', score: .7, locale: 'en' }, { documentId: 'b', score: .7, locale: 'en' },
    { documentId: 'c', score: .75, locale: 'en' }, { documentId: 'd', score: .1, locale: 'ar' },
  ];
  const expected = [rows[4], rows[2], rows[0]].map((hit, i) => ({ ...hit, rank: i + 1 }));
  assert.deepEqual(rankWorks(rows, 3), expected);
  assert.deepEqual(rankWorks(rows.reverse(), 3), expected);
});

function fixture() {
  const index = 'discovery-test-works-v1-g2', alias = 'discovery-test-release-g2';
  const target = { epoch: 2, alias, index, modelFingerprint: fingerprint, mappingHash: 'version',
    config: { schemaVersion: 1, ranking: { candidateLimit: 2 } } };
  const meta = { modelFingerprint: fingerprint, vectorMappingHash, mappingHash: 'version' };
  const encoded = { fingerprint, vector: [1, ...Array(767).fill(0)] };
  const doc = documentId => ({ documentId, identifier: 'A', availableLocales: ['ar', 'en'],
    title: { ar: 'كتاب', en: 'Book' } });
  const hit = (id, score) => ({ _index: index, _id: 'api::work.work:' + id, _source: doc(id), _score: score });
  const response = hits => ({ body: { timed_out: false, _shards: { failed: 0 }, hits: { hits } } });
  const ar = response([hit('old', .95), hit('a', .8)]);
  const en = response([hit('a', .9), hit('b', .7)]);
  const calls = [];
  const client = {
    indices: { getMapping: async input => {
      calls.push(input.index);
      return { body: { [index]: { mappings: { _meta: meta } } } };
    } },
    search: async input => {
      calls.push([input.index, input.body.size, input.allow_partial_search_results]);
      return input.body.query.knn.vectorAr ? ar : en;
    },
  };
  const services = {
    publicationSync: { release: async () => { calls.push('release'); return target; } },
    connection: { readClient: () => client },
    embedding: { enabled: () => true, fingerprint, query: async q => { calls.push(q); return encoded; } },
    workProjection: { readMany: async ids => {
      calls.push(ids);
      return new Map(ids.map(id => [id, { _source: id === 'old' ? { ...doc(id), title: { en: 'New' } } : doc(id) }]));
    } },
  };
  const { search } = plugin.services.semanticSearch({ strapi: { plugin: () => ({ service: name => services[name] }) } });
  return { search, alias, calls, services, target, meta, ar: ar.body, encoded };
}

test('one release, one inference, bounded parallel reads and publication checks before ranking', async () => {
  const { search, calls, alias } = fixture();
  const result = await search({ query: '  Ottoman مصحف  ' });
  assert.deepEqual(calls, ['release', alias, 'Ottoman مصحف', [alias, 2, false], [alias, 2, false], ['old','a','b']]);
  assert.deepEqual(result, { epoch: 2, branch: 'semantic', items: [
    { documentId: 'a', locale: 'en', score: .9, rank: 1 },
    { documentId: 'b', locale: 'en', score: .7, rank: 2 },
  ] });
});

test('malformed, hidden and out-of-range filters fail before inference', async () => {
  const { search, calls, target } = fixture();
  for (const input of [{ query: '  ' }, { vector: [1] }, { k: 1 }, { index: '*' }, { filters: { year: [5, 1] } }])
    await assert.rejects(search({ query: 'Book', ...input }));
  assert.deepEqual(calls, []);
  target.config = { schemaVersion: 2, facets: [{ key: 'year', kind: 'range', visible: true, min: 1400, max: null }] };
  for (const filters of [{ year: [1300, 1500] }, { institutionIds: ['a'] }])
    await assert.rejects(search({ query: 'Book', filters }), /Invalid semantic filters/);
  assert.deepEqual(calls, ['release','release']);
});

test('rejects invalid model, partial reads, unsupported locale, foreign hits and verification failures', async () => {
  for (const breakFixture of [
    f => f.target.modelFingerprint = undefined, f => f.meta.vectorMappingHash = 'other',
    f => f.meta.modelFingerprint = 'other', f => f.encoded.vector[0] = NaN,
    f => f.encoded.fingerprint = 'other', f => f.ar.timed_out = true, f => f.ar._shards.failed++,
    f => f.ar.hits.hits[0]._index = 'other', f => f.ar.hits.hits[0]._score = Infinity,
    f => f.ar.hits.hits[0]._source.availableLocales = ['en'], f => f.ar.hits.hits[1] = f.ar.hits.hits[0],
    f => f.services.workProjection.readMany = async () => { throw new Error('PRIVATE'); },
  ]) {
    const f = fixture();
    breakFixture(f);
    await assert.rejects(f.search({ query: 'مصحف' }), { message: 'Semantic search unavailable' });
  }
});
