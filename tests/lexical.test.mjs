import assert from 'node:assert/strict';
import test from 'node:test';
import plugin from 'strapi-plugin-discovery/strapi-server';

const { plan, profile } = plugin.services.workSearch({});
const ranking = { mode: 'lexical', boosts: { exactTitle: 10, title: 8, subject: 6, institution: 3, description: 2 },
  language: 'auto', candidateLimit: 100, fusion: { preset: 'balanced', lexical: 0.6, semantic: 0.4 } };
const groups = plan => plan.fallback.bool.must[0].bool.should[1].bool.must;
const boosts = (plan, field) => {
  const clauses = groups(plan)[0].dis_max.queries;
  return clauses.find(q => q.match_phrase?.[field]).match_phrase[field].boost;
};

test('script preference uses letters independently of numerals, punctuation and display language', () => {
  for (const [query, script] of [['مُصْحَف 12', 'ar'], ['Qurʾān ١٢٣', 'en'], ['Ottoman مصحف', 'mixed'],
    ['مصحفBook', 'mixed'], ['١٢٣-04', 'neutral'], [' ', 'neutral']]) {
    const result = plan({ query });
    assert.equal(result.script, script);
    assert.deepEqual(plan({ query }), result);
  }
  const ar = plan({ query: 'مُصْحَف' });
  assert.equal(boosts(ar, 'title.ar'), 8);
  assert.equal(boosts(ar, 'title.en'), 6);
  assert.equal(boosts(ar, 'description.ar.stemmed'), 1);
  assert.ok(JSON.stringify(ar).includes('مُصْحَف'));
  const en = plan({ query: 'Book' });
  assert.equal(boosts(en, 'title.en.folded'), 6.8);
  assert.equal(boosts(en, 'title.ar'), 6);
  const mixed = plan({ query: 'Ottoman مصحف' });
  assert.equal(boosts(mixed, 'title.ar'), boosts(mixed, 'title.en'));
  assert.doesNotMatch(JSON.stringify(mixed), /label\.(ar|en)\.stemmed|agentCredits|query_string/);
  assert.deepEqual(profile, { id: 'work-bm25-v1', exactTitle: 10, title: 8, subject: 5,
    institution: 4, description: 2, folded: 0.85, stemmed: 0.5, secondaryScript: 0.75, maxGroups: 32 });
});

function authorities(group, signals) {
  assert.equal(group.dis_max.tie_breaker, 0);
  const matches = {};
  for (const { nested } of group.dis_max.queries) {
    if (!nested) continue;
    assert.equal(nested.path, 'authorities');
    assert.equal(nested.score_mode, 'max');
    const signal = signals[nested._name];
    assert.deepEqual(nested.query.bool.filter, [{ term: { 'authorities.kind': signal.field } }]);
    assert.ok(!(signal.field in matches));
    const labels = nested.query.bool.must[0].dis_max;
    assert.equal(labels.tie_breaker, 0);
    const fields = Object.assign({}, ...labels.queries.map(q => q.match_phrase));
    assert.deepEqual(Object.keys(fields).sort(), ['authorities.label.ar', 'authorities.label.en', 'authorities.label.en.folded']);
    matches[signal.field] = { signal, fields };
  }
  return matches;
}

test('authority signals identify the matched kind and use only its effective weight', () => {
  const input = { query: 'Qurʾān' };
  const inherited = [];
  const base = plan(input, undefined, ranking, inherited);
  const fields = authorities(groups(base)[0], inherited);
  assert.deepEqual(Object.fromEntries(Object.entries(fields).map(([k, m]) => [k, m.signal.boost])),
    { theme: 6, material: 6, workType: 6, institution: 3, gallery: 3, edition: 3 });
  assert.deepEqual(plan(input, undefined, { ...ranking, overrides: {} }), plan(input, undefined, ranking));
  const signals = [];
  const overrides = { material: 2, institution: 11, edition: 8, creator: 7, origin: 4 };
  const result = plan(input, undefined, { ...ranking, overrides }, signals);
  assert.deepEqual(result.identifier, base.identifier);
  const tuned = authorities(groups(result)[0], signals);
  assert.deepEqual(Object.fromEntries(Object.entries(tuned).map(([k, m]) => [k, m.signal.boost])),
    { theme: 6, material: 2, workType: 6, institution: 11, gallery: 3, edition: 8, creator: 7, origin: 4 });
  assert.deepEqual(tuned.creator.fields, {
    'authorities.label.ar': { query: 'Qurʾān', boost: 5.25 },
    'authorities.label.en': { query: 'Qurʾān', boost: 7 },
    'authorities.label.en.folded': { query: 'Qurʾān', boost: 5.95 },
  });
  const arabic = plan({ query: 'مِصر Gold' }, undefined, { ...ranking, overrides, language: 'ar' }, signals);
  const origin = authorities(groups(arabic)[0], signals).origin;
  assert.deepEqual(origin.fields['authorities.label.ar'], { query: 'مِصر', boost: 4 });
  assert.equal(origin.fields['authorities.label.en'].boost, 3);
});

