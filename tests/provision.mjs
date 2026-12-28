import assert from 'node:assert/strict';
import discovery from 'strapi-plugin-discovery/strapi-server';
import { openQueue } from '../worker/queue.mts';

// Exercise the same publication service as a restarted host without
// installing a second set of document middleware on the smoke host.
async function initialScan(app, prefix, index, alias) {
  const plugin = app.plugin('discovery');
  const works = app.documents('api::work.work');
  const { documentId } = await works.create({ status: 'published', data: {
    iabCode: 'INITIAL-1', titleEn: 'First manuscript', titleAr: 'مخطوط', reviewNotes: 'PRIVATE',
  } });
  await works.update({ documentId, data: { titleEn: 'PRIVATE draft' } });
  const sync = discovery.services.publicationSync({ strapi: {
    db: app.db, log: app.log, plugin: name => app.plugin(name),
    documents: Object.assign(uid => app.documents(uid), { use() {} }),
  } });
  await sync.enable({ prefix, generation: 'g1' });
  assert.equal(sync.target(), index);
  assert.equal((await sync.release()).alias, alias);
  assert.deepEqual(await plugin.service('provisioning').provision(prefix), { state: 'conflict' });

  const queue = await openQueue({ db: app.db, log: app.log, plugin: () => ({ service: () => sync }) });
  try {
    const scan = await sync.reconcile({ actor: 'admin:1', epoch: 1 });
    assert.ok(scan.queued > 0);
    for (let i = 0; i < scan.queued; i++) {
      assert.equal(await queue.dispatch(), true);
      assert.equal(await queue.consume(), 'indexed');
    }
    const connection = plugin.service('connection');
    await connection.indexingClient().indices.refresh({ index });
    const { body } = await connection.readClient().get({ index: alias, id: 'api::work.work:' + documentId });
    assert.deepEqual(body._source.title, { en: 'First manuscript', ar: 'مخطوط' });
    assert.doesNotMatch(JSON.stringify(body._source), /PRIVATE|reviewNotes/);
    const verified = await sync.reconcile({ actor: 'admin:1', epoch: 1 });
    assert.equal(verified.drift + verified.pending + verified.quarantined, 0);
  } finally {
    await queue.close();
    // The next smoke fixture requires an empty Work table.
    await works.delete({ documentId });
  }
}

export async function testProvision(app) {
  const base = process.env.DISCOVERY_TEST_INDEX;
  const plugin = app.plugin('discovery');
  assert.match(base, /^discovery-[0-9a-f]{16}-smoke$/);
  assert.match(process.env.DISCOVERY_TEST_ENDPOINT, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.equal(plugin.config('endpoint'), process.env.DISCOVERY_TEST_ENDPOINT);
  const service = plugin.service('provisioning');
  const client = plugin.service('connection').indexingClient();
  const template = plugin.service('workMapping').template;
  const prefix = base + '-initial';
  const index = prefix + '-works-v1-g1';
  const alias = prefix + '-release-g1';
  assert.deepEqual(await service.inspect(prefix), { state: 'empty' });
  assert.equal((await client.indices.existsIndexTemplate({ name: template(prefix).name })).body, false);
  assert.deepEqual(await service.provision(prefix), { state: 'ready' });
  const metadata = async () => (await client.indices.get({ index: alias })).body;
  const first = await metadata();
  assert.deepEqual(Object.keys(first), [index]);
  assert.deepEqual(first[index].aliases, { [alias]: {} });
  assert.deepEqual(first[index].mappings._meta, template(prefix).body._meta);
  assert.deepEqual(await service.inspect(prefix), { state: 'ready' });
  assert.deepEqual(await service.provision(prefix), { state: 'ready' });
  assert.equal((await metadata())[index].settings.index.uuid, first[index].settings.index.uuid);

  const resume = base + '-partial';
  await client.indices.putIndexTemplate(template(resume));
  assert.deepEqual(await service.inspect(resume), { state: 'empty' });
  assert.deepEqual(await service.provision(resume), { state: 'ready' });
  const partial = resume + '-works-v1-g1';
  await client.index({ index: partial, id: 'sentinel', body: { documentId: 'sentinel' } });
  assert.deepEqual(await service.provision(resume), { state: 'conflict' });
  assert.equal((await client.get({ index: partial, id: 'sentinel' })).body.found, true);

  const blocked = base + '-occupied';
  const foreign = base + '-other';
  const otherAlias = blocked + '-release-g1';
  await client.indices.create({ index: foreign, body: { aliases: { [otherAlias]: {} } } });
  assert.deepEqual(await service.provision(blocked), { state: 'conflict' });
  assert.equal((await client.indices.existsIndexTemplate({ name: template(blocked).name })).body, false);
  assert.deepEqual(Object.keys((await client.indices.getAlias({ name: otherAlias })).body), [foreign]);

  const incompatible = base + '-drift';
  const modified = template(incompatible);
  modified.body.template.mappings.properties.title.properties.en.analyzer = 'standard';
  await client.indices.putIndexTemplate(modified);
  assert.deepEqual(await service.provision(incompatible), { state: 'conflict' });
  assert.equal((await client.indices.exists({ index: modified.name + '-g1' })).body, false);

  await initialScan(app, prefix, index, alias);
  console.log('Passed create-only setup, retry, conflict guards and first publication reconciliation.');
}
