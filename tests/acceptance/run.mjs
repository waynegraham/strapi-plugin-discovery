import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, writeFileSync } from 'node:fs';
import { cpus, totalmem } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { createWorkIndex } from '../work-index.mjs';
import { fixture } from './fixture.mjs';

const directory = new URL('../../test-results/acceptance/', import.meta.url);
const save = (name, value) => writeFileSync(new URL(name + '.json', directory), JSON.stringify(value, null, 2) + '\n');
const generation = 'g24';
const uid = 'api::work.work';
const status = 'published';
const ms = start => Math.ceil(performance.now() - start);

async function settle(sync, worker, client, index, size) {
  const deadline = Date.now() + 900000;
  let tick = 0;
  while (Date.now() < deadline) {
    assert.equal(worker.exitCode, null, 'Worker exited');
    const report = await sync.health();
    const { publication, vector } = report;
    if (tick++ % 10 === 0) console.log('Outstanding indexing and vector jobs', publication.pending, vector.pending);
    assert.equal(publication.quarantined + vector.quarantined, 0, 'Worker exhausted retries');
    if (publication.pending + vector.pending === 0) {
      await client.indices.refresh({ index });
      const { indexed } = await sync.health();
      assert.equal(indexed?.total, size);
      assert.equal(indexed.vectorAr, indexed.ar);
      assert.equal(indexed.vectorEn, indexed.en);
      return indexed;
    }
    await delay(1500);
  }
  throw new Error('Publication and vector queues did not drain');
}

async function comparison(catalog, queries, works) {
  const order = result => result.matches.slice(0, 20).map(item => item.source.identifier);
  const rows = [];
  for (const example of queries) {
    const input = { query: example.query, locale: example.language === 'ar' ? 'ar' : 'en',
      facets: [], filters: {}, page: 1, pageSize: 20 };
    const active = await catalog.search({ ...input, profile: 'lexical' }, false);
    const draft = await catalog.search({ ...input, profile: 'hybrid' }, false);
    assert.equal(draft.release, active.release);
    const contribution = draft.matches.find(item => item.source.identifier === example.expected)?.contributions;
    rows.push({ ...example, active: order(active), draft: order(draft), branch: draft.branch,
      fallback: !!draft.warning, contribution });
    if (rows.length % 40 === 0) console.log('Ranked', rows.length, 'queries');
  }
  // Test every unique identifier, including distractors, on the shared exact-code path.
  let first = 0;
  for (const { iabCode } of works) {
    const data = await catalog.search({ query: iabCode, locale: 'en', facets: [], filters: {},
      profile: 'hybrid', page: 1, pageSize: 1 }, false);
    if (data.branch === 'identifier' && order(data)[0] === iabCode) first++;
  }
  return { rows, codes: { total: works.length, first } };
}

async function traffic(app, queries, client, index, ids) {
  const url = 'http://127.0.0.1:' + app.server.httpServer.address().port + '/api/discovery/search';
  async function search(example, profile) {
    const started = performance.now();
    const input = { query: example.query, locale: example.language === 'ar' ? 'ar' : 'en', profile, pageSize: 20 };
    let outcome = 'error';
    try {
      const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input), signal: AbortSignal.timeout(10000) });
      const text = await response.text();
      assert.doesNotMatch(text, /PRIVATE|_source|fingerprint|authorization/i);
      const { meta } = JSON.parse(text);
      if (response.ok && meta?.effectiveMode === profile && !meta.warning) outcome = 'ok';
      else if (meta?.warning === 'semantic_unavailable') outcome = 'fallback';
      else if (response.status === 429) outcome = 'limited';
    } catch (error) {
      if (error instanceof assert.AssertionError) throw error;
    }
    return { id: example.id, profile, outcome, ms: ms(started) };
  }

  const changes = [];
  async function update(i) {
    const documentId = ids[i * 25 + 24];
    const marker = 'D24 revision ' + i;
    await app.documents(uid).update({ status, documentId, data: { descriptionEn: marker } });
    const start = performance.now();
    while (ms(start) < 90000) {
      const { body } = await client.search({ index, allow_partial_search_results: false, body: {
        size: 1, query: { ids: { values: [uid + ':' + documentId] } }, _source: ['description.en'],
      } });
      if (body.hits.hits[0]?._source.description?.en === marker) {
        changes.push(ms(start));
        return;
      }
      await delay(200);
    }
    changes.push(null);
  }

  // A single loopback address shares the public 60/minute quota. Send a synchronized
  // wave every 12 seconds. Do not change the endpoint, client IP or rate limit.
  const inputs = queries.filter(q => q.task !== 'known' && q.split === 'dev');
  // These first HTTP requests follow ranking capture. Cold processes run separately.
  const cold = [await search(inputs[0], 'lexical'), await search(inputs[0], 'hybrid')];
  console.log('First public requests', cold);
  const samples = [];
  const writes = [];
  const start = performance.now();
  for (let wave = 0; wave < 75; wave++) {
    await delay(Math.max(0, wave * 12000 - ms(start)));
    if (wave % 3 === 0) writes.push(update(wave / 3).catch(() => { changes.push(null); }));
    const group = await Promise.all(Array.from({ length: 10 }, (_, i) =>
      search(inputs[(wave * 5 + Math.floor(i / 2)) % inputs.length], i % 2 ? 'hybrid' : 'lexical')));
    samples.push(...group);
    if (wave % 5 === 0) {
      save('progress', { cold, samples, changes });
      console.log('Warm requests', samples.length, 'elapsed seconds', Math.floor(ms(start) / 1000));
    }
  }
  await delay(Math.max(0, 900000 - ms(start)));
  const elapsedMs = ms(start);
  await Promise.all(writes);
  return { cold, clients: 10, intervalMs: 12000, elapsedMs, samples, changes };
}

