import assert from 'node:assert/strict';
import test from 'node:test';
import plugin from 'strapi-plugin-discovery/strapi-server';
import configure from '../examples/strapi/config/plugins.js';

const target = { prefix: 'discovery-example', generation: 'g1' };

test('sync configuration selects a fixed generation and rejects foreign names and raw index options', () => {
  const validate = sync => plugin.config.validator({ sync });
  validate(target);
  validate({ ...target, nativeUid: 'api::localized-item.localized-item' });
  for (const invalid of [
    { prefix: 'almadar-search' }, { prefix: '*' }, { generation: 'g0' }, { generation: 'g1,*' },
    { nativeUid: 'api::work.work' }, { nativeUid: 'admin::user' }, { index: 'other' }, { password: 'PRIVATE' },
  ]) assert.throws(() => validate({ ...target, ...invalid }), /Discovery requires/);
});

test('sync stays off for private viewers, examples without opt-in and ordinary server boots', async () => {
  const config = values => configure({ env: (key, fallback) => values[key] ?? fallback }).discovery.config;
  const env = { DISCOVERY_TEST_SYNC: '1', DISCOVERY_TEST_INDEX: target.prefix };
  assert.equal(config(env).sync, undefined);
  assert.deepEqual(config({ ...env, DISCOVERY_TEST_ENDPOINT: 'http://127.0.0.1:9200' }).sync, target);
  await plugin.bootstrap({ strapi: { plugin: () => ({ config: () => undefined }) } });
  const service = plugin.services.publicationSync({ strapi: {} });
  assert.throws(() => service.target(), /disabled/);
  await assert.rejects(service.apply({}), /Invalid Discovery job/);
});

test('only allowlisted IDs and versions enter the worker, with no document payload or arbitrary destination', async () => {
  const strapi = {
    db: { connection: {
      client: { dialect: 'postgresql' },
      transaction: fn => fn({ raw: async () => {} }),
    } },
    plugin: () => ({ service: () => ({ read: async () => null }) }),
    documents: { use: () => {} },
  };
  const service = plugin.services.publicationSync({ strapi });
  await service.enable(target);
  await assert.rejects(service.enable({ ...target, generation: 'g2' }), /already configured/);
  const job = { generation: 'discovery-example-works-v1-g1', uid: 'api::work.work', documentId: 'w1', version: 1 };
  assert.deepEqual(service.parse(job), job);
  for (const invalid of [{ generation: '*' }, { uid: 'api::other.other' }, { documentId: '*' },
    { version: 0 }, { version: 1.5 }, { _source: { title: 'PRIVATE' } }])
    assert.throws(() => service.parse({ ...job, ...invalid }), { message: 'Invalid Discovery job' });
});
