import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';

const work = 'api::work.work';
const institution = 'api::institution.institution';
const localized = 'api::localized-item.localized-item';
const watched = new Set([work, institution, localized]);
const outbox = 'd02_invalidations';
const published = { status: 'published' };

function fixture(code, authority) {
  return {
    iabCode: code, titleEn: 'Book', titleAr: 'كتاب', descriptionAr: 'وصف',
    identifiers: [{ type: 'IAB', value: code, preferred: true }],
    institution: authority, reviewNotes: 'PRIVATE',
  };
}

// A small visibility oracle for the experiment, independent of the outbox.
// D04 owns the production projection.
async function snapshot(app) {
  const rows = await app.documents(work).findMany({
    ...published, fields: ['titleEn', 'titleAr', 'descriptionAr'],
    populate: { institution: { fields: ['nameEn', 'nameAr'] } },
  });
  return new Map(rows.map(w => {
    const value = { en: w.titleEn, id: w.institution?.documentId, name: w.institution?.nameEn };
    if (w.titleAr?.trim()) value.ar = [w.titleAr, w.descriptionAr, w.institution?.nameAr];
    return [w.documentId, value];
  }));
}

function drift(previous, current) {
  const hash = value => value && createHash('sha256').update(JSON.stringify(value)).digest('hex');
  return [...new Set([...previous.keys(), ...current.keys()])]
    .filter(id => hash(previous.get(id)) !== hash(current.get(id))).sort();
}

// Observe committed rows through an independent Knex connection. A probe row
// and its document must become visible together, including inside bulk writes.
async function probe(app) {
  const { db } = app;
  const calls = [];
  const events = [];
  const commits = [];
  const rollbacks = [];
  await db.connection.schema.createTable(outbox, table => {
    table.increments();
    table.string('uid').notNullable();
    table.string('document_id').notNullable();
    table.string('action').notNullable();
    table.jsonb('dependencies').notNullable();
  });
  const edges = z.strictObject({ before: z.array(z.string()), after: z.array(z.string()) });
  const rows = async () => (await db.connection(outbox).orderBy('id')).map(row => ({
    ...row, dependencies: edges.parse(typeof row.dependencies === 'string'
      ? JSON.parse(row.dependencies) : row.dependencies),
  }));
  const unsubscribe = app.eventHub.subscribe((event, payload) => {
    if (event.startsWith('entry.') && watched.has(payload?.uid))
      events.push([event, payload.uid, payload.entry?.documentId, payload.entry?.locale]);
  });
  const state = { calls, events, commits, rollbacks, rows, fail: false };
  const remove = app.documents.use(async ({ uid, params, action }, next) => {
    if (!watched.has(uid) || !['create', 'update', 'publish', 'unpublish', 'delete'].includes(action))
      return next();
    const nested = db.inTransaction();
    calls.push({ action, uid, nested });
    if (['create', 'update'].includes(action) && params.status !== 'published') return next();
    const record = async () => db.transaction(async ({ trx, onCommit, onRollback }) => {
      async function dependencies(id) {
        if (!id || uid !== work) return [];
        const doc = await app.documents(work).findOne({
          ...published, documentId: id, populate: { institution: { fields: ['documentId'] } },
        });
        return doc?.institution ? [doc.institution.documentId] : [];
      }
      const before = await dependencies(params.documentId);
      const result = await next();
      assert.ok(db.inTransaction());
      const id = params.documentId || result.documentId;
      const after = await dependencies(id);
      await trx(outbox).insert({
        uid, action, document_id: id, dependencies: JSON.stringify({ before, after }),
      });
      onCommit(() => commits.push(id));
      onRollback(() => rollbacks.push(id));
      if (state.fail) throw new Error('D02 forced failure');
      return result;
    });
    // If a caller catches an error and commits, roll back our entire unit,
    // including post-next writes outside Strapi's repository savepoint.
    return nested ? db.savepoint(record) : record();
  });
  state.dispose = () => { remove(); unsubscribe(); };
  return state;
}

async function waitForEvents(trace, offset, id, names) {
  const observed = () => trace.events.slice(offset).filter(e => e[2] === id).map(e => e[0]).sort();
  const deadline = Date.now() + 5000;
  while (observed().length < names.length && Date.now() < deadline) await delay(20);
  assert.deepEqual(observed(), names.sort());
}

