import assert from 'node:assert/strict';
import test from 'node:test';
import plugin from 'strapi-plugin-discovery/strapi-server';
import configure from '../examples/strapi/config/plugins.js';
import { operate } from '../worker/operations.mts';

test('only the synchronized loopback harness can opt into a local model fixture', () => {
  const values = { DISCOVERY_TEST_ENDPOINT: 'http://127.0.0.1:9200', DISCOVERY_TEST_INDEX: 'discovery-sample',
    DISCOVERY_TEST_EMBEDDING_ENDPOINT: 'https://127.0.0.1:8443', DISCOVERY_EMBEDDING_ORIGIN: 'https://other.test' };
  const read = () => configure({ env: (key, fallback) => values[key] ?? fallback }).discovery.config.embedding;
  assert.equal(read(), undefined);
  values.DISCOVERY_TEST_SYNC = '1';
  assert.deepEqual(read(), { origin: 'https://127.0.0.1:8443', timeoutMs: 10000 });
  for (const invalid of ['http://127.0.0.1:8443', 'https://other.test', 'https://127.0.0.1:8443/extra']) {
    values.DISCOVERY_TEST_EMBEDDING_ENDPOINT = invalid;
    assert.throws(read, /local inference/);
  }
});

test('vector rebuild and resume leave activation to the operator and report incomplete coverage', async () => {
  const calls = [];
  const sync = {
    beginVectors: async name => calls.push(name),
    step: async () => ({ vectors: true, ready: true }),
    vectors: { status: async generation => ({ generation, missing: 1, copying: false }) },
  };
  for (const command of ['vector-rebuild', 'resume', 'vector-status'])
    assert.deepEqual(await operate(sync, [command, 'g18']), { generation: 'g18', missing: 1, copying: false });
  assert.deepEqual(calls, ['g18']);
  for (const args of [['vector-rebuild', 'g2', 'model'], ['vector-status'], ['vector-quarantine', 'g2', 'all'],
    ['vector-retry', 'g2', 'doc', '0'], ['vector-retry', 'g2', 'doc', '2', 'extra']])
    await assert.rejects(operate(sync, args), /Invalid Discovery operator command/);
});

test('vector operations reject foreign generations, malformed versions and custom job data', async () => {
  const sync = plugin.services.publicationSync({ strapi: {
    db: { connection: { client: { dialect: 'postgresql' }, transaction: fn => fn({ raw() {} }) } },
    plugin: () => ({ service: () => ({ read: async () => null }) }),
    documents: { use() {} },
  } });
  await sync.enable({ prefix: 'discovery-sample', generation: 'g1' });
  for (const tag of ['*', 'g0', 'g1,g2', 'g5/_search', 'foreign']) {
    await assert.rejects(sync.beginVectors(tag), { name: 'ZodError' });
    await assert.rejects(sync.vectors.status(tag), { name: 'ZodError' });
  }
  const key = { tag: 'g18', document_id: 'test', version: 1 };
  for (const extra of [{ document_id: '*' }, { version: -1 }, { version: 1.5 }, { vector: [] },
    { tag: 'other' }, { text: 'private' }, { fingerprint: 'override' }])
    await assert.rejects(sync.vectors.retry({ ...key, ...extra }), { name: 'ZodError' });
});
