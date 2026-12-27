import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fixture } from './fixture.mjs';

// Each process serves exactly one request against a populated, isolated index.
// Time from process creation includes module loading. Docker and E5 are already up.
assert.ok(process.send);
const [profile, started] = process.argv.slice(2);
assert.ok(['lexical', 'hybrid'].includes(profile));
assert.match(process.env.DISCOVERY_TEST_INDEX, /^discovery-[0-9a-f]{16}-smoke$/);
const { createStrapi } = createRequire(resolve('package.json'))('@strapi/strapi');
const app = createStrapi({ serveAdminPanel: false });
try {
  await app.load();
  await app.listen();
  const { port } = app.server.httpServer.address();
  const startupMs = Date.now() - Number(started);
  const { id, query } = fixture().queries.find(q => q.task === 'morphology' && q.split === 'dev');
  const start = performance.now();
  const response = await fetch('http://127.0.0.1:' + port + '/api/discovery/search', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, locale: 'ar', profile, pageSize: 20 }), signal: AbortSignal.timeout(15000),
  });
  const result = await response.json();
  const ms = Math.ceil(performance.now() - start);
  assert.equal(response.status, 200);
  assert.equal(result.meta.effectiveMode, profile);
  assert.equal(result.meta.release, 'r2');
  process.send({ id, profile, startupMs, ms });
} finally { await app.destroy(); }
