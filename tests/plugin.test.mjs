import assert from 'node:assert/strict';
import test from 'node:test';
import { runWithCanaries } from './canaries.mjs';
import plugin from 'strapi-plugin-discovery/strapi-server';
import configure from '../examples/strapi/config/plugins.js';
import en from '../packages/plugin/admin/src/translations/en.json' with { type: 'json' };
import ar from '../packages/plugin/admin/src/translations/ar.json' with { type: 'json' };

test('connection configuration rejects insecure origins and embedded secrets', () => {
  const validate = plugin.config.validator;
  validate({});
  validate({ endpoint: 'http://127.0.0.1:9200' });
  for (const endpoint of ['http://example.invalid', 'https://a:b@example.invalid',
    'https://example.invalid/?token=x', 'https://example.invalid/path', 'https://example.invalid/a/..',
    'http://127.0.0.1:0', 'http://127.1:9200', 'https://example.invalid#', 'invalid', 2]) {
    assert.throws(() => validate({ endpoint }), { message: /^Discovery requires/ });
  }
  for (const requestTimeoutMs of [0, 99, 30001, 100.5, '500', NaN])
    assert.throws(() => validate({ requestTimeoutMs }), /valid origin and timeout/);
  assert.throws(() => validate({ rejectUnauthorized: false }), /valid origin and timeout/);
  assert.throws(() => validate({ password: 'secret' }), /valid origin and timeout/);
});

test('TLS trust, hostname, isolated credentials, timeout, sanitized logs and loopback policy', () => {
  runWithCanaries(['tests/tls.mjs']);
});

test('the example keeps disposable and deployed connections separate', () => {
  const settings = values => configure({ env: (key, fallback) => values[key] ?? fallback }).discovery.config;
  const local = 'http://127.0.0.1:9210';
  const remote = 'https://cluster.example.invalid';
  assert.deepEqual(settings({ DISCOVERY_ENDPOINT: remote, DISCOVERY_REQUEST_TIMEOUT_MS: '800' }),
    { endpoint: remote, requestTimeoutMs: 800 });
  assert.throws(() => settings({ DISCOVERY_ENDPOINT: local }), /HTTPS/);
  assert.throws(() => settings({ DISCOVERY_TEST_ENDPOINT: remote }), /loopback/);
  assert.deepEqual(settings({ DISCOVERY_ENDPOINT: remote, DISCOVERY_TEST_ENDPOINT: local }), { endpoint: local });
});

test('repeated probes without a configured endpoint do no work', async () => {
  const strapi = { plugin: () => ({ config: () => undefined }) };
  const service = plugin.services.connection({ strapi });
  assert.deepEqual(await Promise.all([service.status(), service.status()]),
    ['unconfigured', 'unconfigured']);
});

test('both admin catalogs contain the same nonempty messages', () => {
  assert.deepEqual(Object.keys(ar).sort(), Object.keys(en).sort());
  for (const key of Object.keys(en)) assert.ok(en[key].trim() && ar[key].trim());
});
