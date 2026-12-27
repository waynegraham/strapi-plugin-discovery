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
