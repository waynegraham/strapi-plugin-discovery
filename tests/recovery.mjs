import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { operate } from '../worker/operations.mts';
import { openQueue } from '../worker/queue.mts';
import { createWorkIndex } from './work-index.mjs';

const prefix = process.env.DISCOVERY_TEST_INDEX;
assert.match(prefix, /^discovery-[0-9a-f]{16}-smoke$/);
assert.match(process.env.DISCOVERY_TEST_ENDPOINT, /^http:\/\/127\.0\.0\.1:\d+$/);
assert.ok(['recovery', 'restore'].includes(process.argv[2]));
const app = createRequire(resolve('package.json'))('@strapi/strapi').createStrapi({ serveAdminPanel: false });
const uid = 'api::work.work';
const status = 'published';
const operator = 'restore-operator';

async function exercise(restore) {
  const plugin = app.plugin('discovery');
  const sync = plugin.service('publicationSync');
  const client = plugin.service('connection').indexingClient();
  const db = app.db.connection;
  const works = app.documents(uid);
  const institutions = app.documents('api::institution.institution');
  const create = (iabCode, institution) => works.create({ status, data: {
    iabCode, titleEn: 'Manuscript ' + iabCode, titleAr: 'مخطوطة', descriptionAr: 'تذهيب',
    reviewNotes: 'PRIVATE', institution,
  } });
  const update = (documentId, data) => works.update({ status, documentId, data });
  const release = () => sync.release();
  const rows = () => works.findMany({ status, sort: 'documentId:asc' });
  const stream = prefix + '-works-v1-g1';
  assert.equal(sync.target(), stream);
  const decision = (command, tag, epoch) => operate(sync, [command, tag, String(epoch), operator, 'D25 drill']);
  const health = async index => {
    await client.indices.refresh({ index });
    const scan = await sync.reconcile();
    assert.deepEqual(scan, { scanned: restore ? 5 : 4, drift: 0, queued: 0, quarantined: 0,
      pending: 0, edges: 0, persistent: false });
    const report = await sync.health();
    assert.equal(report.published, 4);
    assert.deepEqual(report.indexed, { total: 4, ar: restore ? 3 : 4, en: 4, vectorAr: 0, vectorEn: 0 });
    return scan;
  };
  const queue = await openQueue(app);
  async function drain() {
    while (await queue.dispatch()) { /* enqueue all committed changes */ }
    const results = [];
    for (let i = 0; i < 25; i++) {
      const result = await queue.consume();
      if (result === 'idle') return results;
      assert.ok(['indexed', 'removed', 'obsolete'].includes(result), result);
      results.push(result);
    }
    assert.fail('Unexpected queue depth');
  }
  try {
    if (!restore) {
      await createWorkIndex(app, client, prefix);
      const { documentId } = await institutions.create({ status, data: { nameEn: 'Earlier', nameAr: 'السابق' } });
      for (let i = 1; i <= 4; i++) await create('REC-' + i, documentId);
      await works.create({ data: { iabCode: 'DRAFT', titleEn: 'PRIVATE' } });
      assert.equal((await drain()).length, 4);
      await operate(sync, ['rebuild', 'g2']);
      await assert.rejects(decision('recover', 'g2', 1), /requires absent/);
      await decision('activate', 'g2', 1);
      await health((await release()).index);
      const last = (await rows()).at(-1);
      const lab = plugin.service('laboratory');
      const query = { corpusVersion: 'd25', querySetVersion: 'd25',
        selection: { mode: 'lexical', locale: 'en', filters: {} },
        example: { id: 'one', task: 'description', language: 'en', family: 'fixture', query: last.iabCode,
          split: 'dev', judgments: [] } };
      const { comparisonId } = await lab.compare(query, 'admin:1');
      await lab.compare({ ...query, save: { comparisonId, grades: [{ documentId: last.documentId, grade: 3 }] } }, 'admin:1');
      await update(last.documentId, { titleEn: 'Pending at backup' });
      assert.equal(await queue.dispatch(), true);
      assert.equal((await sync.health()).publication.pending, 1);
      console.log('D25 refused recovery over a live generation, seeded g1/g2, a grade and one queued job');
      return;
    }

    const before = await release();
    assert.equal(before.epoch, 2);
    assert.equal(before.generation, 'g2');
    assert.equal(before.previous, 'g1');
    assert.equal((await sync.health()).indexed, null);
    assert.equal((await client.indices.exists({ index: stream })).body, false);
    assert.equal((await client.indices.exists({ index: before.index })).body, false);
    assert.equal((await db('discovery_sync.events').where({ generation: stream })).length, 5);
    const [edit, remove, linked, pending] = await rows();
    assert.equal(pending.titleEn, 'Pending at backup');
    assert.equal((await db('discovery_lab.judgments').where({ document_id: pending.documentId }).first()).grade, 3);
    // The authority edit supersedes the backed-up job. Its restored
    // delivery must be obsolete, without overwriting the newer version.
    const { documentId: museum } = await institutions.findFirst({ status });
    await sync.begin('g3');
    assert.equal((await sync.step('g3', 3)).ready, false);
    await assert.rejects(decision('recover', 'g3', 2), /not ready/);
    await update(edit.documentId, { titleAr: null, titleEn: 'Surviving sibling' });
    await works.unpublish({ documentId: remove.documentId });
    await institutions.update({ status, documentId: museum, data: { nameEn: 'Restored museum', nameAr: 'متحف' } });
    const added = await create('REC-5', museum);
    assert.equal((await sync.step('g3')).ready, true);
    await assert.rejects(decision('recover', 'g3', 1), /Stale release/);
    // Even if the active index is lost, a surviving retained alias or a
    // failed metadata check must leave the database pointer unchanged.
    const exists = client.indices.exists;
    try {
      client.indices.exists = args => args.index === prefix + '-release-g1'
        ? { statusCode: 200, body: true } : exists.call(client.indices, args);
      await assert.rejects(decision('recover', 'g3', 2), /requires absent/);
      client.indices.exists = async () => { throw new Error('metadata unavailable'); };
      await assert.rejects(decision('recover', 'g3', 2), /metadata unavailable/);
      assert.deepEqual(await release(), before);
    } finally { client.indices.exists = exists; }
    const recovered = await decision('recover', 'g3', 2);
    assert.equal(recovered.documents, 4);
    assert.equal(recovered.replayed, 5);
    assert.deepEqual(recovered.sampled, ['ar', 'en']);
    const current = await release();
    assert.equal(current.epoch, 3);
    assert.equal(current.generation, 'g3');
    assert.equal(current.previous, null);
    assert.equal(current.revisionId, before.revisionId);
    await assert.rejects(decision('rollback', 'g2', 3), /Rollback unavailable/);
    const jobs = await drain();
    assert.ok(jobs.includes('obsolete') && jobs.includes('removed'));
    await health(current.index);
    console.log('D25 recovered g3, replayed', recovered.replayed, 'keys and consumed', jobs.length, 'jobs');

    const publicSearch = async (query = '') => {
      const response = await fetch('http://127.0.0.1:' + app.server.httpServer.address().port + '/api/discovery/search', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query, locale: 'ar', facets: ['institutionIds'] }),
      });
      const body = await response.json();
      assert.equal(response.status, 200);
      assert.doesNotMatch(JSON.stringify(body), /PRIVATE|Earlier|السابق|_source|discovery-/);
      return body;
    };
    const result = await publicSearch();
    assert.equal(result.meta.total, 4);
    assert.equal(result.facets.institutionIds[0].label, 'متحف');
    assert.equal(result.items.some(item => item.documentId === remove.documentId), false);
    assert.ok(result.items.some(item => item.documentId === linked.documentId && item.locale === 'ar'));
    assert.ok(result.items.some(item => item.documentId === added.documentId));
    const sibling = (await publicSearch(edit.iabCode)).items[0];
    assert.equal(sibling.title, 'Surviving sibling');
    assert.equal(sibling.locale, 'en');
    assert.doesNotMatch(JSON.stringify(sibling), /تذهيب|مخطوطة/);

    // Build a real predecessor before returning readers. Change both the
    // generation and the revision, then prove rollback refuses stale data.
    const { id: revision } = await sync.revisions.save({ parent: current.revisionId, epoch: 3,
      config: { ...current.config, snippetLength: 80, codec: 'best_compression' } }, 'editor');
    await sync.revisions.submit({ revision }, 'editor');
    await sync.begin('g4', revision);
    assert.equal((await sync.step('g4')).ready, true);
    await sync.publish({ parent: current.revisionId, epoch: 3, revision, generation: 'g4',
      reason: 'D25 candidate' }, 'publisher');
    const trial = await release();
    assert.equal(trial.config.snippetLength, 80);
    await update(edit.documentId, { titleEn: 'Mirrored publication' });
    const revert = () => sync.rollback({ parent: revision, epoch: 4, generation: 'g3',
      reason: 'D25 restore the reviewed settings' }, 'publisher');
    await assert.rejects(revert(), /differs from publication/);
    assert.equal((await release()).epoch, 4);
    assert.deepEqual(await drain(), ['indexed']);
    for (const index of [current.alias, trial.alias]) {
      const doc = (await client.get({ index, id: uid + ':' + edit.documentId })).body._source;
      assert.deepEqual(doc.title, { en: 'Mirrored publication' });
    }
    await revert();
    const final = await release();
    assert.equal(final.epoch, 5);
    assert.equal(final.generation, 'g3');
    assert.equal(final.revisionId, before.revisionId);
    assert.deepEqual(final.config, before.config);
    assert.equal((await publicSearch(edit.iabCode)).items[0].title, 'Mirrored publication');
    const scan = await health(final.index);
    const log = await db('discovery_sync.activations').where({ stream }).orderBy('epoch');
    assert.deepEqual(log.map(r => r.operation), ['activate', 'recover', 'publish', 'rollback']);
    assert.equal(log[1].actor, operator);
    assert.equal(log[1].previous, 'g2');
    console.log('D25 refused stale reversal, verified both mirrors and restored g3 at r5', scan);
  } finally { await queue.close(); }
}

try {
  await app.load();
  await app.listen();
  await exercise(process.argv[2] === 'restore');
} finally { await app.destroy(); }
