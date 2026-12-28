import assert from 'node:assert/strict';
import test from 'node:test';
import plugin from 'strapi-plugin-discovery/strapi-server';

test('public health counts only bounded groups, excludes private inputs and expires old observations', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  const catalog = { search: async input => {
    if (input.profile === 'semantic') throw new Error('private diagnostic');
    return { matches: [], release: 'r1', warning: input.profile === 'hybrid' ? 'semantic_unavailable' : undefined };
  } };
  const sync = { enabled: () => true, health: async () => ({ epoch: 1 }) };
  const strapi = { plugin: () => ({ service: name => name === 'catalogSearch' ? catalog : sync }) };
  const controller = plugin.controllers.discovery({ strapi });
  const context = (body = {}, ip = 'private') => ({
    request: { body }, ip, state: { user: { id: 123 } }, set() {}, query: {},
  });
  const report = async () => {
    const ctx = context();
    await controller.health(ctx);
    assert.doesNotMatch(JSON.stringify(ctx.body), /private|diagnostic|query|snapshot/i);
    return ctx.body.traffic.map(({ p95, ...group }) => {
      assert.ok(Number.isInteger(p95) && p95 >= 0);
      return group;
    });
  };
  await controller.search(context({ query: 'private', profile: 'hybrid', locale: 'ar' }));
  await controller.search(context({ query: 'private', profile: 'semantic' }));
  await controller.search(context({ query: 'private', locale: 'invalid' }));
  await controller.preview(context({ query: 'private', profile: 'semantic' }));
  assert.deepEqual(await report(), [
    { locale: 'ar', mode: 'hybrid', requests: 1, errors: 0, restarts: 0, empty: 1, fallbacks: 1 },
    { locale: 'en', mode: 'semantic', requests: 1, errors: 1, restarts: 0, empty: 0, fallbacks: 0 },
  ]);
  t.mock.timers.tick(900001);
  assert.deepEqual(await report(), []);
  for (let i = 0; i < 2001; i++)
    await controller.search(context({ query: '' }, 'private' + Math.floor(i / 50)));
  assert.deepEqual(await report(), [
    { locale: 'en', mode: 'browse', requests: 2000, errors: 0, restarts: 0, empty: 2000, fallbacks: 0 },
  ]);
});

async function monitoredHost(raw) {
  const catalog = { search: async input => {
    if (input.profile === 'semantic') throw new Error('PRIVATE diagnostic');
    return { matches: [], release: 'r17', warning: input.profile === 'hybrid' ? 'semantic_unavailable' : undefined };
  } };
  const strapi = {
    db: { connection: { client: { dialect: 'postgresql' }, transaction: fn => fn({ raw() {} }), raw } },
    documents: { use() {} }, log: { warn(message) { assert.doesNotMatch(message, /PRIVATE/); } },
    plugin: () => ({ service: name => name === 'catalogSearch' ? catalog : sync }),
  };
  const sync = plugin.services.publicationSync({ strapi });
  await sync.enable({ prefix: 'discovery-monitor', generation: 'g1' });
  strapi.db.connection.transaction = fn => fn({ raw });
  const controller = plugin.controllers.discovery({ strapi });
  const search = async (profile, admin = false) => {
    const ctx = { request: { body: { query: 'PRIVATE', profile, locale: 'ar' } }, query: {}, set() {},
      state: { user: { id: 'PRIVATE' } }, ip: 'PRIVATE' };
    await (admin ? controller.preview(ctx) : controller.search(ctx));
    return ctx;
  };
  return { monitor: sync.monitor, search };
}

test('search batches only public counters and flushes once even with overlapping readers and shutdown', async () => {
  const writes = [];
  const first = Promise.withResolvers();
  const { monitor, search } = await monitoredHost(async (sql, parameters) => {
    if (sql.includes('insert into discovery_sync.search_metrics')) {
      writes.push(parameters);
      if (writes.length === 1) await first.promise;
    }
    return { rows: [] };
  });
  await search('invalid');
  await search('semantic', true);
  await search('semantic');
  for (let n = 0; n < 40; n++) assert.equal((await search('hybrid')).body.meta.total, 0);
  assert.equal(writes.length, 0);
  const pending = [monitor.flush(), monitor.flush()];
  await search('lexical');
  first.resolve();
  await Promise.all([...pending, monitor.close()]);
  assert.doesNotMatch(JSON.stringify(writes), /PRIVATE|query|actor|snapshot|r17|diagnostic/);
  const batches = writes.map(([, payload]) => JSON.parse(payload));
  assert.equal(batches.length, 2);
  const values = batches.flat().map(({ latency, ...row }) => {
    assert.equal(latency.reduce((a, b) => a + b), row.requests);
    return row;
  });
  assert.deepEqual(values, [
    { locale: 'ar', mode: 'semantic', requests: 1, errors: 1, empty: 0, restarts: 0, fallbacks: 0 },
    { locale: 'ar', mode: 'hybrid', requests: 40, errors: 0, empty: 40, restarts: 0, fallbacks: 40 },
    { locale: 'ar', mode: 'lexical', requests: 1, errors: 0, empty: 1, restarts: 0, fallbacks: 0 },
  ]);
});

