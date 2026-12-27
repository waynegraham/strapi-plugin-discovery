import assert from 'node:assert/strict';
import { operate } from '../worker/operations.mts';

const uid = 'api::work.work';
const table = 'discovery_sync.vector_jobs';

// Real publication, PostgreSQL and Lucene. Only the model is replaced so
// we can stop an inference call across a withdrawal or a release change.
export async function testVectors(app, client, onReady, onFailure) {
  const plugin = app.plugin('discovery');
  const sync = plugin.service('publicationSync');
  const service = plugin.service('embedding');
  const { enabled, passages, query } = service;
  const semantic = plugin.service('semanticSearch');
  const db = app.db.connection;
  const stream = sync.target();
  const works = app.documents(uid);
  const publish = { status: 'published' };
  const code = 'D18-ONE';
  const data = { iabCode: code, titleEn: 'D18 Gilded manuscript', titleAr: 'مصحف مذهب ١٨' };
  if (app.contentType(uid).attributes.identifiers)
    data.identifiers = [{ type: 'IAB', value: code, preferred: true }];
  const { documentId } = await works.create({ ...publish, data });
  const id = uid + ':' + documentId;
  const key = { stream, tag: 'g18', document_id: documentId };
  const queue = () => db(table).where(key);
  const job = () => sync.vectors.process();
  const status = () => operate(sync, ['vector-status', 'g18']);
  const active = await sync.release();
  const index = active.index.replace(/-g\d+$/, '-g18');
  const activate = generation => sync.release().then(({ epoch }) =>
    operate(sync, ['activate', generation, String(epoch), 'operator', 'Verify D18']));
  const apply = async () => {
    const where = { generation: stream, uid, document_id: documentId };
    const state = db('discovery_sync.state').where(where);
    const { desired: version } = await state.clone().first();
    await state.update({ queued: version });
    return sync.apply({ generation: stream, uid, documentId, version });
  };
  const change = async patch => {
    await works.update({ ...publish, documentId, data: patch });
    assert.equal(await apply(), 'indexed');
  };
  const check = async (ar, en) => {
    await client.indices.refresh({ index });
    for (const [field, visible] of [['vectorAr', ar], ['vectorEn', en]]) {
      const { body } = await client.count({ index, body: { query: { bool: {
        filter: [{ ids: { values: [id] } }, { exists: { field } }],
      } } } });
      assert.equal(body.count, Number(visible), field);
    }
    const { body } = await client.get({ index, id });
    assert.deepEqual(body._source, (await plugin.service('workProjection').read(documentId))._source);
  };
  const calls = [];
  const infer = async inputs => inputs.map(input => {
    const { text, digest, templateTruncated } = service.workPassage(input);
    calls.push(text);
    const vector = Array(768).fill(0);
    vector[parseInt(digest.slice(0, 4), 16) % 768] = 1;
    return { fingerprint: service.fingerprint, digest, vector, templateTruncated,
      inputTokens: 9, usedTokens: 9, truncated: false };
  });
  const pause = async action => {
    const started = Promise.withResolvers();
    const finish = Promise.withResolvers();
    service.passages = async inputs => {
      const result = await infer(inputs);
      started.resolve();
      await finish.promise;
      return result;
    };
    const delayed = job();
    try {
      await Promise.race([started.promise, delayed.then(r => assert.fail('Did not start inference: ' + r))]);
      service.passages = infer;
      await action();
    } finally {
      service.passages = infer;
      finish.resolve();
    }
    assert.equal(await delayed, 'obsolete');
  };
  try {
    await sync.beginVectors('g18');
    assert.equal((await sync.step('g18', 1)).ready, false);
    assert.equal((await status()).copying, true);
    // Publish after the initial inventory. Resume must checkpoint this
    // new key too. Both languages intentionally duplicate another Work.
    const duplicate = { ...data, iabCode: 'D18-TWO' };
    if (data.identifiers) duplicate.identifiers = [{ ...data.identifiers[0], value: duplicate.iabCode }];
    await works.create({ ...publish, data: duplicate });
    const initial = await operate(sync, ['resume', 'g18']);
    assert.ok(initial.locales >= 2 && initial.missing === initial.locales && !initial.copying);
    assert.equal(await job(), 'idle');
    await assert.rejects(activate('g18'), /Incomplete vector/);
    assert.equal((await sync.release()).generation, active.generation);
    service.enabled = () => true;
    service.passages = infer;
    for (let n = 0; n < initial.works; n++) assert.equal(await job(), 'embedded');
    assert.equal(await job(), 'idle');
    assert.equal(new Set(calls).size, calls.length);
    assert.equal((await status()).missing, 0);
    await check(true, true);
    // Lose the vector fields without changing lexical text or version. SQL
    // progress alone must not authorize a switch. Replay repairs the copy.
    const current = (await client.get({ index, id })).body;
    await client.index({ index, id, version: current._version, version_type: 'external_gte', body: current._source });
    await assert.rejects(activate('g18'), /Incomplete vector coverage/);
    await works.update({ ...publish, documentId, data: { earliestDate: 1700 } });
    await activate('g18');
    assert.equal((await sync.release()).modelFingerprint, service.fingerprint);
    const count = calls.length;
    const cached = await operate(sync, ['vector-rebuild', 'g181']);
    assert.equal(cached.missing, 0);
    assert.equal(cached.works, initial.works);
    assert.equal(await job(), 'idle');
    await change({ earliestDate: 1800, latestDate: 1850 });
    assert.equal(await job(), 'idle');
    await check(true, true);
    const unit = Array(768).fill(0);
    unit[0] = 1;
    service.query = async () => ({ fingerprint: service.fingerprint, vector: unit });
    const matching = () => semantic.search({ query: 'manuscript', filters: { year: [1850, 1850] } });
    const found = await matching();
    assert.deepEqual(found.items.map(hit => [hit.documentId, hit.rank]), [[documentId, 1]]);
    assert.equal(found.epoch, (await sync.release()).epoch);
    assert.doesNotMatch(JSON.stringify(found), /_source|_index|vector|PRIVATE/);
    const afterWithdrawal = await onReady?.(documentId);
    await works.update({ ...publish, documentId, data: { titleAr: 'تحديث عربي ١٨' } });
    assert.deepEqual((await matching()).items, []);
    assert.equal(await apply(), 'indexed');
    console.log('D19 filtered bilingual deduplication, inclusive years and stale hit suppression passed');
    await check(false, true);
    assert.equal(await job(), 'embedded');
    assert.deepEqual(calls.slice(count), ['تحديث عربي ١٨']);
    await check(true, true);
    console.log('D18 checkpoint resume, activation gate, cache reuse and selective edits passed');

    await change({ titleAr: 'سحب متأخر' });
    await pause(() => change({ titleAr: null }));
    await check(false, true);
    await afterWithdrawal?.();
    assert.equal((await status()).missing, 0);
    await change({ titleEn: 'Old asynchronous title' });
    await pause(async () => {
      await change({ titleEn: 'Current asynchronous title' });
      assert.equal(await job(), 'embedded');
    });
    await check(false, true);
    await change({ titleEn: 'Lost acknowledgment' });
    const writer = plugin.service('connection').indexingClient();
    const send = writer.index;
    writer.index = async (...args) => {
      await send.apply(writer, args);
      throw new Error('Lost response');
    };
    try { assert.equal(await job(), 'retrying'); }
    finally { writer.index = send; }
    await queue().update({ due: db.fn.now() });
    assert.equal(await job(), 'embedded');
    assert.equal(calls.filter(text => text === 'Lost acknowledgment').length, 1);
    await change({ titleEn: 'Lease expired' });
    await pause(async () => {
      assert.equal(await job(), 'idle');
      await queue().update({ due: db.fn.now() });
      assert.equal(await job(), 'embedded');
    });
    await check(false, true);
    await change({ titleEn: 'Transient failure' });
    service.passages = async () => { throw new Error('PRIVATE'); };
    for (let i = 1; i <= 5; i++) {
      await queue().update({ due: db.fn.now() });
      assert.equal(await job(), i === 5 ? 'quarantined' : 'retrying');
    }
    assert.equal((await status()).quarantined, 1);
    assert.equal(await job(), 'idle');
    const [failed] = await operate(sync, ['vector-quarantine', 'g18']);
    assert.deepEqual(Object.keys(failed).sort(), ['document_id', 'tag', 'version']);
    await assert.rejects(sync.vectors.retry({ ...failed, version: failed.version - 1 }));
    if (onFailure) await onFailure(failed);
    else await operate(sync, ['vector-retry', 'g18', documentId, String(failed.version)]);
    service.passages = infer;
    assert.equal(await job(), 'embedded');
    await check(false, true);
    await change({ titleEn: 'Delayed across release' });
    await pause(async () => {
      await operate(sync, ['rebuild', 'g19']);
      await activate('g19');
    });
    const next = await sync.release();
    assert.equal(next.generation, 'g19');
    assert.equal(next.modelFingerprint, undefined);
    await assert.rejects(matching(), /Semantic search unavailable/);
    await check(false, false);
    await change({ titleEn: 'Delayed across deletion' });
    await pause(async () => {
      await works.unpublish({ documentId });
      assert.equal(await apply(), 'removed');
    });
    assert.equal(await queue().first(), undefined);
    for (const target of [index, next.index]) assert.equal((await client.exists({ index: target, id })).body, false);
    await operate(sync, ['rollback', 'g18', String(next.epoch), 'operator', 'Check mirrored removal']);
    assert.equal((await sync.release()).modelFingerprint, service.fingerprint);
    assert.equal((await client.exists({ index, id })).body, false);
    console.log('D18 reordered results, withdrawal, quarantine replay, cutover and mirrored removal passed');
  } finally {
    Object.assign(service, { enabled, passages, query });
  }
}
