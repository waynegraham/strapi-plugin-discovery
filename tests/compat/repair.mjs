import assert from 'node:assert/strict';

const uid = 'api::work.work';
const institutionUid = 'api::institution.institution';
const published = { status: 'published' };

export async function testRepair(app, worker, client, index, alias) {
  const sync = app.plugin('discovery').service('publicationSync');
  const works = app.documents(uid);
  const institutions = app.documents(institutionUid);
  const db = app.db.connection;
  const key = document_id => ({ generation: index, uid, document_id });
  const state = id => db('discovery_sync.state').where(key(id)).first();
  const read = async id => (await client.get({ index: alias, id: uid + ':' + id })).body._source;
  const drain = async expected => {
    let count = 0;
    while (await worker.dispatch()) {
      assert.ok(++count <= expected);
      assert.ok(['indexed', 'removed'].includes(await worker.consume()));
    }
    assert.equal(count, expected);
  };
  const create = async (code, relations) => {
    const data = { iabCode: code, titleEn: code, titleAr: 'مخطوط', ...relations };
    if (app.contentType(uid).attributes.identifiers)
      data.identifiers = [{ type: 'IAB', value: code, preferred: true }];
    return (await works.create({ data, ...published })).documentId;
  };
  // D02 published rows before sync was enabled. The first scan discovers them.
  const initial = await sync.nightly();
  assert.ok(initial.queued > 0);
  await drain(initial.queued);
  assert.equal(await sync.nightly(), null);
  assert.equal((await sync.reconcile()).drift, 0);

  const institution = (await institutions.create({ ...published, data: {
    nameEn: 'D07 Gallery', nameAr: 'المعرض السابع',
  } })).documentId;
  const a = await create('D07-A', { institution });
  const b = await create('D07-B', { institution });
  const c = await create('D07-C', {});
  await drain(3);
  await db('discovery_sync.edges').where(key(b)).delete();
  assert.equal((await sync.reconcile()).edges, 1);
  assert.equal((await db('discovery_sync.edges').where(key(b))).length, 1);
  await drain(0);
  const versions = () => Promise.all([a, b, c].map(async id => (await state(id)).desired));
  const edit = (nameEn, status) => institutions.update({ documentId: institution, data: { nameEn }, status });
  await edit('Draft name', 'draft');
  await drain(0);
  await assert.rejects(app.db.transaction(async () => {
    await edit('Rollback', 'published');
    throw new Error('D07 rollback');
  }), /D07 rollback/);
  assert.deepEqual(await versions(), [1, 1, 1]);
  await edit('Renamed collection', 'published');
  assert.deepEqual(await versions(), [2, 2, 1]);
  await drain(2);
  for (const id of [a, b]) assert.equal((await read(id)).authorities[0].label.en, 'Renamed collection');
  await edit('Renamed collection', 'published');
  await drain(0);
  await works.update({ documentId: a, data: { institution: null }, ...published });
  await drain(1);
  assert.equal((await read(a)).authorities, undefined);
  assert.equal((await db('discovery_sync.edges').where(key(a))).length, 0);
  await edit('Second collection', 'published');
  await drain(1);
  assert.deepEqual(await versions(), [3, 3, 1]);
  assert.equal((await read(b)).authorities[0].label.en, 'Second collection');
  await institutions.unpublish({ documentId: institution });
  await drain(1);
  assert.equal((await read(b)).institutionIds, undefined);
  await institutions.publish({ documentId: institution });
  await drain(1);
  assert.deepEqual((await read(b)).institutionIds, [institution]);
  assert.deepEqual(await versions(), [3, 5, 1]);
  console.log('D07 rename, draft isolation, rollback, unlink, authority withdrawal and republish passed');

  if (app.contentType(uid).attributes.gallery) {
    const gallery = app.documents('api::gallery.gallery');
    const editions = app.documents('api::biennale-edition.biennale-edition');
    const edition = (await editions.create({ data: { titleEn: 'D07 edition' }, ...published })).documentId;
    const parent = (await gallery.create({ data: { nameEn: 'D07 hall' }, ...published })).documentId;
    const child = (await gallery.create({ data: {
      nameEn: 'D07 section', parent, biennale_edition: edition,
    }, ...published })).documentId;
    const section = await create('D07-SECTION', { gallery: child });
    await drain(1);
    await gallery.update({ documentId: parent, data: { nameEn: 'New parent name' }, ...published });
    await drain(1);
    assert.equal((await read(section)).authorities.find(a => a.documentId === parent).label.en, 'New parent name');
    await editions.update({ documentId: edition, data: { titleEn: 'New edition' }, ...published });
    await drain(1);
    assert.equal((await read(section)).authorities.find(a => a.kind === 'edition').label.en, 'New edition');
    await gallery.update({ documentId: child, data: { parent: null }, ...published });
    await drain(1);
    assert.deepEqual((await read(section)).galleryIds, [child]);
    await gallery.update({ documentId: parent, data: { nameEn: 'Former hall' }, ...published });
    await drain(0);
    // Force a second scroll page. Other collection IDs must remain untouched.
    const foreign = Array.from({ length: 201 }, (_, n) => 'unmanaged' + n);
    const { body } = await client.bulk({ index, refresh: true, body: foreign.flatMap(documentId => [
      { index: { _id: 'api::other.other:' + documentId } },
      { documentId, title: { en: 'Other' }, availableLocales: ['en'], identifier: documentId },
    ]) });
    assert.equal(body.errors, false);
    console.log('D07 platform edition and gallery parent propagation passed');
  }

  // Bypass Document Service to simulate a missed change and removal. Also
  // lose a live engine document while its applied state is still clean.
  await app.db.query(uid).update({
    where: { documentId: a, publishedAt: { $notNull: true } }, data: { titleAr: null },
  });
  await app.db.query(uid).deleteMany({ where: { documentId: b } });
  await client.delete({ index, id: uid + ':' + c });
  const orphan = uid + ':orphan';
  await client.index({ index, id: orphan, refresh: true, body: { ...(await read(a)), documentId: 'orphan' } });
  await drain(0);
  const undo = app.documents.use(async (ctx, next) => {
    if (ctx.uid === uid && ctx.action === 'findMany') return [];
    return next();
  });
  try { await assert.rejects(sync.reconcile(), /Incomplete publication scan/); }
  finally { undo(); }
  await drain(0);
  // Fail in the second collection after the first has already staged repairs.
  const failLate = app.documents.use(async (ctx, next) => {
    if (ctx.uid !== uid && ctx.action === 'count') throw new Error('Late scan failure');
    return next();
  });
  try { await assert.rejects(sync.reconcile(), /Late scan failure/); }
  finally { failLate(); }
  await drain(0);
  const repair = await sync.reconcile();
  assert.equal(repair.queued, 4);
  assert.equal((await sync.reconcile()).queued, 0);
  await drain(4);
  assert.deepEqual((await read(a)).availableLocales, ['en']);
  assert.equal((await client.exists({ index: alias, id: uid + ':' + b })).body, false);
  assert.equal((await read(c)).identifier, 'D07-C');
  assert.equal((await client.exists({ index: alias, id: orphan })).body, false);
  await client.index({ index, id: uid + ':' + c, version_type: 'external', version: 50,
    body: { ...(await read(c)), title: { en: 'Incorrect' } } });
  assert.equal((await sync.reconcile()).queued, 1);
  await drain(1);
  assert.equal((await state(c)).applied, 51);
  assert.equal((await read(c)).title.en, 'D07-C');
  assert.equal((await sync.reconcile()).drift, 0);
  if (app.contentType(uid).attributes.gallery) {
    assert.equal((await client.exists({ index: alias, id: 'api::other.other:unmanaged0' })).body, true);
    // Remove only the synthetic extra collection before D08 checks the entire release.
    const result = await client.bulk({ index, refresh: true, body: Array.from({ length: 201 },
      (_, n) => ({ delete: { _id: 'api::other.other:unmanaged' + n } })) });
    assert.equal(result.body.errors, false);
  }
  console.log('D07 incomplete scan, missed change and deletion, missing engine document and zero drift passed');
}
