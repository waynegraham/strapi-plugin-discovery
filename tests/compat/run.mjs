import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { testEvents } from './events.mjs';
import { testEngine } from './engine.mjs';
import { testProjection } from './projection.mjs';
import { testSync } from './sync.mjs';

const { DISCOVERY_TEST_INDEX: index, DISCOVERY_TEST_ENDPOINT: node, DISCOVERY_ENGINE_VERSION: version } = process.env;
assert.match(index, /^discovery-[0-9a-f]{16}-smoke$/);
assert.match(node, /^http:\/\/127\.0\.0\.1:\d+$/);
const host = createRequire(resolve('package.json'));
const { createStrapi } = host('@strapi/strapi');
const app = createStrapi({ serveAdminPanel: false });
try {
  await app.load();
  assert.equal(await app.plugin('discovery').service('connection').status(), 'connected');
  const platform = host('./package.json').name === '@almadar-platform/strapi';
  if (platform) {
    assert.ok(app.pilotNotifications);
    assert.ok(app.contentType('api::work.work').attributes.identifiers.required);
  }
  console.log('D02', platform ? 'packed plugin with platform lock' : 'standalone', app.config.get('info.strapi'));
  await testEngine(host('@opensearch-project/opensearch').Client, node, index, version);
  await testEvents(app);
  await testProjection(app, host('@opensearch-project/opensearch').Client, node, index);
  await testSync(app, host('@opensearch-project/opensearch').Client, node, index);
} finally {
  await app.destroy();
}