export async function acceptance(app) {
  mkdirSync(directory, { recursive: true });
  const plugin = app.plugin('discovery');
  const client = plugin.service('connection').indexingClient();
  const sync = plugin.service('publicationSync');
  const { index: initial } = await createWorkIndex(app, client, process.env.DISCOVERY_TEST_INDEX);
  assert.equal(sync.target(), initial);
  assert.ok(plugin.service('embedding').enabled());
  const { works, queries, ...versions } = fixture();
  assert.equal(works.length, 1000);
  const { revisionId: parent, epoch, config } = await sync.release();
  const { id: revision } = await sync.revisions.save({
    parent, epoch, config: { ...config, rankedProfiles: ['hybrid'] },
  }, 'test-editor');
  await sync.revisions.submit({ revision }, 'test-editor');
  await sync.begin(generation, revision);
  assert.equal((await sync.step(generation)).ready, true);
  await sync.publish({ parent, epoch, revision, generation, reason: 'Isolated D24 experiment' }, 'test-publisher');
  const active = await sync.release();
  const identity = { ...versions, engine: process.env.DISCOVERY_ENGINE_VERSION, node: process.version,
    hardware: { cpu: cpus()[0].model, logical: cpus().length, memoryGiB: Math.round(totalmem() / 2 ** 30) },
    release: 'r' + active.epoch, generation, model: active.modelFingerprint,
    activeId: config.profile, draftId: 'e5-balanced-rrf-k100', mappingHash: active.mappingHash };
  // Avoid concurrent startup DDL during the publication burst. Let the worker
  // drain the transactional outbox once all synthetic publications commit.
  const ids = [];
  for (const data of works) {
    ids.push((await app.documents(uid).create({ status, data })).documentId);
    if (ids.length % 200 === 0) console.log('Published', ids.length);
  }
  const worker = fork(new URL('../../worker/index.mts', import.meta.url));
  const ended = once(worker, 'exit');
  try {
    const coverage = await settle(sync, worker, client, active.index, works.length);
    if (process.env.DISCOVERY_TEST_COLD_ONLY === '1') {
      const probes = [];
      for (const profile of ['lexical', 'hybrid']) {
        const probe = fork(new URL('./cold.mjs', import.meta.url), [profile, String(Date.now())]);
        probe.once('message', result => probes.push(result));
        const [code] = await once(probe, 'exit');
        assert.equal(code, 0);
      }
      assert.equal(probes.length, 2);
      save('cold', { ...identity, coverage, probes });
      console.log('First requests in fresh Strapi processes', probes);
      return;
    }
    const ranks = await comparison(plugin.service('catalogSearch'), queries, works);
    save('rankings', { ...identity, coverage, ...ranks });
    const load = await traffic(app, queries, client, active.index, ids);
    await settle(sync, worker, client, active.index, works.length);
    const scan = await sync.reconcile();
    assert.ok(scan);
    assert.equal((await sync.release()).epoch, active.epoch);
    save('load', { ...identity, coverage, ...load, scan });
    console.log('Saved D24 measurements under test-results/acceptance');
  } finally {
    if (worker.connected) worker.disconnect();
    const [code] = await ended;
    assert.equal(code, 0);
  }
}