export async function testEvents(app) {
  const works = app.documents(work);
  const institutions = app.documents(institution);
  const manager = app.plugin('content-manager').service('document-manager');
  const create = async (code, id, status = 'published') => {
    const data = fixture(code, id);
    if (!app.contentType(work).attributes.identifiers) delete data.identifiers;
    return (await works.create({ data, status })).documentId;
  };
  const a = (await institutions.create({ data: { nameEn: 'Museum', nameAr: 'متحف' }, ...published })).documentId;
  const b = (await institutions.create({ data: { nameEn: 'Library', nameAr: 'مكتبة' }, ...published })).documentId;
  const trace = await probe(app);
  try {
    const id = await create('D02-1', a, 'draft');
    await waitForEvents(trace, 0, id, ['entry.create']);
    assert.equal((await trace.rows()).length, 0);
    assert.equal((await snapshot(app)).size, 0);
    await works.publish({ documentId: id });
    await waitForEvents(trace, 0, id, ['entry.create', 'entry.publish']);
    const first = await snapshot(app);
    assert.deepEqual(first.get(id).ar, ['كتاب', 'وصف', 'متحف']);
    assert.deepEqual((await trace.rows())[0].dependencies, { before: [], after: [a] });
    await works.update({ documentId: id, data: { titleAr: null, institution: b } });
    assert.deepEqual(await snapshot(app), first);
    assert.equal((await trace.rows()).length, 1);
    await works.publish({ documentId: id });
    await waitForEvents(trace, 0, id, ['entry.create', 'entry.publish', 'entry.update', 'entry.publish']);
    const english = await snapshot(app);
    assert.deepEqual(english.get(id), { en: 'Book', id: b, name: 'Library' });
    assert.deepEqual((await trace.rows()).at(-1).dependencies, { before: [a], after: [b] });
    assert.deepEqual(trace.calls.map(c => c.action), ['create', 'publish', 'update', 'publish']);
    console.log('Draft isolation, paired Arabic withdrawal, English survival and old/new relations passed');

    const offset = trace.events.length;
    const other = await create('D02-2', b);
    await waitForEvents(trace, offset, other, ['entry.create', 'entry.publish']);
    const nextOffset = trace.events.length;
    await works.update({ documentId: other, data: { titleEn: 'Second' }, ...published });
    await waitForEvents(trace, nextOffset, other, ['entry.update', 'entry.publish']);
    assert.deepEqual(trace.calls.slice(-2).map(c => c.action), ['create', 'update']);
    assert.deepEqual((await trace.rows()).slice(-2).map(r => r.action), ['create', 'update']);
    const before = await snapshot(app);
    await institutions.update({ documentId: b, data: { nameEn: 'Renamed' } });
    assert.deepEqual(await snapshot(app), before);
    await institutions.publish({ documentId: b });
    assert.equal((await trace.rows()).at(-1).uid, institution);
    assert.deepEqual(drift(before, await snapshot(app)), [id, other].sort());
    console.log('Inline publication and authority rename affecting two Works passed');

    const bulkOffset = trace.events.length;
    const beforeBatch = trace.commits.length;
    const beforeNotify = app.pilotNotifications?.length;
    const countBefore = (await trace.rows()).length;
    const bulk = () => manager.unpublishMany([id, other], work);
    await assert.rejects(app.db.transaction(async ({ trx }) => {
      assert.equal((await bulk()).count, 2);
      assert.equal((await trx(outbox)).length, countBefore + 2);
      assert.equal((await trace.rows()).length, countBefore);
      throw new Error('D02 rollback batch');
    }), /D02 rollback batch/);
    assert.deepEqual(trace.rollbacks.slice(-2).sort(), [id, other].sort());
    assert.equal((await snapshot(app)).size, 2);
    assert.equal((await trace.rows()).length, countBefore);
    assert.equal(trace.commits.length, beforeBatch);
    assert.equal(app.pilotNotifications?.length, beforeNotify);
    assert.equal(trace.events.slice(bulkOffset).filter(e => e[0] === 'entry.unpublish').length, 0);
    assert.equal((await bulk()).count, 2);
    for (const key of [id, other]) await waitForEvents(trace, bulkOffset, key, ['entry.unpublish']);
    assert.deepEqual(trace.calls.slice(-2).map(c => [c.action, c.nested]), [['unpublish', true], ['unpublish', true]]);
    assert.deepEqual(trace.commits.slice(beforeBatch).sort(), [id, other].sort());
    if (app.pilotNotifications)
      assert.deepEqual(app.pilotNotifications.slice(beforeNotify).map(r => r.documentId).sort(), [id, other].sort());
    assert.equal((await snapshot(app)).size, 0);
    assert.deepEqual((await trace.rows()).slice(-2).map(r => r.document_id).sort(), [id, other].sort());
    console.log('Content Manager bulk unpublish, outer rollback, commit visibility and event delivery passed');

    const failed = async () => {
      trace.fail = true;
      try { await assert.rejects(works.publish({ documentId: id }), /D02 forced failure/); }
      finally { trace.fail = false; }
    };
    const committed = trace.commits.length;
    const publishOffset = trace.events.length;
    const notifications = app.pilotNotifications?.length;
    await failed();
    await app.db.transaction(failed);
    assert.equal((await snapshot(app)).size, 0);
    assert.equal((await trace.rows()).length, countBefore + 2);
    assert.equal(trace.commits.length, committed);
    assert.equal(app.pilotNotifications?.length, notifications);
    assert.deepEqual(trace.rollbacks.slice(-2), [id, id]);
    await works.publish({ documentId: id });
    await waitForEvents(trace, publishOffset, id, ['entry.publish']);
    if (app.pilotNotifications) assert.equal(app.pilotNotifications.at(-1).documentId, id);
    const withdrawal = trace.events.length;
    await works.unpublish({ documentId: id });
    await waitForEvents(trace, withdrawal, id, ['entry.unpublish']);
    assert.equal((await snapshot(app)).size, 0);
    assert.ok(await works.findOne({ documentId: id }));
    await works.publish({ documentId: id });
    await waitForEvents(trace, withdrawal, id, ['entry.unpublish', 'entry.publish']);
    const deletion = trace.events.length;
    await works.delete({ documentId: id });
    await waitForEvents(trace, deletion, id, ['entry.delete', 'entry.delete']);
    assert.equal(await works.findOne({ documentId: id }), null);
    assert.deepEqual((await trace.rows()).at(-1).dependencies, { before: [b], after: [] });
    console.log('Forced failure, caught failure in outer transaction, full unpublish and delete passed');

    const locales = app.plugin('i18n').service('locales');
    if (!await locales.findByCode('ar')) await locales.create({ code: 'ar', name: 'Arabic (ar)' });
    const items = app.documents(localized);
    const nativeOffset = trace.events.length;
    const { documentId } = await items.create({ locale: 'en', data: { title: 'Book' }, ...published });
    await items.update({ documentId, locale: 'ar', data: { title: 'كتاب' } });
    await items.publish({ documentId, locale: 'ar' });
    await waitForEvents(trace, nativeOffset, documentId,
      ['entry.create', 'entry.publish', 'entry.create', 'entry.publish']);
    const languages = async () => (await items.findMany({ ...published, locale: '*' })).map(r => r.locale).sort();
    assert.deepEqual(await languages(), ['ar', 'en']);
    const localeOffset = trace.events.length;
    await items.unpublish({ documentId, locale: 'ar' });
    await waitForEvents(trace, localeOffset, documentId, ['entry.unpublish']);
    assert.equal(trace.events.find(e => e[0] === 'entry.unpublish' && e[2] === documentId)[3], 'ar');
    assert.deepEqual(await languages(), ['en']);
    assert.equal((await trace.rows()).at(-1).document_id, documentId);
    console.log('Native Arabic publication and withdrawal preserved English');
  } finally {
    trace.dispose();
  }

  // Deliberately miss three changes. Throwing after an unwrapped next() is too
  // late for a standalone write. Confirm that a separate scan catches the gap.
  const stale = await create('D02-3', a);
  const gone = await create('D02-4', a);
  const previous = await snapshot(app);
  const beforeGap = (await trace.rows()).length;
  const remove = app.documents.use(async (ctx, next) => {
    const result = await next();
    if (ctx.uid === work && ctx.action === 'update') {
      assert.equal(app.db.inTransaction(), false);
      throw new Error('D02 post-write gap');
    }
    return result;
  });
  try {
    await assert.rejects(works.update({ documentId: stale, ...published, data: { titleAr: null } }), /post-write gap/);
  } finally { remove(); }
  await works.unpublish({ documentId: gone });
  const added = await create('D02-5', a);
  const current = await snapshot(app);
  assert.ok(current.has(stale) && !current.get(stale).ar);
  assert.ok(!current.has(gone) && current.has(added));
  assert.equal((await trace.rows()).length, beforeGap);
  const pending = drift(previous, current);
  assert.deepEqual(pending, [stale, gone, added].sort());
  for (const id of pending) {
    if (current.has(id)) previous.set(id, current.get(id));
    else previous.delete(id);
  }
  assert.deepEqual(drift(previous, current), []);
  console.log('Unwrapped post-write failure persisted. Independent ID/hash scan reconciled stale, removed and new Works');
}
