import assert from 'node:assert/strict';
import discovery from 'strapi-plugin-discovery/strapi-server';

// D08 rows lack revision IDs, including past activations and a reserved build.
// Use another stream in the disposable schema without adding document middleware.
async function testMigration(app, mappingHash) {
  const db = app.db.connection;
  const prefix = process.env.DISCOVERY_TEST_INDEX + '-legacy';
  const stream = prefix + '-works-v1-g1';
  await db('discovery_sync.releases').insert({
    stream, prefix, active: 'g2', previous: 'g1', epoch: 2, mapping_hash: mappingHash,
  });
  await db('discovery_sync.generations').insert(['g1', 'g2', 'g3'].map((tag, i) => ({
    stream, tag, base_epoch: i, watermark: 0, prepared: i < 2,
  })));
  await db('discovery_sync.activations').insert({
    stream, previous: 'g1', active: 'g2', epoch: 2, operation: 'activate', actor: 'test', reason: 'D08 fixture',
  });
  async function boot() {
    const service = discovery.services.publicationSync({ strapi: {
      db: app.db, plugin: name => app.plugin(name), documents: { use() {} },
    } });
    await service.enable({ prefix, generation: 'g1' });
    return service.release();
  }
  const first = await boot();
  assert.deepEqual(await boot(), first);
  assert.equal(first.epoch, 2);
  assert.equal(first.generation, 'g2');
  assert.equal(first.previous, 'g1');
  assert.equal(first.revisionId, first.previousRevisionId);
  const history = await db('discovery_sync.activations').where({ stream }).first();
  assert.equal(history.previous_revision_id, first.revisionId);
  assert.equal(history.revision_id, first.revisionId);
  assert.equal((await db('discovery_sync.revisions').where({ stream })).length, 1);
  const builds = await db('discovery_sync.generations').where({ stream }).pluck('revision_id');
  assert.deepEqual(builds, Array(3).fill(first.revisionId));
}

