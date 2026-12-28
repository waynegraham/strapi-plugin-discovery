import assert from 'node:assert/strict';
import discovery from 'strapi-plugin-discovery/strapi-server';

async function verifyMonitoring(app) {
  const db = app.db.connection;
  async function replica(suffix = 'metrics') {
    const service = discovery.services.publicationSync({ strapi: {
      db: app.db, plugin: name => app.plugin(name), documents: { use() {} }, log: app.log,
    } });
    await service.enable({ prefix: process.env.DISCOVERY_TEST_INDEX + '-' + suffix, generation: 'g1' });
    return service;
  }
  const left = await replica();
  const right = await replica();
  const stream = left.target();
  const metrics = () => db('discovery_sync.search_metrics').where({ stream });
  const beats = () => db('discovery_sync.worker_heartbeats').where({ stream });
  for (let i = 0; i < 19; i++)
    left.monitor.record('ar', 'hybrid', 295, { zero: i === 0, fallback: true });
  right.monitor.record('ar', 'hybrid', 2500, 'restart');
  await Promise.all([left.monitor.heartbeat('publication'), right.monitor.heartbeat('publication')]);
  assert.equal((await beats()).length, 1);
  // Simulate a late heartbeat arriving after a newer poll has committed.
  const [{ seen }] = await beats().update({ seen: db.raw("now() + interval '1 minute'") }).returning('seen');
  await left.monitor.heartbeat('publication');
  assert.deepEqual((await beats().first()).seen, seen);
  await Promise.all([left.monitor.close(), right.monitor.close()]);
  const restarted = (await replica()).monitor;
  const report = await restarted.read();
  assert.deepEqual(report.traffic, [
    { locale: 'ar', mode: 'hybrid', requests: 20, errors: 0, empty: 1, fallbacks: 19, restarts: 1, p95: 300 },
  ]);
  assert.ok(Number.isInteger(report.workers.publication));
  assert.equal(report.workers.vector, null);
  const other = (await replica('separate')).monitor;
  assert.deepEqual((await other.read()).traffic, []);
  assert.equal((await other.read()).workers.publication, null);
  await metrics().update({ bucket: db.raw("bucket - interval '25 hours'") });
  restarted.record('ar', 'hybrid', 10, { zero: false, fallback: false });
  assert.deepEqual((await restarted.read()).trends, [
    { locale: 'ar', mode: 'hybrid', requests: 1, empty: 0, priorRequests: 20, priorEmpty: 1 },
  ]);
  await metrics().update({ bucket: db.raw("bucket - interval '49 hours'") });
  assert.deepEqual((await restarted.read()).trends, []);
  await restarted.prune();
  assert.equal((await metrics()).length, 0);
}

