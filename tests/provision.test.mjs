import assert from 'node:assert/strict';
import test from 'node:test';
import plugin from 'strapi-plugin-discovery/strapi-server';

const prefix = 'discovery-fresh';
const index = 'discovery-fresh-works-v1-g1';
const alias = 'discovery-fresh-release-g1';
const ok = body => ({ statusCode: 200, body });

// Simulate the PostgreSQL and OpenSearch boundaries, including an ambiguous
// transport failure after a create was accepted. Never open a socket here.
function host() {
  const state = {
    tables: { held: true, releases: false, state: false, events: false },
    writes: [], template: null, index: null,
    resources: { indices: [], aliases: [], data_streams: [] },
  };
  const trx = () => ({ where: () => ({ first: () => ({ prefix }) }) });
  trx.raw = () => ({ rows: [state.tables] });
  const indices = {
    resolveIndex: () => ok(state.resources),
    getIndexTemplate: () => state.template
      ? ok({ index_templates: [state.template] })
      : { statusCode: 404, body: { index_templates: [] } },
    simulateIndexTemplate: ({ body }) => {
      const source = state.template?.index_template.template;
      const template = source ?? { settings: { index: body.template.settings }, mappings: body.template.mappings };
      return ok({ template: { ...template, aliases: {} }, overlapping: [] });
    },
    putIndexTemplate: request => {
      state.writes.push(request);
      const { name, body } = structuredClone(request);
      body.template.settings = { index: body.template.settings };
      state.template = { name, index_template: { ...body, composed_of: [] } };
      return ok({ acknowledged: true });
    },
    create: request => {
      state.writes.push(request);
      const { settings, mappings } = structuredClone(state.template.index_template.template);
      Object.assign(settings.index, { number_of_shards: '1', uuid: 'fresh' });
      state.index = { mappings, settings, aliases: request.body.aliases };
      state.resources = {
        indices: [{ name: index, attributes: ['open'], aliases: [alias] }],
        aliases: [{ name: alias, indices: [index] }], data_streams: [],
      };
      return ok({ acknowledged: true, shards_acknowledged: true, index });
    },
    get: () => ok({ [index]: state.index }),
    stats: () => ok({
      _shards: { failed: 0 }, indices: { [index]: { uuid: 'fresh',
        shards: { 0: [{ routing: { primary: true }, seq_no: { max_seq_no: -1 } }] } } },
    }),
  };
  const count = () => ok({ count: 0, _shards: { failed: 0, successful: 1, total: 1 } });
  const reader = { indices: { getMapping: () => ok({ [index]: { mappings: state.index.mappings } }) }, count };
  const connection = { indexingClient: () => ({ indices, count }), readClient: () => reader };
  const strapi = {
    plugin: () => ({ service: () => connection }),
    db: { connection: { client: { dialect: 'postgresql' }, transaction: fn => fn(trx) } },
  };
  return { ...plugin.services.provisioning({ strapi }), indices, state, connection, reader };
}

test('inspection is read-only and provisioning creates only the fixed D05 template, g1 and its alias once', async () => {
  const { inspect, provision, state } = host();
  assert.deepEqual(await inspect(prefix), { state: 'empty' });
  assert.deepEqual(state.writes, []);
  assert.deepEqual(await provision(prefix), { state: 'ready' });
  assert.deepEqual(await inspect(prefix), { state: 'ready' });
  assert.deepEqual(await provision(prefix), { state: 'ready' });
  assert.deepEqual(state.writes, [
    plugin.services.workMapping().template(prefix),
    { index, body: { aliases: { [alias]: {} } } },
  ]);
});

test('invalid targets and any previous stream block setup before OpenSearch changes', async () => {
  const { provision, state } = host();
  for (const invalid of ['*', 'discovery-steal,*', 'almadar-search', 'https://private.invalid', { prefix }])
    assert.deepEqual(await provision(invalid), { state: 'conflict' });
  for (const table of ['releases', 'events', 'state']) {
    state.tables[table] = true;
    assert.deepEqual(await provision(prefix), { state: 'conflict' });
    state.tables[table] = false;
  }
  assert.deepEqual(state.writes, []);
});

test('missing identities, lock contention, malformed responses and private connection errors fail closed', async () => {
  for (const change of [
    h => { h.connection.readClient = () => null; },
    h => { h.connection.indexingClient = () => null; },
    h => { h.state.tables.held = false; },
    h => { h.indices.getIndexTemplate = () => ({ statusCode: 404, body: {} }); },
    h => { h.indices.resolveIndex = () => ok({ indices: [] }); },
    h => { h.state.resources.error = 'PRIVATE'; },
    h => { h.indices.resolveIndex = () => { throw new Error('Authorization: PRIVATE'); }; },
  ]) {
    const h = host();
    change(h);
    assert.deepEqual(await h.provision(prefix), { state: 'unavailable' });
    assert.deepEqual(h.state.writes, []);
  }
});

