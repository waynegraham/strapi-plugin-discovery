import assert from 'node:assert/strict';

export async function testSetup(origin, token, locked = false) {
  const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
  const request = async (path, body, status = 200) => {
    const response = await fetch(origin + '/discovery/setup' + path, {
      method: body ? 'POST' : 'GET', headers, body: JSON.stringify(body),
    });
    assert.equal(response.status, status, path);
    assert.match(response.headers.get('cache-control'), /no-store/);
    const raw = await response.text();
    assert.doesNotMatch(raw, /127\.0\.0\.1|https?:|password|authorization|username|ca_pem/i);
    return JSON.parse(raw);
  };
  const prefix = process.env.DISCOVERY_TEST_INDEX + '-setup';
  const options = await request('');
  assert.equal(options.prefix, locked ? null : prefix);
  assert.deepEqual(options.ids, ['default']);
  const id = 'default';
  if (!locked) {
    await request('/check', { id: 'unknown' }, 400);
    await request('/check', { id, endpoint: 'https://example.invalid' }, 400);
    await request('/provision', { id, confirm: 'discovery-other' }, 409);
    await request('/provision', { id, confirm: prefix, force: true }, 400);
  }
  const result = await request('/check', { id });
  assert.equal(result.read, 'connected');
  assert.equal(result.indexing, 'connected');
  assert.equal(result.version, process.env.DISCOVERY_ENGINE_VERSION);
  if (locked) {
    assert.ok(['locked', 'synchronized'].includes(result.state));
    await request('/provision', { id, confirm: prefix }, 409);
    return;
  }
  assert.equal(result.state, 'empty');
  for (let i = 0; i < 2; i++)
    assert.equal((await request('/provision', { id, confirm: prefix })).state, 'ready');
  assert.equal((await request('/check', { id })).state, 'ready');
  console.log('Setup verified named probes, server-only destination, confirmation and idempotent initialization');
}

// Use the host's actual store and transactions. Neither service opens a socket.
export async function testBinding(app) {
  const { default: discovery } = await import('strapi-plugin-discovery/strapi-server');
  const prefix = process.env.DISCOVERY_TEST_INDEX + '-binding';
  const connections = ['first', 'second'].map(id => ({ id, endpoint: 'https://' + id + '.example.invalid' }));
  const service = config => discovery.services.connection({ strapi: {
    plugin: () => ({ config: () => ({ connections, ...config }) }),
    db: app.db, store: app.store,
  } });
  const hosts = connections.map(() => service({ setupPrefix: prefix }));
  await Promise.all(hosts.map(host => host.initialize()));
  const attempts = await Promise.all(hosts.map((host, i) => host.bind(connections[i].id, 'admin:' + (i + 1))));
  assert.equal(attempts.filter(Boolean).length, 1);
  const chosen = connections[attempts.indexOf(true)].id;
  const worker = service({ sync: { prefix, generation: 'g1' } });
  await worker.initialize();
  assert.equal(worker.profiles().active, chosen);
  const saved = await app.store({ type: 'plugin', name: 'discovery', key: 'connection-' + prefix }).get({});
  assert.equal(saved.id, chosen);
  assert.doesNotMatch(JSON.stringify(saved), /example|username|password/i);
  const changed = service({ sync: { prefix, generation: 'g1' },
    connections: [{ id: chosen, endpoint: 'https://changed.example.invalid' }] });
  await assert.rejects(changed.initialize(), /binding/);
  console.log('Setup persisted one concurrent choice and verified the worker binding across restarts');
}
