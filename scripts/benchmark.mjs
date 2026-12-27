// Run only under the disposable harness. Never accept a corpus, URL, or
// model path from an application, environment binding or benchmark file.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { resolve } from 'node:path';
import { Client } from '@opensearch-project/opensearch';
import plugin from 'strapi-plugin-discovery/strapi-server';
import fixture from '../tests/fixtures/semantic.json' with { type: 'json' };
import e5 from '../inference/model.json' with { type: 'json' };
import bge from '../inference/bge.json' with { type: 'json' };

const { DISCOVERY_TEST_INDEX: prefix, DISCOVERY_TEST_ENDPOINT: node, DISCOVERY_ENGINE_VERSION: version } = process.env;
assert.match(prefix, /^discovery-[0-9a-f]{16}-smoke$/);
assert.match(node, /^http:\/\/127\.0\.0\.1:\d+$/);
const client = new Client({ node });
const { project } = plugin.services.workProjection({ strapi: {} });
const { workPassage, queryText } = plugin.services.embedding({ strapi: { plugin: () => ({ config() {} }) } });
const { nearest, rankWorks, evaluate, importSet } = plugin.services.evaluation();
const { plan } = plugin.services.workSearch({});
const sha = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const round = value => Number(value.toFixed(4));
function timing(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const at = p => round(sorted[Math.ceil(p * sorted.length) - 1]);
  return { n: sorted.length, p50: at(.5), p95: at(.95) };
}

const filters = { institutionIds: ['north', 'south'], year: [1500, 1700] };
const publishedAt = '2026-01-01T00:00:00Z';
const works = [], queries = [];
function add(documentId, titleEn, titleAr, institution, dates) {
  const [earliestDate, latestDate] = dates;
  const record = project({ documentId, titleEn, titleAr, iabCode: 'D19-' + documentId, publishedAt,
    institution: { documentId: institution, nameEn: institution, publishedAt }, earliestDate, latestDate });
  const source = record._source;
  const inputs = Object.fromEntries(source.availableLocales.map(locale =>
    [locale, workPassage({ source, locale }).text]));
  works.push({ ...record, inputs: { ...inputs, combined: Object.values(inputs).join('\n') } });
}

for (const [i, [en, ar, language, query]] of fixture.groups.flat().entries()) {
  const id = 'w' + String(i + 1).padStart(2, '0');
  const direction = !ar ? 'ar-en' : !en ? 'en-ar' : undefined;
  add(id, en, ar, i % 2 ? 'north' : 'south', [[1490, 1500], [1700, 1710], [1550, 1590]][i % 3]);
  // Exact text decoys expose post-filtering and missing-date errors.
  add('excluded' + id, query, query, i % 3 ? 'north' : 'outside', [[1560, 1570], [], [1701, 1750]][i % 3]);
  queries.push({ id, family: 'group' + Math.floor(i / 4), split: 'dev', query, language,
    task: direction ? 'cross-language' : language === 'mixed' ? 'mixed-script' : 'thematic',
    ...(direction && { direction }), judgments: [{ documentId: id, grade: 3 }] });
}
const { corpusVersion, querySetVersion } = fixture;
const set = importSet({ corpusVersion, querySetVersion, queries });
assert.equal(set.queries.length, 48);
const eligible = works.filter(({ _source: s }) => s.institutionIds.some(id => filters.institutionIds.includes(id))
  && s.dateStart <= filters.year[1] && s.dateEnd >= filters.year[0]);
const ids = eligible.map(w => w._source.documentId);
assert.deepEqual(ids, queries.map(q => q.id));
const translations = new Set(eligible.filter(w => w._source.availableLocales.length === 2).map(w => w._source.documentId));
const texts = [...new Set(works.flatMap(w => Object.values(w.inputs)))];
const mount = (file, target) => ['--mount', 'type=bind,source=' + resolve(file) + ',target=' + target + ',readonly'];