export async function testReleases(app, origin, accounts, search) {
  const plugin = app.plugin('discovery');
  const sync = plugin.service('publicationSync');
  const db = app.db.connection;
  const stream = sync.target();
  async function admin(role, path, body, expected = 200) {
    const response = await fetch(origin + '/discovery/' + path, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: 'Bearer ' + accounts.get(role), 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await response.json();
    assert.equal(response.status, expected, path + ' ' + JSON.stringify(data).slice(0, 150));
    assert.doesNotMatch(JSON.stringify(data), /127\.0\.0\.1|PRIVATE|_index|password/i);
    return data;
  }
  const active = () => admin('view', 'releases');
  const list = (query = '') => admin('view', 'revisions/list' + query);
  const config = async () => (await fetch(origin + '/api/discovery/config')).json();
  const parent = current => ({ epoch: current.epoch, parent: current.revision });
  const save = (current, changes) => admin('edit', 'revisions', {
    ...parent(current), config: { ...current.config, ...changes },
  });
  const submit = id => admin('edit', 'revisions/submit', { revision: id });
  const query = { query: 'D11-BOOK' };
  await app.documents('api::work.work').create({ status: 'published', data: {
    iabCode: query.query, titleEn: 'Manuscript', titleAr: 'مخطوط', descriptionEn: 'a'.repeat(250),
  } });

  // Replace the deliberately stale D10 fixture with a clean, verified generation.
  await sync.begin('g10');
  while (!(await sync.step('g10')).ready) { /* drain checkpoints */ }
  await sync.switchRelease({ operation: 'activate', generation: 'g10', epoch: 1, actor: 'test', reason: 'Clean fixture' });
  const base = await active();
  assert.equal(base.epoch, 2);
  await testMigration(app, base.config.mappingHash);
  assert.deepEqual(await list(), { epoch: base.epoch, reversible: true, items: [], more: false });
  for (const query of ['state=active', 'page=0', 'page=1.5', 'page=1&page=2', 'page=100000', 'limit=1000', 'stream=other'])
    await admin('view', 'revisions/list?' + query, undefined, 400);
  const ranked = await save(base, { rankedProfiles: ['hybrid'] });
  assert.equal((await submit(ranked.id)).impact, 'rebuild');
  await admin('operate', 'releases/stage', { revision: ranked.id, generation: 'g211' });
  const reserved = await db('discovery_sync.generations').where({ stream, tag: 'g211' }).first();
  assert.equal(reserved.model_fingerprint, plugin.service('embedding').fingerprint);
  await admin('publish', 'releases/publish', { ...parent(base), revision: ranked.id, reason: 'Missing vectors' }, 409);
  assert.deepEqual((await config()).profiles, ['lexical']);
  const first = await search(query);
  assert.equal(first.items[0].snippet, 'a'.repeat(200) + '…');
  for (const bad of [{ provider: 'remote' }, { endpoint: 'PRIVATE' }, { schemaVersion: 2 },
    { profile: 'other' }, { codec: 'raw' }, { facets: [] }, { DSL: {} }, { snippetLength: 0 }]) {
    await admin('edit', 'revisions', { ...parent(base), config: { ...base.config, ...bad } }, 400);
  }
  await admin('edit', 'revisions', { ...parent(base), config: { ...base.config, mappingHash: '0'.repeat(64) } }, 409);
  const facets = structuredClone(base.config.facets).reverse();
  facets[0].ar = 'معرض';
  const draft = await save(base, { snippetLength: 55, facets });
  const saved = await list('?state=saved');
  assert.deepEqual(saved.items, [{
    id: draft.id, author: draft.author, created_at: draft.created_at, submitted_at: null,
    base_epoch: base.epoch, areas: ['facets', 'snippetLength'],
  }]);
  assert.deepEqual((await list()).items.map(row => row.id), [ranked.id]);
  const publish = { ...parent(base), revision: draft.id, reason: 'Show shorter excerpts' };
  await admin('publish', 'releases/publish', publish, 409);
  await admin('all', 'revisions/submit', { revision: draft.id }, 409);
  assert.equal((await submit(draft.id)).impact, 'query');
  const submitted = await admin('view', 'revisions?revision=' + draft.id);
  assert.deepEqual(submitted.config, draft.config);
  assert.equal(submitted.digest, draft.digest);
  assert.ok(submitted.submitted_at);
  assert.deepEqual((await list('?state=submitted')).items.map(row => row.id), [draft.id, ranked.id]);
  assert.deepEqual((await list('?state=saved')).items, []);
  assert.deepEqual((await list('?page=2')).items, []);
  await admin('edit', 'revisions/submit', { revision: draft.id }, 409);
  await admin('edit', 'releases/publish', publish, 403);
  await admin('operate', 'releases/publish', publish, 403);
  await admin('publish', 'releases/publish', { ...publish, actor: 'fake' }, 400);
  await admin('publish', 'releases/publish', { ...publish, parent: draft.id }, 409);
  assert.deepEqual((await config()).facets, base.config.facets);

  // Hold one public read after release resolution across a competing commit.
  async function acrossSwitch(action, expected, length) {
    const reader = plugin.service('connection').readClient();
    const original = reader.search;
    const started = Promise.withResolvers();
    const resume = Promise.withResolvers();
    reader.search = async (...args) => {
      started.resolve(args[0].index);
      await resume.promise;
      return original.apply(reader, args);
    };
    const reading = search(query);
    try {
      const alias = await Promise.race([started.promise, reading.then(() => assert.fail('Missing read'))]);
      assert.ok(alias.endsWith('-release-' + expected.generation));
      await action();
    } finally {
      reader.search = original;
      resume.resolve();
    }
    const result = await reading;
    assert.equal(result.meta.release, 'r' + expected.epoch);
    assert.equal(result.items[0].snippet, 'a'.repeat(length) + '…');
  }
  await acrossSwitch(async () => {
    const status = await Promise.all([0, 1].map(async () => (await fetch(origin + '/discovery/releases/publish', {
      method: 'POST', headers: { Authorization: 'Bearer ' + accounts.get('publish'), 'Content-Type': 'application/json' },
      body: JSON.stringify(publish),
    })).status));
    assert.deepEqual(status.sort(), [200, 409]);
  }, base, 200);
  const shorter = await active();
  assert.equal(shorter.generation, base.generation);
  assert.equal(shorter.revision, draft.id);
  assert.deepEqual((await config()).facets, facets);
  assert.equal((await search(query)).items[0].snippet.length, 56);
  await search({ ...query, snapshot: first.meta.snapshot }, 409);
  assert.equal((await db('discovery_sync.generations').where({ stream, tag: 'g10' }).first()).keep_until, null);

  const revert = current => admin('publish', 'releases/rollback', {
    ...parent(current), generation: current.previous, reason: 'Restore verified revision',
  });
  await revert(shorter);
  const restored = await active();
  assert.equal(restored.revision, base.revision);
  assert.deepEqual((await list()).items, [], 'rollback to the same UUID must not revive stale drafts');
  assert.deepEqual((await list('?state=history')).items.map(row => row.id), [draft.id, ranked.id]);
  await admin('publish', 'releases/publish', { ...publish, epoch: restored.epoch }, 409);
  const staged = await save(restored, { codec: 'best_compression', snippetLength: 75 });
  const other = await save(restored, { codec: 'best_compression' });
  assert.equal((await submit(staged.id)).impact, 'rebuild');
  await submit(other.id);
  const change = { ...parent(restored), revision: staged.id, reason: 'Verify compression' };
  await admin('publish', 'releases/publish', change, 409);
  const generation = 'g11';
  await admin('operate', 'releases/stage', { revision: staged.id, generation });
  await admin('publish', 'releases/publish', { ...change, generation }, 409);
  while (!(await admin('operate', 'releases/step', { generation })).ready) { /* drain checkpoints */ }
  await admin('publish', 'releases/publish', { ...change, generation, revision: other.id }, 409);
  await assert.rejects(sync.switchRelease({
    operation: 'activate', generation, epoch: restored.epoch, actor: 'operator', reason: 'Unauthorized',
  }), /Incompatible generation/);
  assert.deepEqual(await active(), restored);
  await acrossSwitch(() => admin('publish', 'releases/publish', { ...change, generation }), restored, 200);
  const compressed = await active();
  assert.equal(compressed.generation, generation);
  assert.equal(compressed.revision, staged.id);
  assert.equal((await config()).release, 'r' + compressed.epoch);
  await assert.rejects(sync.switchRelease({
    operation: 'rollback', generation: restored.generation, epoch: compressed.epoch,
    actor: 'operator', reason: 'Unauthorized',
  }), /publisher is required/);
  assert.equal((await search(query)).items[0].snippet.length, 76);
  await acrossSwitch(() => revert(compressed), compressed, 75);
  const final = await active();
  assert.equal(final.epoch, 6);
  assert.equal(final.generation, base.generation);
  assert.equal(final.revision, base.revision);
  assert.deepEqual((await config()).facets, base.config.facets);
  for (let i = 0; i < 13; i++) await save(final, { snippetLength: 100 + i });
  const page = await list('?state=saved');
  const next = await list('?state=saved&page=2');
  assert.equal(page.items.length, 12);
  assert.equal(page.more, true);
  assert.equal(next.items.length, 1);
  assert.equal(next.more, false);
  assert.equal(new Set([...page.items, ...next.items].map(row => row.id)).size, 13);
  const history = await db('discovery_sync.activations').where({ stream }).where('epoch', '>', 2).orderBy('epoch');
  assert.deepEqual(history.map(h => [h.operation, h.previous_revision_id, h.revision_id]), [
    ['publish', base.revision, draft.id], ['rollback', draft.id, base.revision],
    ['publish', base.revision, staged.id], ['rollback', staged.id, base.revision],
  ]);
  for (const row of history) {
    assert.match(row.actor, /^admin:[0-9]+$/);
    assert.ok(row.activated_at && row.reason);
  }
  console.log('D11 imports, permissions, stale publish, pinned reads, query and staged releases and audited rollbacks passed');
}
