import assert from 'node:assert/strict';
import test from 'node:test';
import plugin from 'strapi-plugin-discovery/strapi-server';

const { fuse, rankWorks, evaluate } = plugin.services.evaluation();
const weights = { preset: 'balanced', lexical: .6, semantic: .4 };
const ids = rows => rows.map(r => r.documentId);

test('D20 one-based weighted RRF, duplicate locales, missing ranks and deterministic ties', () => {
  const semantic = rankWorks([
    { documentId: 'a', locale: 'ar', score: .2 }, { documentId: 'c', locale: 'ar', score: .9 },
    { documentId: 'b', locale: 'en', score: .81 }, { documentId: 'a', locale: 'en', score: .8 },
  ], 10);
  const actual = fuse(['a', 'a', 'd'], ids(semantic), weights);
  assert.deepEqual(ids(actual), ['a', 'd', 'c', 'b']);
  assert.deepEqual(actual[0], { documentId: 'a', score: .6 / 61 + .4 / 63,
    contributions: { lexical: { rank: 1, weight: .6, value: .6 / 61 }, semantic: { rank: 3, weight: .4, value: .4 / 63 } } });
  assert.equal(actual[1].score, .6 / 62);
  assert.deepEqual(actual[1].contributions.semantic, { rank: null, weight: .4, value: 0 });
  assert.equal(actual[2].contributions.lexical.rank, null);
  const equal = { preset: 'custom', lexical: .5, semantic: .5 };
  assert.deepEqual(ids(fuse(['z','a'], ['a','z'], equal)), ['a','z']);
  assert.deepEqual(ids(fuse(['z'], ['a'], equal)), ['a','z']);
  assert.deepEqual(fuse([], [], weights), []);
});

test('D20 weights govern branch order and exclude zero-weight candidates', () => {
  const run = (lexical, semantic, preset = 'custom') => ids(fuse(['x'], ['y'], { preset, lexical, semantic }));
  assert.deepEqual(run(.85, .15, 'precise'), ['x','y']);
  assert.deepEqual(run(.35, .65, 'discovery'), ['y','x']);
  assert.deepEqual(run(1, 0), ['x']);
  assert.deepEqual(run(0, 1), ['y']);
  for (const pair of [[-1,2], [.4,.4], [NaN,1], [.4,.6,'balanced']]) assert.throws(() => run(...pair));
});

test('D20 hand-ranked development fixture has reproducible language deltas', () => {
  const queries = [
    ['en', 'gold', ['x','a'], ['a','b']],
    ['ar', 'ذهب', [], ['a','b']],
    ['mixed', 'gold ذهب', ['a','b'], ['b','a']],
  ].map(([language, query, active, semantic]) => ({
    language, query, family: 'gold', id: language, split: 'dev', task: 'fusion',
    active, draft: ids(fuse(active, semantic, weights)), judgments: [{ documentId: 'a', grade: 3 }],
  }));
  const result = evaluate({ corpusVersion: 'd20-orders-v1', querySetVersion: 'd20-gold-v1',
    release: 'fixture', activeId: 'keyword-v1', draftId: 'rrf60-balanced-v1', queries });
  assert.deepEqual(result.byLanguage.map(row => [row.value, row.delta.ndcg10, row.delta.mrr, row.delta.recall20, row.delta.zero]),
    [['ar', 1, 1, 1, -1], ['en', .36907, .5, 0, 0], ['mixed', 0, 0, 0, 0]]);
});
