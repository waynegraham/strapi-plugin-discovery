import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import plugin from 'strapi-plugin-discovery/strapi-server';

const { expand, plan } = plugin.services.workSearch({});
const rule = (from, to, extra = {}) => ({
  id: randomUUID(), from, to, language: 'en', scope: 'work', type: 'equivalent', direction: 'forward',
  weight: 0.6, note: '', approved: true, reviewer: 'admin:1', ...extra,
});
const run = (query, rules, groups = []) => expand({ query }, { rules, groups });

test('one hop, literal phrase boundaries, original text, script and deterministic weight cap', () => {
  const rules = [rule('Royal book', 'Qurʾān'), rule('Qurʾān', 'Manuscript'),
    rule('كتاب', 'Volume', { language: 'ar' }), rule('على', 'Upon', { language: 'ar' }),
    rule('ink', 'inkwell', { approved: false, reviewer: null })];
  const query = 'Royal book كتاب ink علي';
  assert.deepEqual(run(query, rules).map(a => [a.start, a.length, a.to]), [[0, 2, 'Qurʾān'], [2, 1, 'Volume']]);
  assert.deepEqual(run('كتاب Volume', rules), []);
  assert.deepEqual(run('Royal booklet', rules), []);
  assert.deepEqual(run('Book', rules), []);
  assert.deepEqual(run('Qurʾān', rules).map(a => a.to), ['Manuscript']);
  assert.deepEqual(run('علي', rules), []);
  const many = Array.from({ length: 10 }, (_, i) => rule('art', 'term' + i, { weight: (i + 1) / 10 }));
  const groups = [{ id: 'g1', label: 'Group', terms: ['كتاب', 'volume', 'Volume'] }];
  assert.deepEqual(run('ART كتاب', many, groups).map(a => a.to),
    ['term9', 'term8', 'term7', 'term6', 'volume', 'term5', 'term4', 'term3']);
  const { fallback } = plan({ query }, { rules, groups: [] });
  assert.equal(fallback.bool.must[0].bool.should[0].dis_max.queries[0].term['title.ar.exact'].value, query);
  assert.doesNotMatch(JSON.stringify(fallback), /Manuscript|Upon|inkwell|admin:/);
});

test('cycles, duplicate overlap and invalid approvals fail across group and manual edges', () => {
  const both = rule('a', 'b', { direction: 'both' });
  const group = { id: 'g', label: 'Example', terms: ['a', 'b'] };
  assert.equal(run('B', [both])[0].to, 'a');
  assert.throws(() => run('a', [both, rule('b', 'c'), rule('c', 'a')]));
  assert.throws(() => run('a', [rule('b', 'c'), rule('c', 'a')], [group]));
  assert.throws(() => run('a', [rule('A', 'b')], [group]));
  assert.throws(() => run('a', [], [group, { ...group, id: 'h', terms: ['B', 'c'] }]));
  for (const bad of [{ language: 'ar' }, { weight: 0 }, { weight: 1.01 }, { reviewer: null },
    { type: 'related' }, { type: 'historical' }, { type: 'alias' }, { scope: 'reviewNotes' }, { to: '<script>' }])
    assert.throws(() => run('a', [rule('a', 'b', bad)]));
});

test('historical and related terms require narrow scopes and remain directional', () => {
  const old = rule('Old name', 'i1', { type: 'historical', scope: 'institution', note: 'Museum before 1900' });
  const related = rule('calligraphy', 'illumination', { type: 'related', scope: 'description', note: 'Curated' });
  assert.deepEqual(run('Old name', [old]).map(a => a.to), ['i1']);
  assert.deepEqual(run('i1', [old]), []);
  assert.deepEqual(run('illumination', [related]), []);
  assert.deepEqual(run('calligraphy', []), []);
  for (const change of [{ direction: 'both' }, { note: '' }, { scope: 'work' }, { to: 'other label' }])
    assert.throws(() => run('Old name', [{ ...old, ...change }]));
  assert.throws(() => run('Old name', [old, { ...old, id: randomUUID(), to: 'i2' }]));
  const dsl = JSON.stringify(plan({ query: 'Old name' }, { rules: [old], groups: [] }));
  assert.match(dsl, /"institutionIds":"i1"/);
  assert.doesNotMatch(dsl, /Museum before|admin:/);
});
