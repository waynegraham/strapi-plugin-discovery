import assert from 'node:assert/strict';
import test from 'node:test';
import plugin from 'strapi-plugin-discovery/strapi-server';
import en from '../packages/plugin/admin/src/translations/en.json' with { type: 'json' };
import ar from '../packages/plugin/admin/src/translations/ar.json' with { type: 'json' };

test('connection configuration rejects insecure origins and embedded secrets', () => {
  const validate = plugin.config.validator;
  validate({});
  validate({ endpoint: 'https://example.invalid' });
  validate({ endpoint: 'http://127.0.0.1:9200' });
  for (const endpoint of ['http://example.invalid', 'https://a:b@example.invalid',
    'https://example.invalid/?token=x', 'https://example.invalid/path', 'invalid', 2]) {
    assert.throws(() => validate({ endpoint }), { message: /^Discovery requires/ });
  }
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
