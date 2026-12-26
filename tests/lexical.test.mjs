import assert from 'node:assert/strict';
import test from 'node:test';
import plugin from 'strapi-plugin-discovery/strapi-server';

const { plan, profile } = plugin.services.workSearch({});
const boosts = (plan, field) => {
  const clauses = plan.fallback.bool.must[0].bool.should[1].bool.must[0].dis_max.queries;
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

test('long queries retain all words within a bounded number of phrase groups', () => {
  const query = Array.from({ length: 128 }, (_, i) => String.fromCodePoint(0x4e00 + i)).join(' ');
  const { fallback } = plan({ query });
  const groups = fallback.bool.must[0].bool.should[1].bool.must;
  assert.equal(groups.length, 32);
  assert.equal(groups.map(group => group.dis_max.queries[0].match_phrase['title.ar'].query).join(' '), query);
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
