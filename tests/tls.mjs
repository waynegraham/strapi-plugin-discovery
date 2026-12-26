import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer as http } from 'node:http';
import { createServer as https } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import plugin from 'strapi-plugin-discovery/strapi-server';

// Run as an isolated child of plugin.test.mjs so a failed probe cannot
// accidentally emit a credential or transport exception to the test log.
const credentials = purpose => {
  const prefix = 'DISCOVERY_' + purpose;
  const pair = process.env[prefix + '_USERNAME'] + ':' + process.env[prefix + '_PASSWORD'];
  return 'Basic ' + Buffer.from(pair).toString('base64');
};
const read = credentials('READ');
const indexing = credentials('INDEX');

function certificate(ip) {
  const dir = mkdtempSync(join(tmpdir(), 'discovery-tls-'));
  try {
    execFileSync('openssl', ['req', '-new', '-x509', '-newkey', 'rsa:2048', '-nodes',
      '-keyout', 'key.pem', '-out', 'cert.pem', '-days', '1', '-subj', '/CN=Discovery test',
      '-addext', 'basicConstraints=critical,CA:TRUE', '-addext', 'subjectAltName=IP:' + ip],
    { cwd: dir, stdio: 'pipe' });
    return { key: readFileSync(join(dir, 'key.pem')), cert: readFileSync(join(dir, 'cert.pem'), 'utf8') };
  } finally {
    rmSync(dir, { recursive: true });
  }
}

async function withServer(tls, run) {
  const headers = [];
  const respond = (req, res) => {
    headers.push(req.headers.authorization);
    if (server.mode === 'stall') return;
    res.writeHead(server.mode ?? 200);
    res.end();
  };
  const server = tls ? https(tls, respond) : http(respond);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const endpoint = (tls ? 'https' : 'http') + '://127.0.0.1:' + server.address().port;
  const clients = [];
  const service = (requestTimeoutMs = 2000) => {
    const config = { endpoint, requestTimeoutMs };
    plugin.config.validator(config);
    const client = plugin.services.connection({ strapi: { plugin: () => ({ config: () => config }) } });
    clients.push(client);
    return client;
  };
  try {
    await run({ server, headers, service, endpoint });
  } finally {
    for (const client of clients) await client.close();
    server.closeAllConnections();
    server.close();
  }
}

const trusted = certificate('127.0.0.1');
await withServer(trusted, async ({ server, headers, service, endpoint }) => {
  assert.equal(await service().status(), 'unavailable');
  assert.equal(headers.length, 0);
  process.env.DISCOVERY_CA_PEM = trusted.cert;
  const client = service();
  assert.equal(await client.status(), 'connected');
  assert.equal(await client.indexingStatus(), 'connected');
  assert.equal(await client.status(), 'connected');
  assert.ok(headers[0] === read && headers[1] === indexing && headers[2] === read);
  await client.readClient().ping();
  assert.ok(headers.at(-1) === read);
  assert.equal(JSON.stringify(client), '{}');
  for (const code of [302, 401, 403, 500]) {
    server.mode = code;
    assert.equal(await client.status(), 'unavailable');
  }
  server.mode = 'stall';
  assert.equal(await service(150).indexingStatus(), 'unavailable');
  const user = process.env.DISCOVERY_INDEX_USERNAME;
  process.env.DISCOVERY_INDEX_USERNAME = process.env.DISCOVERY_READ_USERNAME;
  assert.throws(() => plugin.config.validator({ endpoint }), /separate identities/);
  delete process.env.DISCOVERY_INDEX_USERNAME;
  assert.throws(() => plugin.config.validator({ endpoint }), /separate identities/);
  delete process.env.DISCOVERY_INDEX_PASSWORD;
  const count = headers.length;
  assert.equal(await service().indexingStatus(), 'unconfigured');
  assert.equal(headers.length, count);
  process.env.DISCOVERY_INDEX_USERNAME = user;
  process.env.DISCOVERY_INDEX_PASSWORD = process.env.DISCOVERY_READ_PASSWORD;
  delete process.env.DISCOVERY_READ_USERNAME;
  delete process.env.DISCOVERY_READ_PASSWORD;
  assert.equal(service().readClient(), null);
  assert.equal(await service().status(), 'unconfigured');
  assert.equal(headers.length, count);
  process.env.DISCOVERY_CA_PEM = user;
  assert.throws(() => plugin.config.validator({ endpoint }), /valid TLS/);
});

const wrongHost = certificate('127.0.0.2');
await withServer(wrongHost, async ({ headers, service }) => {
  process.env.DISCOVERY_CA_PEM = wrongHost.cert;
  assert.equal(await service().indexingStatus(), 'unavailable');
  assert.equal(headers.length, 0);
});

await withServer(null, async ({ headers, service }) => {
  const local = service();
  assert.equal(await local.status(), 'connected');
  assert.equal(await local.indexingStatus(), 'connected');
  assert.ok(headers.length === 2 && headers.every(header => header === undefined));
});
