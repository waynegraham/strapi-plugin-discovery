import assert from 'node:assert/strict';
import test from 'node:test';
import plugin from 'strapi-plugin-discovery/strapi-server';
import fixture from './fixtures/hand-scored.json' with { type: 'json' };
import capture from './fixtures/lexical-baseline-v1.json' with { type: 'json' };
import baseline from '../docs/lexical-baseline-v1.json' with { type: 'json' };

const { evaluate, importSet } = plugin.services.evaluation();
const [one, two] = fixture.queries;
const { corpusVersion, querySetVersion } = fixture;
const set = (...queries) => ({ corpusVersion, querySetVersion, queries });

test('frozen lexical export matches the 14 development judgments', () => {
  assert.deepEqual(evaluate(capture), baseline);
  assert.equal(baseline.overall.unjudged, 0);
  assert.equal(baseline.overall.count, 14);
});

test('hand-scored graded gain, reciprocal rank, judged recall and empty queries', () => {
  const report = evaluate(fixture);
  const [ar, en] = report.byLanguage;
  assert.equal(ar.value, 'ar');
  assert.deepEqual(ar.active, { ndcg10: 0, mrr: 0, recall20: 0, zero: 1 });
  // Gains 1,7,0 versus ideal 7,3,1. Two relevant documents, one returned in second place.
  const expected = (1 + 7 / Math.log2(3)) / (7 + 3 / Math.log2(3) + 0.5);
  assert.deepEqual(en.active, { ndcg10: +expected.toFixed(6), mrr: 0.5, recall20: 0.5, zero: 0 });
  assert.deepEqual(en.draft, { ndcg10: 1, mrr: 1, recall20: 1, zero: 0 });
  assert.deepEqual(report.overall.active, { ndcg10: +(expected / 2).toFixed(6), mrr: 0.25, recall20: 0.25, zero: 0.5 });
  assert.equal(report.overall.delta.recall20, 0.25);
  assert.equal(report.byDirection[0].value, 'ar-en');
  assert.equal(report.byLanguageTask[1].task, 'thematic');
  assert.equal(report.overall.unjudged, 0);
  assert.deepEqual(report, evaluate(fixture));
});

test('cutoffs, unjudged documents and strict offline format', () => {
  const ids = Array.from({ length: 19 }, (_, i) => 'w' + i);
  const score = changes => evaluate({ ...fixture, queries: [{ ...two, ...changes }] }).overall;
  const result = score({ active: [...ids, 'b'], draft: [...ids.slice(0, 9), 'b'] });
  assert.deepEqual(result.active, { ndcg10: 0, mrr: 0.05, recall20: 1, zero: 0 });
  assert.equal(result.draft.ndcg10, 0.289065);
  assert.equal(result.unjudged, 19);
  assert.equal(score({ judgments: [] }).unlabeledQueries, 1);
  for (const bad of [{ active: ['b','b'] }, { active: [...ids, 'b', 'd'] }, { split: 'blind' },
    { judgments: [...one.judgments, ...one.judgments] }, { judgments: [{ documentId: 'x', grade: 4 }] },
    { weights: {} }]) assert.throws(() => score(bad));
});

test('blind rows never enter tuning or exports, including translated families and normalized duplicates', () => {
  const dev = { id: 'en', family: 'one', query: 'Amber', language: 'en', task: 'names', split: 'dev' };
  const blind = { ...dev, id: 'secret', family: 'two', query: 'hidden', split: 'blind' };
  const data = importSet(set(dev, blind));
  assert.equal(data.queries.length, 1);
  assert.doesNotMatch(JSON.stringify(data), /secret|hidden|blind/);
  for (const values of [[blind], [dev, dev], [dev, { ...blind, family: 'one', query: 'كهرمان' }],
    [dev, { ...blind, query: '  AMBER  ' }], [{ ...dev, split: undefined }]])
    assert.throws(() => importSet(set(...values)));
});
