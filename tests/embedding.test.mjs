import assert from 'node:assert/strict';
import test from 'node:test';
import plugin from 'strapi-plugin-discovery/strapi-server';
import work from './fixtures/work.json' with { type: 'json' };
import configure from '../examples/strapi/config/plugins.js';
import { runWithCanaries } from './canaries.mjs';

const service = plugin.services.embedding({ strapi: { plugin: () => ({ config: () => undefined }) } });
const { project } = plugin.services.workProjection({ strapi: {} });
const source = project(work)._source;

test('D17 is opt-in, server-only, and the frozen E5 identity includes both artifacts and templates', async () => {
  assert.equal(service.enabled(), false);
  assert.equal(service.fingerprint, '36729e46b999e25859653bdf81efe0471b9bb57a1e30758545201bb4b259bd24');
  assert.ok(Object.isFrozen(service.model));
  await assert.rejects(service.query('Ottoman مصحف'), /unavailable/);
  const env = { DISCOVERY_TEST_ENDPOINT: 'http://127.0.0.1:9200', DISCOVERY_EMBEDDING_ORIGIN: 'https://other' };
  assert.deepEqual(configure({ env: key => env[key] }).discovery.config, { endpoint: env.DISCOVERY_TEST_ENDPOINT });
  delete env.DISCOVERY_TEST_ENDPOINT;
  assert.deepEqual(configure({ env: (key, fallback) => env[key] ?? fallback }).discovery.config.embedding,
    { origin: 'https://other', timeoutMs: 2500 });
  for (const routes of Object.values(plugin.routes))
    assert.ok(routes.routes.every(r => !r.path.includes('embed')));
});

test('localized Work text preserves Arabic and deduplicates subjects without sibling fallback or private fields', () => {
  const ar = service.workPassage({ source, locale: 'ar' });
  const en = service.workPassage({ source, locale: 'en' });
  assert.equal(ar.text, 'مُصْحَف مُذَهَّب\nذهب; فن\nذهب وورق ١٢٣');
  assert.equal(en.text, 'Illuminated Qurʾān\nArt; Book; Gold\nGold & ink on paper');
  assert.notEqual(en.digest, ar.digest);
  assert.equal(ar.templateTruncated, false);
  assert.deepEqual(service.workPassage({ source: { ...source, authorities: [...source.authorities].reverse() }, locale: 'ar' }), ar);
  assert.throws(() => service.workPassage({ source: { ...source, reviewNotes: 'private' }, locale: 'en' }));
  const withdrawn = project({ ...work, titleAr: null })._source;
  assert.throws(() => service.workPassage({ source: withdrawn, locale: 'ar' }));
  assert.deepEqual(service.workPassage({ source: withdrawn, locale: 'en' }), en);
  assert.notEqual(service.queryText('Ottoman مصحف').digest, service.queryText('Ottoman').digest);
  assert.notEqual(service.queryText('علي').digest, service.queryText('على').digest);
  for (const text of ['', '  ', 'x'.repeat(257), { url: 'other' }, '\ud800'])
    assert.throws(() => service.queryText(text));
});

test('template bounds keep full Unicode scalars and distinguish query and passage digests', () => {
  const record = { documentId: 'a', identifier: 'ID', availableLocales: ['en'], title: { en: 'Book' } };
  const simple = service.workPassage({ source: record, locale: 'en' });
  assert.notEqual(simple.digest, service.queryText('Book').digest);
  const clipped = service.workPassage({ source: { ...record, description: { en: '𐐀'.repeat(4097) } }, locale: 'en' });
  assert.equal(clipped.text, 'Book\n' + '𐐀'.repeat(4096));
  assert.equal(clipped.templateTruncated, true);
});

test('private TLS binding, bounded requests, response validation and sanitized errors', () => {
  runWithCanaries(['tests/embedding-transport.mjs']);
});
