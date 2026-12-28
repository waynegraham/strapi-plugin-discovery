import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { openQueue } from '../../worker/queue.mts';
import { operate } from '../../worker/operations.mts';
import { testVectors } from '../vectors.mjs';
import { testRepair } from './repair.mjs';
import { testRebuild } from './rebuild.mjs';
import { testRankingSources } from './ranking-sources.mjs';

const uid = 'api::work.work';
const nativeUid = 'api::localized-item.localized-item';
const published = { status: 'published' };

export async function testSync(app, Client, node, prefix) {
  const plugin = app.plugin('discovery');
  const sync = plugin.service('publicationSync');
  await sync.enable({ prefix, generation: 'g2', nativeUid });
  if (app.contentType(uid).attributes.identifiers) await testRankingSources(app);
  const client = new Client({ node });
  const index = sync.target();
  const alias = prefix + '-release-g2';
  const works = app.documents(uid);
  const db = app.db.connection;
  const institution = await app.documents('api::institution.institution').create({
    ...published, data: { nameEn: 'D06 Archive', nameAr: 'أرشيف النشر' },
  });
  const data = {
    institution: institution.documentId,
    titleEn: 'Book', titleAr: 'كتاب', descriptionAr: 'مذهب', iabCode: 'D06-1', reviewNotes: 'PRIVATE',
  };
  if (app.contentType(uid).attributes.identifiers)
    data.identifiers = [{ type: 'IAB', value: data.iabCode, preferred: true }];
  let worker;
  try {
    await client.indices.create({ index, body: {
      aliases: { [alias]: {} }, settings: { number_of_shards: 1, number_of_replicas: 0 },
    } });
    const { documentId } = await works.create({ data });
    const id = uid + ':' + documentId;
    const key = { uid, document_id: documentId, generation: index };
    const state = () => db('discovery_sync.state').where(key).first();
    const events = () => db('discovery_sync.events').where(key).orderBy('version');
    const job = version => ({ generation: index, uid, documentId, version });
    const read = async (key = id) => (await client.get({ index: alias, id: key })).body._source;
    assert.equal(await state(), undefined);
    await assert.rejects(app.db.transaction(async () => {
      await works.publish({ documentId });
      assert.equal(await state(), undefined);
      throw new Error('rollback publication');
    }), /rollback publication/);
    assert.equal((await events()).length, 0);
    // A caller can catch an error and still commit. The savepoint must roll
    // back next() in that case, too.
    const detach = app.documents.use(async (ctx, next) => {
      const result = await next();
      if (ctx.uid === uid && ctx.action === 'publish') throw new Error('caught after next');
      return result;
    });
    try {
      await app.db.transaction(async () => {
        await assert.rejects(works.publish({ documentId }), /caught after next/);
      });
    } finally { detach(); }
    assert.equal(await works.findOne({ ...published, documentId }), null);
    assert.equal(await state(), undefined);
    await works.publish({ documentId });
    assert.equal((await state()).desired, 1);
    worker = await openQueue(app);
    assert.ok(await worker.dispatch());
    await worker.close();
    worker = await openQueue(app);
    assert.equal(await worker.consume(), 'indexed');
    assert.deepEqual((await read()).availableLocales, ['ar', 'en']);
    assert.equal((await read()).authorities[0].label.ar, 'أرشيف النشر');
    assert.match((await state()).content_hash, /^[a-f0-9]{64}$/);
    await works.update({ documentId, data: { titleAr: null } });
    assert.equal(await worker.dispatch(), false);
    await works.publish({ documentId });
    assert.ok(await worker.dispatch());
    assert.equal(await worker.consume(), 'indexed');
    const english = await read();
    assert.deepEqual(english.title, { en: 'Book' });
    assert.deepEqual(english.availableLocales, ['en']);
    assert.equal(english.description, undefined);
    assert.deepEqual(english.authorities[0].label, { en: 'D06 Archive' });
    await client.indices.refresh({ index });
    const { body: visible } = await client.search({ index: alias, body: {
      query: { match: { 'title.en': 'Book' } },
      highlight: { fields: { 'description.ar': { highlight_query: { match: { 'description.ar': 'مذهب' } } } } },
      aggs: { linked: { nested: { path: 'authorities' }, aggs: {
        labels: { terms: { field: 'authorities.label.ar.exact' } },
      } } },
    } });
    assert.equal(visible.hits.total.value, 1);
    assert.equal(visible.hits.hits[0].highlight, undefined);
    assert.deepEqual(visible.aggregations.linked.labels.buckets, []);
    assert.equal(await sync.apply(job(1)), 'obsolete');
    assert.equal(await sync.apply(job(2)), 'obsolete');
    assert.deepEqual(await read(), english);

    // Queue a version, then change the Work twice while the worker is offline.
    await works.update({ documentId, ...published, data: { titleEn: 'Old', institution: null } });
    const links = (await events()).at(-1).dependencies;
    assert.deepEqual(typeof links === 'string' ? JSON.parse(links) : links, {
      before: [{ kind: 'institution', documentId: institution.documentId }], after: [],
    });
    assert.ok(await worker.dispatch());
    await works.update({ documentId, ...published, data: { titleEn: 'Intermediate' } });
    await works.update({ documentId, ...published, data: { titleEn: 'Latest' } });
    assert.ok(await worker.dispatch());
    assert.equal(await worker.dispatch(), false);
    assert.equal(await sync.apply(job(5)), 'indexed');
    assert.equal(await worker.consume(), 'obsolete');
    assert.equal(await worker.consume(), 'obsolete');
    assert.equal((await read()).title.en, 'Latest');
    assert.equal((await state()).applied, 5);
    console.log('D06 committed outbox, rollback, restart, draft, paired withdrawal, coalescing and reordered jobs passed');

    await works.unpublish({ documentId });
    assert.ok(await worker.dispatch());
    assert.equal(await worker.consume(), 'removed');
    assert.equal((await client.exists({ index: alias, id })).body, false);
    assert.equal(await sync.apply(job(5)), 'obsolete');
    await assert.rejects(sync.apply({ ...job(6), generation: index + '-other' }), /Invalid Discovery job/);
    assert.equal((await client.exists({ index: alias, id })).body, false);
    assert.equal((await state()).content_hash, null);
    assert.equal((await state()).dirty, false);
    await works.delete({ documentId });
    assert.ok(await worker.dispatch());
    assert.equal(await worker.consume(), 'removed');
    assert.deepEqual((await events()).map(e => e.action),
      ['publish', 'publish', 'update', 'update', 'update', 'unpublish', 'delete']);

    const items = app.documents(nativeUid);
    const native = await items.create({ ...published, data: { title: 'Library' }, locale: 'en' });
    const nativeId = nativeUid + ':' + native.documentId;
    await items.update({ ...published, documentId: native.documentId, locale: 'ar', data: { title: 'مكتبة' } });
    assert.ok(await worker.dispatch());
    assert.equal(await worker.consume(), 'indexed');
    assert.deepEqual((await read(nativeId)).title, { ar: 'مكتبة', en: 'Library' });
    await items.unpublish({ documentId: native.documentId, locale: 'ar' });
    assert.ok(await worker.dispatch());
    assert.equal(await worker.consume(), 'indexed');
    assert.deepEqual((await read(nativeId)).title, { en: 'Library' });
    await items.unpublish({ documentId: native.documentId, locale: 'en' });
    assert.ok(await worker.dispatch());
    assert.equal(await worker.consume(), 'removed');
    assert.equal((await client.exists({ index: alias, id: nativeId })).body, false);
    console.log('D06 full withdrawal, repeated deletion and native Arabic withdrawal passed');
    await testRepair(app, worker, client, index, alias);

    // A write succeeded but the worker lost the response before acknowledging it.
    const retry = await items.create({ ...published, data: { title: 'Retry' }, locale: 'en' });
    assert.ok(await worker.dispatch());
    const writer = plugin.service('connection').indexingClient();
    const send = writer.index;
    writer.index = async (...args) => {
      await send.apply(writer, args);
      throw new Error('PRIVATE simulated failure');
    };
    try { assert.equal(await worker.consume(), 'retrying'); }
    finally { writer.index = send; }
    const retryState = () => db('discovery_sync.state').where({ document_id: retry.documentId }).first();
    assert.equal((await retryState()).last_error, 'retrying');
    assert.equal((await retryState()).applied, 0);
    let result = 'idle';
    for (let i = 0; i < 50 && result === 'idle'; i++) {
      await delay(100);
      result = await worker.consume();
    }
    assert.equal(result, 'indexed');
    assert.equal((await retryState()).dirty, false);
    assert.equal((await retryState()).last_error, null);
    assert.equal((await read(nativeUid + ':' + retry.documentId)).title.en, 'Retry');
    console.log('D06 pg-boss retry after unacknowledged OpenSearch write passed');

    await items.update({ ...published, documentId: retry.documentId, locale: 'en', data: { title: 'Poison' } });
    assert.ok(await worker.dispatch());
    writer.index = async () => { throw new Error('PRIVATE should never persist'); };
    try {
      const outcomes = [];
      const deadline = Date.now() + 45000;
      while (outcomes.length < 5 && Date.now() < deadline) {
        const result = await worker.consume();
        if (result === 'idle') await delay(250);
        else outcomes.push(result);
      }
      assert.deepEqual(outcomes, ['retrying', 'retrying', 'retrying', 'retrying', 'quarantined']);
    } finally { writer.index = send; }
    assert.equal((await retryState()).last_error, 'quarantined');
    assert.equal((await retryState()).dirty, true);
    const failures = await db('discovery_jobs.job').where({ state: 'failed' });
    assert.equal(failures.length, 1);
    assert.ok(!JSON.stringify(failures).includes('PRIVATE'));
    const [quarantined] = await operate(sync, ['quarantine']);
    assert.deepEqual(quarantined, { generation: index, uid: nativeUid, documentId: retry.documentId, version: 2 });
    assert.equal((await sync.reconcile()).quarantined, 1);
    assert.equal((await sync.reconcile()).persistent, true);
    assert.equal(await worker.dispatch(), false);
    assert.equal((await sync.health()).publication.quarantined, 1);
    assert.equal((await sync.recovery()).failures[0].documentId, retry.documentId);
    const args = ['retry', index, nativeUid, retry.documentId, '2'];
    assert.deepEqual(await operate(sync, args), { queuedVersion: 3 });
    await assert.rejects(sync.retry(quarantined), /no longer current/);
    const receipt = (await sync.recovery()).history[0];
    assert.equal(receipt.actor, 'cli');
    assert.equal(receipt.version, 2);
    assert.equal(receipt.queuedVersion, 3);
    assert.ok(await worker.dispatch());
    assert.equal(await worker.consume(), 'indexed');
    assert.equal((await read(nativeUid + ':' + retry.documentId)).title.en, 'Poison');
    assert.deepEqual(await sync.quarantine(), []);
    assert.equal((await operate(sync, ['reconcile'])).drift, 0);
    await items.unpublish({ documentId: retry.documentId, locale: 'en' });
    assert.ok(await worker.dispatch());
    assert.equal(await worker.consume(), 'removed');
    assert.equal((await retryState()).dirty, false);
    console.log('D07 five failures, sanitized quarantine, guarded replay and later removal passed');
    await testRebuild(app, worker, client, prefix);
    await testVectors(app, client);
  } finally {
    await worker?.close();
    await client.close();
  }
}
