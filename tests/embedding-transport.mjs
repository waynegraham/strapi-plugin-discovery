import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:https';
import plugin from 'strapi-plugin-discovery/strapi-server';
import { certificate } from './certificate.mjs';
import work from './fixtures/work.public.json' with { type: 'json' };

const tls = certificate();
const token = process.env.DISCOVERY_EMBEDDING_TOKEN;
const vector = [1, ...Array(767).fill(0)];
const item = { inputTokens: 515, usedTokens: 512, truncated: true, vector };
let requestCount = 0;
let last;
let mode = 'valid';
const server = createServer(tls, async (req, res) => {
  requestCount++;
  assert.equal(req.url, '/v1/embed');
  assert.equal(req.method, 'POST');
  assert.ok(req.headers.authorization === 'Bearer ' + token);
  let body = '';
  req.setEncoding('utf8');
  for await (const chunk of req) body += chunk;
  last = JSON.parse(body);
  res.setHeader('Content-Type', 'application/json');
  if (mode === 'stall') return;
  if (mode === 'redirect') {
    res.writeHead(307, { Location: '/forbidden' });
    return res.end();
  }
  if (mode === 'oversize') return res.end(' '.repeat(131073));
  if (mode === 'error') { res.writeHead(503); return res.end('PRIVATE'); }
  const response = {
    fingerprint: last.fingerprint, items: last.items.map((_, position) => ({ ...item, position })),
  };
  if (typeof mode === 'function') mode(response);
  res.end(JSON.stringify(response).replace('"infinite"', '1e999'));
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const port = server.address().port;
const origin = 'https://e5.internal.test:' + port;
const env = process.env;
env.DISCOVERY_EMBEDDING_ALLOWED_ORIGIN = origin;
env.DISCOVERY_EMBEDDING_IP = '127.0.0.1';
function client(url = origin, timeoutMs = 2000) {
  const embedding = { origin: url, timeoutMs };
  plugin.config.validator({ embedding });
  return plugin.services.embedding({ strapi: { plugin: () => ({ config: () => embedding }) } });
}
try {
  const failed = { message: 'Embedding unavailable' };
  await assert.rejects(client().query('PRIVATE'), failed);
  env.DISCOVERY_EMBEDDING_CA_PEM = tls.cert;
  for (const url of ['https://other.test', origin + '/', origin + '/extra', origin + '?foo', origin + '#',
    'http://127.0.0.1:' + port, 'https://user@e5.internal.test:' + port, 'https://8.8.8.8'])
    assert.throws(() => client(url));
  for (const ip of ['169.254.169.254', '0.0.0.0', '127.1', '172.32.0.1', '8.8.8.8', 'other.test']) {
    env.DISCOVERY_EMBEDDING_IP = ip;
    assert.throws(() => client());
  }
  env.DISCOVERY_EMBEDDING_IP = '127.0.0.1';
  env.DISCOVERY_EMBEDDING_ALLOWED_ORIGIN = 'https://wrong.test:' + port;
  await assert.rejects(client(env.DISCOVERY_EMBEDDING_ALLOWED_ORIGIN).query('PRIVATE'), failed);
  env.DISCOVERY_EMBEDDING_ALLOWED_ORIGIN = origin;
  for (const value of [99, 10001, 500.5]) assert.throws(() => client(origin, value));
  delete env.DISCOVERY_EMBEDDING_TOKEN;
  assert.throws(() => client());
  env.DISCOVERY_EMBEDDING_TOKEN = token;
  const provider = client();
  assert.ok(!JSON.stringify(provider).includes(token));
  const record = locale => ({ source: work._source, locale });
  await assert.rejects(provider.passages([]));
  await assert.rejects(provider.passages(Array(5).fill(record('ar'))));
  assert.equal(requestCount, 0);
  const passages = await provider.passages([record('en'), record('ar')]);
  assert.equal(passages.length, 2);
  assert.deepEqual(last.items.map(row => row.kind), ['passage', 'passage']);
  assert.deepEqual(last.items.map(row => row.text), ['Illuminated Qurʾān\nArt; Book; Gold\nGold & ink on paper',
    'مُصْحَف مُذَهَّب\nذهب; فن\nذهب وورق ١٢٣']);
  assert.doesNotMatch(JSON.stringify(last), /Museum|TEST_OS|documentId|reviewNotes|endpoint/);
  assert.equal(passages[1].fingerprint, provider.fingerprint);
  assert.equal(passages[1].truncated, true);
  assert.equal(passages[1].digest, provider.workPassage(record('ar')).digest);
  const result = await provider.query('Ottoman مصحف');
  assert.deepEqual(result.vector, vector);
  assert.deepEqual(last.items, [{ kind: 'query', text: 'Ottoman مصحف' }]);
  for (mode of [
    'error', 'redirect', 'oversize', r => r.fingerprint = 'other', r => r.items = [],
    r => r.items[0].usedTokens = 511, r => r.items[0].truncated = false, r => r.items[0].position = 1,
    r => r.items[0].vector = vector.slice(1), r => r.items[0].vector = [...vector, 0],
    r => r.items[0].vector = ['infinite', ...vector.slice(1)], r => r.items[0].vector = Array(768).fill(1),
    r => r.items[0].raw = 'PRIVATE',
  ]) {
    const before = requestCount;
    await assert.rejects(provider.query('PRIVATE'), failed);
    assert.equal(requestCount, before + 1);
  }
  mode = 'stall';
  const slow = client(origin, 250);
  const before = requestCount;
  const first = assert.rejects(slow.query('PRIVATE'), failed);
  const second = assert.rejects(slow.query('PRIVATE'), failed);
  await assert.rejects(slow.query('PRIVATE'), failed);
  await Promise.all([first, second]);
  assert.equal(requestCount, before + 2);
} finally {
  server.closeAllConnections();
  server.close();
}