test('scoped authority aliases and Work expansions apply the same overrides once', () => {
  const signals = [];
  const rule = { id: 'alias', type: 'alias', scope: 'material', from: 'gold', to: 'm1', approved: true, weight: 0.5 };
  const vocabulary = { rules: [rule], groups: [{ id: 'g1', label: 'Gold', terms: ['gold', 'ذهب'] }] };
  const result = plan({ query: 'gold' }, vocabulary, { ...ranking, overrides: { material: 10, creator: 7 } }, signals);
  const choices = groups(result)[0].dis_max;
  assert.equal(choices.tie_breaker, 0);
  const [source, expanded, alias] = choices.queries;
  assert.equal(authorities(source, signals).material.signal.boost, 10);
  const translated = authorities(expanded, signals);
  assert.deepEqual(translated.material.signal, { field: 'material', term: 'ذهب', boost: 7, ruleId: 'g1' });
  assert.equal(translated.creator.fields['authorities.label.en'].boost, 7 * 0.7);
  assert.deepEqual(alias.constant_score.filter, { term: { materialIds: 'm1' } });
  assert.equal(alias.constant_score.boost, 5);
  assert.deepEqual(signals[alias.constant_score._name], { field: 'material', term: 'gold', boost: 5, ruleId: 'alias' });
});

test('long queries keep all words and preserve legacy groups while they fit', () => {
  assert.equal(groups(plan({ query: 'a '.repeat(29) })).length, 29);
  assert.equal(groups(plan({ query: 'a '.repeat(33) })).length, 17);
  const query = Array.from({ length: 128 }, (_, i) => String.fromCodePoint(0x4e00 + i)).join(' ');
  const phrases = groups(plan({ query }));
  assert.equal(phrases.length, 29); // 29 × 34 leaves, before exact titles and filters.
  assert.equal(phrases.map(group => group.dis_max.queries[0].match_phrase['title.ar'].query).join(' '), query);
});

test('maximum-length searches allow eight full Work expansions within the engine clause limit', () => {
  const query = 'a b c d ' + 'x '.repeat(124);
  assert.equal(query.length, 256);
  const terms = ['a b c d', ...Array.from({ length: 8 }, (_, i) => 'alternative' + i)];
  const vocabulary = { rules: [], groups: [{ id: 'g1', label: 'Group', terms }] };
  const overrides = { theme: 1, material: 2, workType: 3, institution: 4, gallery: 5, edition: 6, creator: 7, origin: 8 };
  const signals = [];
  const filters = { year: [-100, 100], institutionIds: ['i'], galleryIds: ['g'], editionIds: ['e'],
    materialIds: ['m'], themeIds: ['t'], workTypeIds: ['w'] };
  const result = plan({ query, filters }, vocabulary, { ...ranking, overrides }, signals, ['w1']);
  assert.deepEqual(signals.filter(s => s.field === 'creator' && s.ruleId === 'g1').map(s => s.term), terms.slice(1));
  const clauses = JSON.stringify(result.fallback).match(/"(match_phrase|term|terms|range)":/g);
  assert.ok(clauses.length < 1024, String(clauses.length));
  assert.equal(signals.filter(s => s.field === 'creator' && !s.ruleId).map(s => s.term).join(' '), query.trim());
});

