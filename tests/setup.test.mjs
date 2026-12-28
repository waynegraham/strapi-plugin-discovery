import assert from 'node:assert/strict';
import test from 'node:test';
import plugin from 'strapi-plugin-discovery/strapi-server';

const endpoint = 'https://first.example.invalid';
const connections = [{ id: 'pilot', endpoint }, { id: 'secondary', endpoint: 'https://second.example.invalid' }];
const setupPrefix = 'discovery-fresh';
const options = { connections, setupPrefix };

test('setup accepts only approved, uniquely named HTTPS origins and one namespace', () => {
  const validate = plugin.config.validator;
  validate(options);
  validate({ connections, sync: { prefix: setupPrefix, generation: 'g1' } });
  validate({ endpoint, setupPrefix });
  for (const config of [
    { connections }, { endpoint, ...options }, { setupPrefix }, { setupPrefix: 'bad*', connections },
    { ...options, sync: { prefix: setupPrefix, generation: 'g1' } },
    ...[[], [connections[0], connections[0]], [{ id: '../pilot', endpoint }],
      [{ id: 'pilot', endpoint: 'http://127.0.0.1:9200' }], [{ id: 'pilot', endpoint, password: 'bad' }],
      [{ id: 'pilot', endpoint: endpoint + '/private' }]].map(connections => ({ setupPrefix, connections })),
  ]) assert.throws(() => validate(config), /Discovery requires/);
});

test('profile metadata is safe and a synced deployment requires its original binding', async () => {
  let saved = null;
  const service = (config = options) => plugin.services.connection({ strapi: {
    plugin: () => ({ config: () => config }), store: () => ({ get: async () => saved }),
  } });
  const setup = service();
  await setup.initialize();
  assert.deepEqual(setup.profiles(), { active: null, ids: ['pilot', 'secondary'], timeoutMs: 2500 });
  assert.equal(setup.indexingClient(), null);
  assert.equal(await setup.status(), 'unconfigured');
  const synced = { connections, sync: { prefix: setupPrefix, generation: 'g1' } };
  await assert.rejects(service(synced).initialize(), /binding/);
  saved = { id: 'pilot', fingerprint: 'replaced' };
  await assert.rejects(service(synced).initialize(), /binding/);
  await assert.rejects(service().initialize(), /binding/);
});

test('named connections must pass namespace inspection before committing the first choice', async () => {
  const calls = [];
  let state = 'conflict', version = '3.9.0', active = null;
  const services = {
    catalogSearch: { snapshotRelease: () => null }, publicationSync: { enabled: () => false },
    connection: {
      initialize: async () => {},
      profiles: () => ({ active, ids: ['pilot', 'secondary'] }),
      check: async () => ({ read: 'connected', indexing: 'connected', version }),
      bind: async id => { calls.push('bind'); active = id; return true; },
    },
    provisioning: {
      inspect: async (prefix, id) => { calls.push([prefix, id]); return { state }; },
      provision: async () => { calls.push('create'); return { state: 'ready' }; },
    },
  };
  const controller = plugin.controllers.setup({ strapi: {
    plugin: () => ({ config: key => options[key], service: key => services[key] }), log: { info() {} },
  } });
  const invoke = async (action, body) => {
    const ctx = { set() {}, query: {}, state: { user: { id: 1 } }, request: { body } };
    await controller[action](ctx);
    return ctx;
  };
  const confirm = { id: 'pilot', confirm: setupPrefix };
  assert.equal((await invoke('check', { id: 'pilot' })).body.state, 'conflict');
  assert.equal((await invoke('provision', confirm)).status, 409);
  assert.deepEqual(calls, [[setupPrefix, 'pilot'], [setupPrefix, 'pilot']]);
  state = 'empty';
  version = '4.0.0';
  assert.equal((await invoke('provision', confirm)).status, 409);
  version = '3.9.0';
  assert.equal((await invoke('check', { id: 'pilot' })).body.state, 'unbound');
  assert.equal((await invoke('provision', confirm)).body.state, 'ready');
  assert.deepEqual(calls.slice(-3), [[setupPrefix, 'pilot'], 'bind', 'create']);
  assert.equal((await invoke('provision', { ...confirm, id: 'secondary' })).status, 409);
  assert.equal((await invoke('check', { id: 'secondary' })).body.state, 'locked');
});
