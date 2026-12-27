import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { operate } from '../../worker/operations.mts';

const uid = 'api::work.work';
const native = 'api::localized-item.localized-item';
const published = { status: 'published' };

async function waitForBarrier(db) {
  for (let i = 0; i < 100; i++) {
    const waiting = await db('pg_stat_activity').where({ wait_event_type: 'Lock' })
      .whereRaw('datname = current_database()').where('query', 'like', '%"discovery_sync"."releases"%').first();
    if (waiting) return;
    await delay(25);
  }
  assert.fail('Expected a transaction waiting on the release row');
}

export async function testRebuild(app, worker, client, prefix) {
  const plugin = app.plugin('discovery');
  const ctx = { query: {}, state: { user: { id: 1 } }, set() {} };
  await plugin.controller('discovery').fields(ctx);
  const approved = ctx.body.paths.filter(p => !p.issue).map(p => p.key);
  if (app.contentType(uid).attributes.identifiers) {
    assert.equal(approved.length, 7, JSON.stringify(ctx.body.paths));
  } else assert.deepEqual(approved, ['institutionIds', 'year']);
  console.log('D12 verified approved facet paths', approved.join(', '));
  const sync = plugin.service('publicationSync');
  const writer = plugin.service('connection').indexingClient();
  const db = app.db.connection;
  const works = app.documents(uid);
  const institutions = app.documents('api::institution.institution');
  const institution = (await institutions.create({ ...published, data: {
    nameEn: 'Old museum', nameAr: 'متحف',
  } })).documentId;
  const create = async (code, fields = {}) => {
    const data = { iabCode: code, titleEn: code, titleAr: 'كتاب', ...fields };
    if (app.contentType(uid).attributes.identifiers)
      data.identifiers = [{ type: 'IAB', value: code, preferred: true }];
    return (await works.create({ data, ...published })).documentId;
  };
  const drain = async () => {
    while (await worker.dispatch()) assert.ok(['indexed', 'removed'].includes(await worker.consume()));
  };
  const get = async (index, id, type = uid) => (await client.get({ index, id: type + ':' + id })).body._source;
  const exists = async (index, id) => (await client.exists({ index, id: uid + ':' + id })).body;
  const old = await operate(sync, ['release']);
  assert.equal(old.generation, 'g2');
  assert.equal(old.index, sync.target());
  const next = prefix + '-works-v1-g3';
  const alias = prefix + '-release-g3';
  const activate = () => operate(sync, ['activate', 'g3', '1', 'editor', 'Verify rebuild']);
  const rollback = () => operate(sync, ['rollback', 'g2', '2', 'editor', 'Verify reversal']);
  const changed = await create('D08-EDIT', { institution, descriptionAr: 'سري' });
  const removed = await create('D08-DELETE');
  const items = app.documents(native);
  const doc = (await items.create({ ...published, locale: 'en', data: { title: 'Library' } })).documentId;
  await items.update({ ...published, documentId: doc, locale: 'ar', data: { title: 'مكتبة' } });

  // A later sequence number commits before an earlier publication. The
  // watermark must wait for the held transaction to make both visible.
  const gate = Promise.withResolvers();
  const created = Promise.withResolvers();
  const held = app.db.transaction(async () => {
    created.resolve(await create('D08-HELD'));
    await gate.promise;
  });
  const heldId = await Promise.race([created.promise, held]);
  await create('D08-LATER');
  const last = await db('discovery_sync.events').orderBy('id', 'desc').first();
  let started = false;
  const starting = sync.begin('g3').then(result => { started = true; return result; });
  try {
    await waitForBarrier(db);
    assert.equal(started, false);
  } finally { gate.resolve(); }
  await held;
  assert.equal((await starting).watermark, String(last.id));
  await drain();
  await assert.rejects(activate(), /not ready/);
  // The localized collection sorts before Works. Commit one checkpoint,
  // then lose a response during the next batch.
  assert.equal((await sync.step('g3', 1)).ready, false);
  const pending = () => db('discovery_sync.backfill').where({ tag: 'g3' }).orderBy(['uid', 'document_id']);
  const checkpoint = await pending();
  const send = writer.index;
  writer.index = async (...args) => {
    await send.apply(writer, args);
    throw new Error('Lost backfill acknowledgment');
  };
  try { await assert.rejects(sync.step('g3'), /Lost backfill/); }
  finally { writer.index = send; }
  assert.deepEqual(await pending(), checkpoint);
  assert.deepEqual(await sync.release(), old);
  assert.equal(await exists(old.alias, removed), true);
  await works.update({ ...published, documentId: changed, data: { titleEn: 'Updated', titleAr: null } });
  const copied = Promise.withResolvers();
  const resume = Promise.withResolvers();
  writer.index = async (...args) => {
    const result = await send.apply(writer, args);
    if (args[0].id === uid + ':' + removed) {
      copied.resolve();
      await resume.promise;
    }
    return result;
  };
  const filling = operate(sync, ['resume', 'g3']);
  try {
    await Promise.race([copied.promise, filling.then(() => assert.fail('Missing backfill write'))]);
    assert.equal(await exists(next, removed), true);
    await works.delete({ documentId: removed });
    await items.unpublish({ documentId: doc, locale: 'ar' });
  } finally {
    resume.resolve();
    writer.index = send;
  }
  assert.equal((await filling).ready, true);
  assert.equal(await exists(next, heldId), true);
  const renamed = 'D08 Manuscript Museum';
  await institutions.update({ ...published, documentId: institution, data: { nameEn: renamed } });
  const added = await create('D08-NEW');
  // Simulate an incomplete build with no corresponding source event.
  const original = await get(next, heldId);
  const overwrite = { index: next, id: uid + ':' + heldId, version: 1, version_type: 'external_gte' };
  await client.index({ ...overwrite, body: { ...original, title: { en: 'Corrupt' } } });
  await assert.rejects(activate(), /differs from publication/);
  assert.equal((await client.indices.existsAlias({ name: alias })).body, false);
  await client.index({ ...overwrite, body: original });
  const put = writer.indices.putAlias;
  writer.indices.putAlias = async (...args) => {
    await put.apply(writer.indices, args);
    throw new Error('Lost alias acknowledgment');
  };
  try { await assert.rejects(activate(), /Lost alias/); }
  finally { writer.indices.putAlias = put; }
  assert.equal((await client.indices.existsAlias({ name: alias })).body, true);
  assert.deepEqual(await sync.release(), old);
  assert.equal(await exists(old.alias, removed), true);
  assert.equal((await db('discovery_sync.activations')).length, 0);
  await works.update({ ...published, documentId: added, data: { titleEn: 'After crash' } });
  // Pause immediately before the pointer switch. Reads still see the old
  // release and a competing publication waits for the new one.
  const verified = Promise.withResolvers();
  const finish = Promise.withResolvers();
  const lookup = writer.indices.getAlias;
  writer.indices.getAlias = async (...args) => {
    const result = await lookup.apply(writer.indices, args);
    verified.resolve();
    await finish.promise;
    return result;
  };
  const switching = activate();
  let concurrent;
  try {
    await Promise.race([verified.promise, switching.then(() => assert.fail('Missing alias check'))]);
    assert.deepEqual(await sync.release(), old);
    concurrent = create('D08-BARRIER');
    await waitForBarrier(db);
  } finally {
    finish.resolve();
    writer.indices.getAlias = lookup;
  }
  const result = await switching;
  const late = await concurrent;
  assert.ok(result.replayed >= 4);
  assert.deepEqual(result.sampled, ['ar', 'en']);
  assert.equal((await sync.release()).alias, alias);
  const search = plugin.service('workSearch');
  const exact = await search.search({ query: 'd08-new' });
  assert.equal(exact.epoch, 2);
  assert.equal(exact.branch, 'identifier');
  assert.deepEqual(exact.items.map(hit => hit.documentId), [added]);
  assert.equal((await search.search({ query: 'سري' })).total, 0);
  assert.equal((await search.search({ query: renamed, filters: { institutionIds: [institution] } }))
    .items[0].documentId, changed);
  assert.equal(await exists(alias, removed), false);
  assert.equal((await get(alias, added)).title.en, 'After crash');
  const english = await get(alias, changed);
  assert.deepEqual(english.title, { en: 'Updated' });
  assert.equal(english.description, undefined);
  assert.deepEqual(english.authorities[0].label, { en: renamed });
  const catalog = plugin.service('catalogSearch');
  const request = { query: renamed, filters: { institutionIds: [institution] }, locale: 'ar',
    facets: ['institutionIds'], profile: 'lexical', page: 1, pageSize: 24 };
  const eligible = await catalog.search(request, false);
  assert.deepEqual(eligible.matches.map(m => m.source.documentId), [changed]);
  assert.deepEqual(eligible.matches[0].source.authorities[0].label, { en: renamed });
  assert.deepEqual((await get(alias, doc, native)).title, { en: 'Library' });
  await assert.rejects(activate(), /Stale release/);
  await assert.rejects(sync.step('g3'), /Stale rebuild/);
  await assert.rejects(rollback(), /differs from publication|Unexpected documents/);
  assert.equal((await sync.release()).epoch, 2);
  console.log('D08 watermark, lost backfill and alias responses, validation, replay and locale removals passed');

  await drain();
  assert.equal(await exists(old.alias, removed), false);
  for (const index of [old.alias, alias]) assert.equal(await exists(index, late), true);
  await works.update({ ...published, documentId: added, data: { titleEn: 'Mirrored' } });
  await drain();
  for (const index of [old.alias, alias]) assert.equal((await get(index, added)).title.en, 'Mirrored');
  await client.delete({ index: next, id: uid + ':' + added });
  assert.ok((await sync.reconcile()).queued >= 1);
  await drain();
  assert.equal((await get(alias, added)).title.en, 'Mirrored');
  assert.equal((await sync.reconcile()).drift, 0);
  assert.equal((await rollback()).active, 'g2');
  assert.equal((await sync.release()).alias, old.alias);
  const history = await db('discovery_sync.activations').orderBy('epoch');
  assert.deepEqual(history.map(h => [h.previous, h.active, h.operation, h.actor, h.reason]), [
    ['g2', 'g3', 'activate', 'editor', 'Verify rebuild'],
    ['g3', 'g2', 'rollback', 'editor', 'Verify reversal'],
  ]);
  await db('discovery_sync.generations').where({ tag: 'g3' }).update({ keep_until: db.fn.now() });
  await assert.rejects(operate(sync, ['rollback', 'g3', '3', 'editor', 'Expired']), /Rollback unavailable/);
  await works.delete({ documentId: added });
  await drain();
  assert.equal(await exists(old.alias, added), false);
  assert.equal(await exists(alias, added), true);
  await client.indices.refresh({ index: old.index });
  const afterRollback = await search.search({ query: 'd08-new' });
  assert.equal(afterRollback.epoch, 3);
  assert.equal(afterRollback.total, 0);
  await institutions.unpublish({ documentId: institution });
  assert.equal((await catalog.search(request, false)).matches.length, 0);
  console.log('D10 stale authority suppression and published Work visibility passed');
  console.log('D09 release-bound code, authority and withdrawal searches passed after activation and rollback');
  console.log('D08 retained writes, active reconciliation, fresh rollback, audit and expiry passed');

  await drain();
  const before = await sync.release();
  const base = { parent: before.revisionId, epoch: before.epoch };
  const draft = await sync.revisions.saveLanguages({ ...base, analysis: {
    normalizeArabic: true, foldAccents: true, protected: { ar: ['الكتب'], en: ['Books'] },
  } }, 'editor');
  await sync.revisions.submit(draft, 'editor');
  await sync.begin('g13', draft.revision);
  while (!(await sync.step('g13')).ready) { /* copy all */ }
  await sync.publish({ ...base, ...draft, generation: 'g13', reason: 'Protected terms' }, 'publisher');
  const after = await sync.release();
  assert.notEqual(after.mappingHash, before.mappingHash);
  await works.update({ ...published, documentId: changed, data: { titleEn: 'Books', titleAr: 'الكتب' } });
  await drain();
  for (const index of [before.alias, after.alias])
    assert.deepEqual((await get(index, changed)).title, { en: 'Books', ar: 'الكتب' });
  assert.equal((await sync.reconcile()).drift, 0);
  await sync.rollback({ parent: after.revisionId, epoch: after.epoch, generation: before.generation,
    reason: 'Restore prior analyzer' }, 'publisher');
  assert.equal((await sync.release()).mappingHash, before.mappingHash);
  console.log('D13 worker writes, reconciliation and rollback across different analyzers passed');
  if (app.contentTypes['api::search-term-group.search-term-group']) {
    const source = app.documents('api::search-term-group.search-term-group');
    const terms = [{ text: 'Gilt' }, { text: 'مذهّب' }];
    const { documentId } = await source.create({ ...published, data: { label: 'Gold', terms } });
    await source.update({ documentId, data: { label: 'PRIVATE' } });
    const ctx = { method: 'GET', query: {}, state: { user: { id: 1 } }, set() {} };
    await plugin.controller('discovery').termGroups(ctx);
    assert.deepEqual(ctx.body.groups, [{ id: documentId, label: 'Gold', terms: terms.map(t => t.text) }]);
    console.log('D14 packed platform published term component import passed');
  }
}
