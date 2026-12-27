// Opt-in real model test. Build discovery-e5:d17 and provision the two verified artifacts first.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:https';
import { join, resolve } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import plugin from 'strapi-plugin-discovery/strapi-server';
import { certificate } from './certificate.mjs';

const acceptance = process.argv[2] === '--acceptance';
const worker = acceptance || process.argv[2] === '--worker';
const cold = acceptance && process.argv[3] === '--cold-only';
const model = realpathSync(process.argv[cold ? 4 : worker ? 3 : 2] ?? '.tools/e5-d1287505');
const mount = (from, to) => ['--mount', 'type=bind,source=' + from + ',target=' + to + ',readonly'];
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', timeout: 120000 }).trim();
const image = 'discovery-e5:d17';
const run = ['run', '--rm', '--pull=never', '--read-only', '--cap-drop=ALL',
  ...mount(model, '/model')];
docker(...run, '--network=none', ...mount(resolve('inference/test_encoder.py'), '/service/test_encoder.py'),
  image, 'python', 'test_encoder.py', '-v');

mkdirSync('.tools', { recursive: true });
const directory = mkdtempSync(resolve('.tools/e5-tls-'));
const tls = certificate();
const token = randomBytes(32).toString('hex');
let id;
try {
  for (const [file, value] of [['key.pem', tls.key], ['cert.pem', tls.cert], ['token', token]])
    writeFileSync(join(directory, file), value, { mode: 0o600 });
  const user = process.getuid ? ['--user', String(process.getuid())] : [];
  id = docker(...run, ...user, '--detach', '--publish', '127.0.0.1::8443',
    ...mount(directory, '/run/secrets'), image);
  assert.match(id, /^[a-f0-9]{64}$/);
  const address = docker('port', id, '8443/tcp');
  assert.match(address, /^127\.0\.0\.1:\d+$/);
  const origin = 'https://' + address;
  const post = (body, authorization = token) => new Promise((resolve, reject) => {
    const req = request(origin + '/v1/embed', { ca: tls.cert, method: 'POST', agent: false, timeout: 3000,
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body),
        Authorization: 'Bearer ' + authorization } }, res => {
      res.resume();
      resolve(res.statusCode);
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy());
    req.end(body);
  });
  for (let i = 0; i < 90; i++) {
    if (await post('{}', 'wrong').catch(() => 0) === 401) break;
    await pause(500);
  }
  assert.equal(await post('{}', 'wrong'), 401);
  assert.equal(await post('{"fingerprint":"unknown","items":[]}'), 400);
  assert.equal(await post(' '.repeat(131073)), 413);
  Object.assign(process.env, { DISCOVERY_EMBEDDING_IP: '127.0.0.1', DISCOVERY_EMBEDDING_TOKEN: token,
    DISCOVERY_EMBEDDING_ALLOWED_ORIGIN: origin, DISCOVERY_EMBEDDING_CA_PEM: tls.cert });
  const embedding = { origin, timeoutMs: 10000 };
  plugin.config.validator({ embedding });
  const client = plugin.services.embedding({ strapi: { plugin: () => ({ config: () => embedding }) } });
  const { project } = plugin.services.workProjection({ strapi: {} });
  const source = project({ documentId: 'test', iabCode: 'D17', publishedAt: '2026-01-01T00:00:00Z',
    titleAr: 'مصحف مذهّب', titleEn: 'Gilded manuscript', reviewNotes: 'PRIVATE' })._source;
  const ar = await client.query('أَوْقَــاف ١٢٣');
  const en = await client.query('Ottoman Qurʾān');
  const mixed = await client.query('Ottoman مصحف');
  assert.deepEqual([ar.inputTokens, en.inputTokens, mixed.inputTokens], [16, 11, 9]);
  const batch = await client.passages(['ar','en'].map(locale => ({ source, locale })));
  assert.deepEqual(batch.map(r => r.inputTokens), [10, 8]);
  const long = await client.passages(['ar','en'].map(locale => ({ locale, source: {
    ...source, description: { ar: 'كتاب '.repeat(600), en: 'book '.repeat(600) },
  } })));
  assert.deepEqual(long.map(r => r.inputTokens), [610, 608]);
  for (const result of long) assert.ok(result.usedTokens === 512 && result.truncated && !result.templateTruncated);
  for (const result of [ar, en, mixed, ...batch, ...long]) {
    assert.equal(result.fingerprint, client.fingerprint);
    assert.equal(result.vector.length, 768);
    assert.ok(Math.abs(Math.hypot(...result.vector) - 1) < 0.0001);
  }
  assert.notDeepEqual(ar.vector, en.vector);
  if (worker) {
    execFileSync(process.execPath, ['scripts/harness.mjs', acceptance ? 'acceptance' : 'worker', '--vectors'], {
      stdio: 'inherit', env: { ...process.env, DISCOVERY_TEST_EMBEDDING_ENDPOINT: origin,
        DISCOVERY_TEST_COLD_ONLY: cold ? '1' : '0' },
    });
  }
  const logs = docker('logs', id);
  assert.ok(!logs.includes(token) && !/Ottoman|مصحف|PRIVATE/.test(logs));
  console.log('D17 private TLS, real E5 query and passage vectors, masking and truncation passed', client.fingerprint);
} finally {
  if (id && /^[a-f0-9]{64}$/.test(id)) docker('stop', '--time=5', id);
  rmSync(directory, { recursive: true, force: true });
}