test('alternating original words and expansions retain every rule and every intervening word', () => {
  const query = 'x a x b x c x d x e x f x g x h x';
  const vocabulary = { rules: [], groups: [...'abcdefgh'].map(id => ({ id, label: id, terms: [id, id + '2'] })) };
  const signals = [];
  const result = plan({ query }, vocabulary, { ...ranking, overrides: { origin: 4, creator: 7 } }, signals);
  const matches = signals.filter(s => s.field === 'origin');
  assert.deepEqual(matches.filter(s => s.ruleId).map(s => s.ruleId), [...'abcdefgh']);
  assert.equal(matches.filter(s => !s.ruleId).map(s => s.term).join(' '), query);
  assert.ok(JSON.stringify(result.fallback).match(/"(match_phrase|term|terms|range)":/g).length < 1024);
});

test('both branches share typed eligibility, literal input and no arbitrary engine options', () => {
  const { identifier, fallback } = plan({ query: ' ID-١/2 ', filters: { themeIds: ['t1'], year: [-100, 0] } });
  assert.deepEqual(identifier.bool.filter, fallback.bool.filter);
  assert.deepEqual(identifier.bool.filter, [
    { terms: { availableLocales: ['ar', 'en'] } }, { terms: { themeIds: ['t1'] } },
    { range: { dateStart: { lte: 0 } } }, { range: { dateEnd: { gte: -100 } } },
  ]);
  assert.equal(identifier.bool.must[0].constant_score.filter.match['identifier.normalized'].query, 'ID-١/2');
  assert.equal(plan({ query: ' ' }).identifier, null);
  for (const input of [{ query: '*'.repeat(257) }, { query: {} }, { index: '*' }, { locale: 'en' },
    { filters: { year: [2, 1] } }, { filters: { year: [1, 1.5] } }, { filters: { themeIds: [] } },
    { filters: { themeIds: ['*'] } }, { filters: { materialIds: Array(21).fill('m') } },
    { filters: { published: false } }, { filters: { script: 'x' } }])
    assert.throws(() => plan({ query: 'Book', ...input }), { name: 'ZodError' });
});

function harness(responses) {
  const calls = [];
  let resolutions = 0;
  const services = {
    publicationSync: { release: async () => ({ alias: 'release-' + ++resolutions, index: 'g1', epoch: 1 }) },
    connection: { readClient: () => ({ search: async request => {
      calls.push(request);
      const body = responses.shift();
      if (body instanceof Error) throw body;
      return { body };
    } }) },
  };
  const strapi = { plugin: () => ({ service: name => services[name] }) };
  const { search } = plugin.services.workSearch({ strapi });
  return { search, calls, resolutions: () => resolutions };
}

const hit = { _index: 'g1', _id: 'api::work.work:w1', sort: [3, 'w1'], _score: 3, _source: { secret: true } };
const response = (...hits) => ({
  timed_out: false, _shards: { failed: 0 }, hits: { total: { relation: 'eq', value: hits.length }, hits },
});

test('resolve one release, stop on an eligible identifier, fall back only on verified zero hits', async () => {
  const exact = harness([response(hit)]);
  const result = await exact.search({ query: 'Code' });
  assert.equal(result.branch, 'identifier');
  assert.deepEqual(result.items, [{ documentId: 'w1', score: 3 }]);
  assert.equal(exact.calls.length, 1);
  const lexical = harness([response(), response(hit)]);
  assert.equal((await lexical.search({ query: 'Book' })).branch, 'lexical');
  assert.equal(lexical.resolutions(), 1);
  assert.equal(lexical.calls.length, 2);
  for (const call of lexical.calls) {
    assert.equal(call.index, 'release-1');
    assert.equal(call.body._source, false);
    assert.deepEqual(call.body.sort, [{ _score: 'desc' }, { documentId: 'asc' }]);
  }
});

test('reject incomplete, duplicate and foreign responses without broadening the search', async () => {
  const failed = harness([new Error('PRIVATE engine request'), response(hit)]);
  await assert.rejects(failed.search({ query: 'Book' }), { message: 'Search unavailable' });
  assert.equal(failed.calls.length, 1);
  for (const bad of [{ ...response(), timed_out: true }, { ...response(), _shards: { failed: 1 } },
    response(hit, hit), response({ ...hit, _id: 'api::other.other:w1' }), response({ ...hit, _index: 'g2' }),
    { ...response(), hits: { total: { relation: 'eq', value: 1 }, hits: [] } }]) {
    const { calls, search } = harness([bad, response(hit)]);
    await assert.rejects(search({ query: 'Book' }));
    assert.equal(calls.length, 1);
  }
});