function api(origin, accounts) {
  return async (path, body, status = 200, grant = path === 'health' ? 'view' : 'operate') => {
    const response = await fetch(origin + '/discovery/' + path, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: 'Bearer ' + accounts.get(grant), 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const text = await response.text();
    assert.equal(response.status, status, path + ' ' + text.slice(0, 200));
    assert.doesNotMatch(text, /PRIVATE|127\.0\.0\.1|_source|_index|authorization|password|content_hash|fingerprint/i);
    if (status === 200) assert.match(response.headers.get('cache-control'), /no-store/);
    return JSON.parse(text);
  };
}

export async function retryVector(origin, accounts, failed) {
  const call = api(origin, accounts);
  const report = await call('health');
  assert.equal(report.vector.quarantined, 1);
  assert.ok(report.embeddings);
  assert.ok(report.indexed?.vectorEn > 0);
  const job = (await call('operations/recovery')).failures.find(row => row.kind === 'vector');
  assert.deepEqual(job, { kind: 'vector', epoch: report.epoch, generation: failed.tag,
    documentId: failed.document_id, version: failed.version });
  await call('operations/retry', { ...job, epoch: job.epoch + 1 }, 409);
  assert.deepEqual(await call('operations/retry', job), { queuedVersion: job.version });
  await call('operations/retry', job, 409);
  assert.equal((await call('operations/recovery')).history[0].action, 'vector');
}

export async function testHealth(app, origin, accounts, client, browserToken) {
  await verifyMonitoring(app);
  const call = api(origin, accounts);
  const plugin = app.plugin('discovery');
  const sync = plugin.service('publicationSync');
  const { epoch, generation, index } = await sync.release();
  const uid = 'api::work.work';
  const { documentId } = await app.documents(uid).create({ status: 'published',
    data: { iabCode: 'OPS-1', titleEn: 'PRIVATE sentinel' } });
  const db = app.db.connection;
  const state = () => db('discovery_sync.state').where({ generation: sync.target(), uid, document_id: documentId });
  const { desired: version } = await state().first();
  await state().update({ queued: version });
  const job = { uid, documentId, generation: sync.target(), version };
  const writer = plugin.service('connection').indexingClient();
  const send = writer.index;
  writer.index = async () => { throw new Error('PRIVATE worker failure'); };
  try {
    for (let i = 1; i <= 5; i++) {
      await assert.rejects(sync.apply(job), /PRIVATE/);
      await sync.failed(job, i === 5);
    }
  } finally { writer.index = send; }
  await client.indices.refresh({ index });
  await call('operations/reconcile', { epoch: epoch + 1 }, 409);
  assert.equal((await call('health')).scan, null);
  await call('operations/reconcile', { epoch });
  assert.equal((await call('health')).scan.persistent, false);
  await call('operations/reconcile', { epoch });
  await sync.monitor.heartbeat('publication');
  await db('discovery_sync.worker_heartbeats').where({ stream: sync.target(), kind: 'publication' })
    .update({ seen: db.raw("now() - interval '2 minutes'") });
  sync.monitor.record('ar', 'hybrid', 220, { zero: true, fallback: true });
  const health = await call('health');
  assert.equal(health.generation, generation);
  assert.equal(health.scan.persistent, true);
  assert.equal(health.publication.quarantined, 1);
  assert.equal(health.published, await app.documents(uid).count({ status: 'published' }));
  assert.equal(health.indexed?.total, (await client.count({ index })).body.count);
  assert.ok(health.indexed.en > 0);
  assert.ok(health.traffic.some(row => row.errors > 0));
  assert.ok(health.traffic.some(row => row.empty > 0 && row.p95 >= 0));
  assert.ok(health.monitoring.workers.publication >= 120);
  assert.ok(health.monitoring.traffic.some(row => row.errors > 0));
  assert.ok(health.monitoring.trends.some(row => row.locale === 'ar' && row.mode === 'hybrid' && row.empty > 0));
  for (const warning of ['PublicationWorker', 'Quarantine', 'PersistentDrift', 'Fallback', 'Errors'])
    assert.ok(health.warnings.includes(warning), warning);
  assert.doesNotMatch(JSON.stringify(health), /admin:|api::|Blue|Ottoman|Gilded|documentId|query|snapshot|actor/i);
  assert.ok(!JSON.stringify(health).includes(documentId));
  const reader = plugin.service('connection').readClient();
  const search = reader.search;
  reader.search = async () => { throw new Error('PRIVATE'); };
  try {
    const offline = await call('health');
    assert.equal(offline.indexed, null);
    assert.ok(offline.warnings.includes('Read'));
  }
  finally { reader.search = search; }
  const retry = { kind: 'publication', uid, documentId, version, epoch };
  assert.deepEqual((await call('operations/recovery')).failures, [retry]);
  await call('operations/retry', { ...retry, actor: 'admin:2' }, 400);
  await call('operations/retry', { ...retry, epoch: epoch + 1 }, 409);
  await call('operations/retry', retry, 403, 'view');
  // Reject the receipt after enqueueing and prove both changes roll back.
  await assert.rejects(sync.retry(job, { actor: 'invalid-actor', epoch }), { name: 'ZodError' });
  assert.equal((await state().first()).desired, version);
  assert.deepEqual((await call('operations/recovery')).failures, [retry]);
  if (browserToken) {
    const { verifyHealth } = await import('./health-browser.mjs');
    await verifyHealth(origin, browserToken, accounts.get('view'), documentId);
  } else {
    const results = await Promise.all([0, 1].map(() => fetch(origin + '/discovery/operations/retry', {
      method: 'POST', headers: { Authorization: 'Bearer ' + accounts.get('operate'), 'Content-Type': 'application/json' },
      body: JSON.stringify(retry),
    })));
    assert.deepEqual(results.map(res => res.status).sort(), [200, 409]);
  }
  await call('operations/retry', retry, 409);
  const { history, failures } = await call('operations/recovery');
  assert.deepEqual(failures, []);
  assert.equal(history.filter(row => row.action === 'publication').length, 1);
  const receipt = history.find(row => row.action === 'publication');
  assert.match(receipt.actor, /^admin:\d+$/);
  assert.equal(receipt.documentId, documentId);
  assert.equal(receipt.queuedVersion, version + 1);
  assert.equal(await sync.apply(job), 'obsolete');
  await db('discovery_sync.events').where({ generation: job.generation, uid, document_id: documentId, version: version + 1 })
    .update({ created_at: db.raw("now() - interval '61 seconds'") });
  const delayed = await call('health');
  assert.ok(delayed.publication.age >= 60);
  assert.ok(delayed.warnings.includes('PublicationLag'));
  await state().update({ queued: version + 1 });
  assert.equal(await sync.apply({ ...job, version: version + 1 }), 'indexed');
  assert.equal((await client.exists({ index, id: uid + ':' + documentId })).body, true);
  const build = { epoch, generation: 'g23' };
  await call('operations/rebuild', { ...build, generation: '*' }, 400);
  await call('operations/rebuild', { ...build, epoch: epoch + 1 }, 409);
  if (!browserToken) assert.deepEqual(await call('operations/rebuild', build), build);
  await call('operations/rebuild', build, 409);
  const progress = async () => (await call('health')).builds.find(row => row.generation === 'g23');
  assert.equal((await progress()).prepared, false);
  await call('releases/step', { generation: 'g23' });
  assert.equal((await progress()).prepared, true);
  assert.equal((await progress()).remaining, 0);
  await app.documents(uid).unpublish({ documentId });
  assert.equal((await progress()).replay, true);
  await call('releases/step', { generation: 'g23' });
  assert.equal((await progress()).remaining, 1);
  await call('releases/step', { generation: 'g23' });
  assert.equal((await progress()).remaining, 0);
  assert.equal((await progress()).replay, false);
  assert.equal((await sync.release()).epoch, epoch);
  assert.deepEqual((await call('operations/recovery')).history.slice(0, 4).map(row => row.action),
    ['step', 'step', 'step', 'rebuild']);
  console.log('D23 aggregate coverage, queue, drift, latency, quarantines, fenced retries, audit and rebuild passed');
}