function infer(name, model) {
  const directory = '.tools/' + name + '-' + model.revision.slice(0, 8);
  const payload = { passages: texts.map(text => ({ kind: 'passage', text })),
    queries: queries.map(q => ({ kind: 'query', text: queryText(q.query).text })) };
  const result = JSON.parse(execFileSync('docker', ['run', '--rm', '-i', '--pull=never', '--network=none',
    '--read-only', '--cap-drop=ALL', '--cpus=2', ...mount(directory, '/model'),
    ...mount('inference/compare.py', '/service/compare.py'), ...mount('inference/bge.json', '/service/bge.json'),
    'discovery-e5:d17', 'python', 'compare.py', name],
  { input: JSON.stringify(payload), encoding: 'utf8', timeout: 600000, maxBuffer: 16000000 }));
  assert.equal(result.fingerprint, sha(Object.fromEntries(Object.entries(model).sort(([a], [b]) => a < b ? -1 : 1))));
  assert.equal(result.passages.length, texts.length);
  assert.equal(result.queries.length, queries.length);
  const all = [...result.passages, ...result.queries];
  for (const { vector } of all) {
    assert.equal(vector.length, model.dimensions);
    assert.ok(Math.abs(Math.hypot(...vector) - 1) < 1e-4);
  }
  return { lookup: new Map(texts.map((text, i) => [text, result.passages[i].vector])),
    vectors: result.queries.map(row => row.vector),
    stats: { name: model.model, fingerprint: result.fingerprint, dimensions: model.dimensions,
      peakMiB: round(result.peakKiB / 1024), queryMs: timing(result.queryMs),
      passageSeconds: round(result.passageSeconds), truncated: all.filter(row => row.truncated).length } };
}

const template = plugin.services.workMapping().template(prefix).body.template;
const indexBase = prefix + '-d19-';
const mapping = { ar: 'vectorAr', en: 'vectorEn', combined: 'combined' };
async function install(index, data, locales, identity) {
  const field = { type: 'knn_vector', dimension: data.stats.dimensions,
    method: { name: 'hnsw', engine: 'lucene', space_type: 'cosinesimil' } };
  const properties = Object.fromEntries(locales.map(l => [mapping[l], field]));
  await client.indices.create({ index, body: {
    settings: { ...template.settings, number_of_shards: 1, number_of_replicas: 0, 'index.knn': true },
    mappings: { ...template.mappings, _meta: { ...template.mappings._meta, identity },
      properties: { ...template.mappings.properties, ...properties }, _source: { excludes: Object.keys(properties) } },
  } });
  const rows = works.flatMap(({ _id, _source, inputs }) => {
    const source = { ..._source };
    for (const l of locales) if (inputs[l]) source[mapping[l]] = data.lookup.get(inputs[l]);
    return [{ index: { _index: index, _id } }, source];
  });
  const { body } = await client.bulk({ index, refresh: true, body: rows });
  assert.equal(body.errors, false);
  assert.equal((await client.count({ index })).body.count, works.length);
  return (await client.indices.stats({ index, metric: 'store' })).body.indices[index].primaries.store.size_in_bytes;
}