test('a lost response can be retried at either create boundary without overwriting', async () => {
  for (const method of ['putIndexTemplate', 'create']) {
    const { provision, indices, state } = host();
    const create = indices[method];
    indices[method] = request => {
      create(request);
      throw new Error('response lost');
    };
    assert.deepEqual(await provision(prefix), { state: 'unavailable' });
    assert.deepEqual(await provision(prefix), { state: 'ready' });
    assert.equal(state.writes.length, 2);
  }
});

test('ambiguous creates and a changed namespace after installation cannot advance setup', async () => {
  for (const [method, body, expected] of [
    ['putIndexTemplate', { acknowledged: false }, 'unavailable'],
    ['putIndexTemplate', { acknowledged: true }, 'conflict'],
    ['create', { index, acknowledged: true, shards_acknowledged: false }, 'unavailable'],
    ['create', { index: 'foreign', acknowledged: true, shards_acknowledged: true }, 'unavailable'],
  ]) {
    const { provision, state, indices } = host();
    const original = indices[method];
    indices[method] = request => {
      original(request);
      state.resources.indices.push({ name: 'discovery-fresh-works-v1-g2', attributes: ['open'] });
      return ok(body);
    };
    assert.deepEqual(await provision(prefix), { state: expected });
    assert.equal(state.writes.length, method === 'create' ? 2 : 1);
  }
});

test('only namespace metadata uses patterns and both identities must count in their own scope', async () => {
  const { provision, reader, connection, indices } = host();
  const indexer = connection.indexingClient();
  const reads = [];
  for (const [client, method, role] of [
    [indices, 'resolveIndex', 'resolve'], [indices, 'getIndexTemplate', 'templates'],
    [indices, 'get', 'index'], [indices, 'stats', 'shards'], [indexer, 'count', 'writer'],
    [reader.indices, 'getMapping', 'mapping'], [reader, 'count', 'reader'],
  ]) {
    const original = client[method];
    client[method] = request => {
      reads.push([role, request.index ?? request.name]);
      return original(request);
    };
  }
  connection.indexingClient = () => indexer;
  assert.deepEqual(await provision(prefix), { state: 'ready' });
  assert.deepEqual(Object.fromEntries(reads), {
    resolve: [prefix, prefix + '-*'], templates: prefix + '-*',
    index, shards: index, writer: index, mapping: alias, reader: alias,
  });
});

test('rejects other resources, overlapping templates, modified analysis and ambiguous aliases', async () => {
  const { provision, state, indices } = host();
  state.resources.aliases.push({ name: alias, indices: ['foreign'] });
  assert.deepEqual(await provision(prefix), { state: 'conflict' });
  state.resources.aliases = [];
  const simulate = indices.simulateIndexTemplate;
  indices.simulateIndexTemplate = req => ok({ ...simulate(req).body, overlapping: [{ name: 'foreign' }] });
  assert.deepEqual(await provision(prefix), { state: 'conflict' });
  assert.deepEqual(state.writes, []);
  indices.simulateIndexTemplate = simulate;
  assert.deepEqual(await provision(prefix), { state: 'ready' });
  state.index.aliases = { [alias]: { filter: { match_none: {} } } };
  assert.deepEqual(await provision(prefix), { state: 'conflict' });
  state.index.aliases = { [alias]: {} };
  state.template.index_template.template.settings.index.analysis.analyzer.en_normalized.filter = [];
  assert.deepEqual(await provision(prefix), { state: 'conflict' });
  assert.equal(state.writes.length, 2);
});

test('an equal-priority template collision reported by OpenSearch blocks creation', async () => {
  const { provision, indices, state } = host();
  indices.simulateIndexTemplate = () => ({
    statusCode: 400, body: { error: { type: 'illegal_argument_exception', reason: 'PRIVATE' } },
  });
  assert.deepEqual(await provision(prefix), { state: 'conflict' });
  assert.deepEqual(state.writes, []);
});

test('reader access, matching mapping, fully successful queries and untouched primary shards are required', async () => {
  for (const [change, expected] of [
    [h => { h.reader.count = () => { throw new Error('PRIVATE'); }; }, 'unavailable'],
    [h => { h.reader.count = () => ok({ count: 0, _shards: { total: 1, failed: 1, successful: 0 } }); }, 'unavailable'],
    [h => { h.reader.indices.getMapping = () => ok({ foreign: { mappings: h.state.index.mappings } }); }, 'conflict'],
    [h => {
      const stats = h.indices.stats();
      stats.body.indices[index].shards[0][0].seq_no.max_seq_no = 0;
      h.indices.stats = () => stats;
    }, 'conflict'],
  ]) {
    const h = host();
    change(h);
    assert.deepEqual(await h.provision(prefix), { state: expected });
    assert.equal(h.state.writes.length, 2);
  }
});
