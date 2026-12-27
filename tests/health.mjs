import assert from 'node:assert/strict';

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
  const health = await call('health');
  assert.equal(health.generation, generation);
  assert.equal(health.scan.persistent, true);
  assert.equal(health.publication.quarantined, 1);
  assert.equal(health.published, await app.documents(uid).count({ status: 'published' }));
  assert.equal(health.indexed?.total, (await client.count({ index })).body.count);
  assert.ok(health.indexed.en > 0);
  assert.ok(health.traffic.some(row => row.errors > 0));
  assert.ok(health.traffic.some(row => row.empty > 0 && row.p95 >= 0));
  assert.doesNotMatch(JSON.stringify(health), /admin:|api::|Blue|Ottoman|Gilded|documentId|query|snapshot|actor/i);
  assert.ok(!JSON.stringify(health).includes(documentId));
  const reader = plugin.service('connection').readClient();
  const search = reader.search;
  reader.search = async () => { throw new Error('PRIVATE'); };
  try { assert.equal((await call('health')).indexed, null); }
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
  assert.ok(Number.isInteger((await call('health')).publication.age));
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