async function hits(index, body) {
  const result = await client.search({ index, allow_partial_search_results: false, body: { ...body, _source: false } });
  assert.equal(result.body.timed_out, false);
  assert.equal(result.body._shards.failed, 0);
  return result.body.hits.hits.map(hit => {
    assert.equal(hit._index, index);
    const documentId = hit._id.split(':').at(-1);
    assert.ok(ids.includes(documentId), 'Filter leak');
    return { documentId, score: hit._score };
  });
}
const overlap = (actual, expected) => actual.filter(id => expected.includes(id)).length / expected.length;
const dot = (a, b) => a.reduce((sum, x, i) => sum + x * b[i], 0) / (Math.hypot(...a) * Math.hypot(...b));
async function trial(index, data, locales) {
  const search = async (vector, k) => {
    const branches = await Promise.all(locales.map(async locale =>
      (await hits(index, nearest(vector, filters, k, locale))).map(hit => ({ ...hit, locale }))));
    return rankWorks(branches.flat(), k);
  };
  const orders = [], times = [], recalls = [];
  let bilingual = 0;
  await search(data.vectors[0], 20);
  for (const vector of data.vectors) {
    const exact = eligible.map(({ inputs, _source }) => ({
      documentId: _source.documentId, score: Math.max(...locales.filter(l => inputs[l])
        .map(l => dot(vector, data.lookup.get(inputs[l])))),
    })).sort((a, b) => b.score - a.score || (a.documentId < b.documentId ? -1 : 1));
    const five = await search(vector, 5);
    recalls.push(overlap(five.map(hit => hit.documentId), exact.slice(0, 5).map(hit => hit.documentId)));
    const start = performance.now();
    const order = await search(vector, 20);
    times.push(performance.now() - start);
    assert.equal(order.length, 20);
    bilingual += order.slice(0, 5).filter(hit => translations.has(hit.documentId)).length;
    orders.push(order);
  }
  return { orders, metrics: { searchMs: timing(times), filteredRecall5: round(recalls.reduce((a,b) => a + b) / recalls.length),
    worstRecall5: Math.min(...recalls), bilingualTop5Share: round(bilingual / (5 * queries.length)) } };
}

function compare(first, second) {
  const report = evaluate({ corpusVersion, querySetVersion, release: 'd19', activeId: first, draftId: second,
    queries: queries.map((q, i) => ({ ...q, judgments: ids.map(documentId => ({ documentId, grade: q.id === documentId ? 3 : 0 })),
      active: runs[first][i].map(r => r.documentId), draft: runs[second][i].map(r => r.documentId) })) });
  const { overall, byLanguage, byDirection, byTask } = report;
  return { first, second, overall, byLanguage, byDirection, byTask };
}
const runs = {};
try {
  const info = (await client.info()).body;
  assert.equal(info.version.number, version);
  const report = { corpusVersion, querySetVersion, fixtureSha256: sha(fixture), engine: version,
    cpu: cpus()[0].model, threads: 2, works: works.length, eligible: ids.length, filters,
    queries: queries.length, uniquePassages: texts.length, models: {}, trials: {} };
  for (const [name, model] of [['e5', e5], ['bge', { ...e5, ...bge }]]) {
    const data = infer(name, model);
    report.models[name] = data.stats;
    console.log(name, data.stats);
    for (const [layout, locales] of [['separate', ['ar','en']], ['combined', ['combined']]]) {
      const id = name + '-' + layout;
      const index = indexBase + id;
      const identity = sha([data.stats.fingerprint, layout, 'ar-LF-en-v1', filters, report.fixtureSha256]);
      const storeBytes = await install(index, data, locales, identity);
      const { orders, metrics } = await trial(index, data, locales);
      runs[id] = orders;
      report.trials[id] = { identity, storeBytes, ...metrics };
      console.log(id, metrics);
      if (!runs.bm25) {
        runs.bm25 = [];
        for (const { query } of queries) {
          const { fallback } = plan({ query, filters });
          runs.bm25.push(await hits(index, { query: fallback, size: 20, sort: [{ _score: 'desc' }, { documentId: 'asc' }] }));
        }
      }
    }
  }
  report.comparisons = [['bm25','e5-separate'], ['e5-separate','bge-separate'],
    ['e5-combined','e5-separate'], ['bge-combined','bge-separate']].map(pair => compare(...pair));
  report.targets = queries.map(({ id, language }, i) => ({
    id, language, ranks: Object.fromEntries(Object.entries(runs).map(([key, rows]) => [
      key, rows[i].findIndex(r => r.documentId === id) + 1 || null,
    ])),
  }));
  report.example = Object.fromEntries(Object.entries(runs).map(([key, result]) =>
    [key, result[2].slice(0, 3).map(({ documentId, score, locale }) => ({ documentId, score, locale }))]));
  mkdirSync('test-results', { recursive: true });
  const file = 'test-results/d19-' + version + '.json';
  writeFileSync(file, JSON.stringify(report, null, 2) + '\n');
  console.log('D19 comparison saved', file);
} finally {
  await client.close();
}
