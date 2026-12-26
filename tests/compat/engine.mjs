import assert from 'node:assert/strict';

// Constant unit vectors isolate engine behavior from model selection and inference.
const samples = [
  ['nearest-but-excluded', 'en', [1, 0]],
  ['first', 'ar', [0.96, 0.28]],
  ['second', 'ar', [0.8, 0.6]],
  ['third', 'ar', [0, 1]],
];

export async function testEngine(Client, node, prefix, version) {
  const client = new Client({ node });
  const alias = prefix + '-release';
  const index = prefix + '-v1';
  try {
    const { body: info } = await client.info();
    assert.equal(info.version.number, version);
    const { body: plugins } = await client.cat.plugins({ format: 'json' });
    const knn = plugins.find(p => p.component === 'opensearch-knn');
    assert.ok(knn?.version);
    await client.indices.create({ index, body: {
      settings: { 'index.knn': true, number_of_shards: 1, number_of_replicas: 0 },
      mappings: { dynamic: 'strict', _source: { excludes: ['vector'] }, properties: {
        locale: { type: 'keyword' },
        vector: { type: 'knn_vector', dimension: 2,
          method: { name: 'hnsw', engine: 'lucene', space_type: 'l2' } },
      } },
    } });
    const { body: bulk } = await client.bulk({ refresh: true, body: samples.flatMap(
      ([_id, locale, vector]) => [{ index: { _index: index, _id } }, { locale, vector }]) });
    assert.equal(bulk.errors, false);
    await client.indices.updateAliases({ body: { actions: [{ add: { index, alias } }] } });
    const { body: analysis } = await client.indices.analyze({ index: alias,
      body: { tokenizer: 'standard', text: 'كتاب Book' } });
    assert.deepEqual(analysis.tokens.map(t => t.token), ['كتاب', 'Book']);

    const query = [1, 0];
    const distance = v => v.reduce((sum, n, i) => sum + (n - query[i]) ** 2, 0);
    const expected = samples.filter(([, lang]) => lang === 'ar')
      .sort((a, b) => distance(a[2]) - distance(b[2])).slice(0, 2).map(([id]) => id);
    const { body } = await client.search({ index: alias, body: {
      size: 2, query: { knn: { vector: { vector: query, k: 2, filter: { term: { locale: 'ar' } } } } },
    } });
    assert.equal(body._shards.failed, 0);
    assert.equal(body.timed_out, false);
    assert.deepEqual(body.hits.hits.map(hit => hit._id), expected);
    for (const hit of body.hits.hits) {
      assert.equal(hit._index, index);
      assert.deepEqual(hit._source, { locale: 'ar' });
    }
    console.log('OpenSearch', version, 'Lucene', info.version.lucene_version, 'k-NN', knn.version,
      'standard tokenizer, release alias and filtered top 2 passed');
  } finally {
    await client.close();
  }
}
