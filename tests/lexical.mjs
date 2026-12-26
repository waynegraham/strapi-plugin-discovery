import assert from 'node:assert/strict';
import fixture from './fixtures/lexical.json' with { type: 'json' };

function metrics(ranks) {
  const mean = score => Number((ranks.reduce((sum, rank) => sum + score(rank), 0) / ranks.length).toFixed(4));
  return {
    ndcg10: mean(r => r && r <= 10 ? 1 / Math.log2(1 + r) : 0),
    mrr: mean(r => r ? 1 / r : 0),
    recall20: mean(r => Number(r > 0 && r <= 20)),
    zero: mean(r => Number(r === null)),
  };
}

// One known relevant Work per synthetic judgment. The reproducible comparison
// is unboosted D05 title matching on the same index, independent of D09.
export async function testLexical(app, client, prefix) {
  const plugin = app.plugin('discovery');
  const sync = plugin.service('publicationSync');
  const { project } = plugin.service('workProjection');
  const service = plugin.service('workSearch');
  await sync.enable({ prefix, generation: 'g9' });
  const { index, alias } = await sync.release();
  assert.equal(index, prefix + '-works-v1-g9');
  await client.indices.create({ index, body: {
    aliases: { [alias]: {} }, settings: { number_of_shards: 1, number_of_replicas: 0 },
  } });
  const records = fixture.works.map(row => project({ ...row, publishedAt: '2026-01-01T00:00:00Z' }));
  const bulk = await client.bulk({ index, refresh: true, body: records.flatMap(
    ({ _id, _source }) => [{ index: { _id } }, _source]) });
  assert.equal(bulk.body.errors, false);

  async function check(query, expected, filters = {}, branch = 'lexical') {
    const result = await service.search({ query, filters });
    assert.equal(result.branch, branch, query);
    assert.deepEqual(result.items.map(i => i.documentId), expected, query);
    assert.equal(result.total, expected.length);
    return result;
  }
  await check('  ms-٠١/5 ', ['manuscript'], {}, 'identifier');
  await check('MS-01/5', ['manuscript'], {
    year: [1560, 1700], institutionIds: ['i1'], themeIds: ['other', 't1'],
  }, 'identifier');
  await check('MS-01/5', ['decoy'], { institutionIds: ['i2'] });
  await check('MS-01/5', [], { year: [1561, 1700] });
  await check('MS-01/5', [], { institutionIds: ['i2'], themeIds: ['t1'] });
  await check('MS_01/5', []);
  // A partial code can match the decoy title, never the identifier alone.
  await check('MS-01', ['decoy']);
  await check('MS-01', [], { institutionIds: ['i1'] });
  await check('  ', ['manuscript'], { themeIds: ['t1'] }, 'browse');
  await check('Qur’an', ['manuscript']);
  await check('ممنوع', []);
  await check('Survivor', ['withdrawn']);
  await check('Illumination', []);
  await check('Ottoman كتب', []);
  const twins = await check('Astrolabe', ['twin-a', 'twin-z']);
  assert.equal(twins.items[0].score, twins.items[1].score);

  const ranks = {};
  for (const [script, query, expected] of fixture.judgments) {
    const baseline = await client.search({ index: alias, body: {
      query: { multi_match: { query, fields: ['title.ar', 'title.en'] } },
      sort: [{ _score: 'desc' }, { documentId: 'asc' }], size: 20, _source: false,
    } });
    const ids = baseline.body.hits.hits.map(hit => hit.sort[1]);
    const result = await service.search({ query });
    assert.equal(result.script, script);
    const ranked = result.items.map(item => item.documentId);
    assert.equal(ranked[0], expected, query);
    assert.equal(ranked.filter(id => id === expected).length, 1);
    if (script === 'mixed') assert.deepEqual(ranked, [expected]);
    const group = ranks[script] ??= { control: [], planned: [] };
    group.control.push(ids.length ? ids.indexOf(expected) + 1 : null);
    group.planned.push(ranked.indexOf(expected) + 1);
  }
  for (const [script, { control, planned }] of Object.entries(ranks))
    console.log('D09', fixture.id, script, 'titles-v1', metrics(control), service.profile.id, metrics(planned));

  const collision = await check('علي', ['person', 'preposition']);
  const explain = await client.search({ index: alias, body: {
    query: service.plan({ query: 'علي' }).fallback, explain: true, _source: false,
  } });
  const [name, preposition] = explain.body.hits.hits;
  assert.match(JSON.stringify(name._explanation), /title\.ar\.exact/);
  assert.doesNotMatch(JSON.stringify(preposition._explanation), /title\.ar\.exact/);
  console.log('D09 exact Arabic title versus normalization collision', collision.items);
  // The 256-character limit also admits a large number of short words.
  await check(Array.from({ length: 128 }, (_, i) => String.fromCodePoint(0x4e00 + i)).join(' '), []);
  await check('a-'.repeat(127) + 'b', []);
  console.log('D09 passed filtered identifiers, withdrawals, stable ties and bilingual BM25');
}