test('an ambiguous analytics write is never duplicated or exposed and later batches still succeed', async () => {
  const requests = [];
  const { monitor, search } = await monitoredHost(async (sql, parameters) => {
    if (sql.includes('insert into discovery_sync.search_metrics')) {
      requests.push(JSON.parse(parameters[1])[0].requests);
      if (requests.length === 1) throw new Error('PRIVATE credentials');
    }
    return { rows: [] };
  });
  await search('hybrid');
  await monitor.flush();
  await monitor.flush();
  assert.equal((await monitor.read()).incomplete, true);
  assert.deepEqual(requests, [1]);
  assert.equal((await search('hybrid')).body.meta.total, 0);
  await monitor.close();
  assert.deepEqual(requests, [1, 1]);
});

test('periodic collection stays bounded, merges latency buckets and stops on close', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: 1_000_000 });
  const rows = [];
  let cleanups = 0;
  const { monitor } = await monitoredHost(async (sql, parameters) => {
    if (sql.includes('insert into discovery_sync.search_metrics')) rows.push(...JSON.parse(parameters[1]));
    if (sql.includes('delete from discovery_sync.search_metrics')) cleanups++;
    return { rows: sql.startsWith('select locale, mode, requests') ? rows : [] };
  });
  monitor.start();
  monitor.start();
  monitor.record('PRIVATE', 'lexical', 99, 'error');
  monitor.record('ar', 'PRIVATE', 99, 'error');
  for (let n = 0; n < 2014; n++) monitor.record('en', 'browse', 101, 'restart');
  t.mock.timers.tick(10000);
  assert.equal(rows.length, 1);
  assert.equal(cleanups, 1);
  monitor.record('en', 'browse', 62000, 'error');
  monitor.record('ar', 'semantic', 62000, 'error');
  const result = await monitor.read();
  assert.deepEqual(result.traffic, [
    { locale: 'en', mode: 'browse', requests: 2015, errors: 1, empty: 0, fallbacks: 0, restarts: 2014, p95: 200 },
    { locale: 'ar', mode: 'semantic', requests: 1, errors: 1, empty: 0, fallbacks: 0, restarts: 0, p95: null },
  ]);
  assert.doesNotMatch(JSON.stringify([rows, result]), /PRIVATE/);
  t.mock.timers.tick(3600000);
  await monitor.close();
  t.mock.timers.tick(3600000);
  assert.equal(cleanups, 2);
});

test('corrupt storage and heartbeat failures are isolated from search and private diagnostics stay hidden', async () => {
  let row;
  const { monitor, search } = await monitoredHost(async (sql, parameters) => {
    if (sql.startsWith('insert into discovery_sync.worker_heartbeats')) throw new Error('PRIVATE');
    if (sql.includes('insert into discovery_sync.search_metrics')) [row] = JSON.parse(parameters[1]);
    return { rows: sql.startsWith('select locale, mode, requests') ? [{ ...row, requests: 42, detail: 'PRIVATE' }] : [] };
  });
  await monitor.heartbeat('vector');
  await search('hybrid');
  assert.equal(await monitor.read(), null);
  assert.equal((await search('lexical')).body.meta.total, 0);
  await monitor.close();
});

test('disabled hosts never touch a monitoring database or expose the aggregate report', async () => {
  const sync = plugin.services.publicationSync({ strapi: {} });
  const controller = plugin.controllers.discovery({ strapi: { plugin: () => ({ service: () => sync }) } });
  const ctx = { method: 'GET', state: { user: { id: 8 } }, set() {}, query: {} };
  await controller.health(ctx);
  assert.deepEqual(ctx.body, { enabled: false });
});
