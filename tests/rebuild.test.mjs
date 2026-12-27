import assert from 'node:assert/strict';
import test from 'node:test';
import plugin from 'strapi-plugin-discovery/strapi-server';
import { operate } from '../worker/operations.mts';

test('rebuild and resume stop at ready and require a separate activation decision', async () => {
  const calls = [];
  const sync = {
    begin: async tag => calls.push(['begin', tag]),
    step: async tag => {
      calls.push(['step', tag]);
      return { ready: calls.length >= 3, epoch: 4 };
    },
    switchRelease: async decision => calls.push(decision),
  };
  assert.deepEqual(await operate(sync, ['rebuild', 'g8']), { generation: 'g8', ready: true, epoch: 4 });
  await operate(sync, ['resume', 'g8']);
  assert.deepEqual(calls, [['begin', 'g8'], ['step', 'g8'], ['step', 'g8'], ['step', 'g8']]);
  await operate(sync, ['activate', 'g8', '4', 'editor', 'checked sample']);
  assert.deepEqual(calls.at(-1), {
    operation: 'activate', generation: 'g8', epoch: 4, actor: 'editor', reason: 'checked sample',
  });
  await operate(sync, ['recover', 'g8', '4', 'operator', 'Isolated restore']);
  assert.deepEqual(calls.at(-1), {
    operation: 'recover', generation: 'g8', epoch: 4, actor: 'operator', reason: 'Isolated restore',
  });
  for (const args of [['recover', 'g8', '4', 'operator'], ['recover', 'g8', '0', 'operator', 'reason'],
    ['resume'], ['release', 'g8'], ['rebuild', 'g8', 'extra'],
    ['rollback', 'g8', '4', 'editor'], ['activate', 'g8', '4.0', 'editor', 'reason']])
    await assert.rejects(operate(sync, args), /Invalid Discovery operator command/);
});

test('invalid generation names, stale input shapes and missing audit fields fail before engine access', async () => {
  const service = plugin.services.publicationSync({ strapi: {
    db: { connection: { client: { dialect: 'postgresql' }, transaction: fn => fn({ raw: async () => {} }) } },
    plugin: () => ({ service: () => ({ read: async () => null }) }),
    documents: { use: () => {} },
  } });
  await service.enable({ prefix: 'discovery-sample', generation: 'g1' });
  const decision = { operation: 'activate', generation: 'g2', epoch: 1, actor: 'a', reason: 'r' };
  for (const bad of ['*', 'g2,g3', 'g0', 'g1/other', 'g01', 'g2-release', 'g12345678901234567']) {
    await assert.rejects(service.begin(bad), { name: 'ZodError' });
    await assert.rejects(service.step(bad), { name: 'ZodError' });
    await assert.rejects(service.switchRelease({ ...decision, generation: bad }), { name: 'ZodError' });
  }
  for (const invalid of [{ actor: ' ' }, { reason: '' }, { operation: 'force' }, { epoch: 0 },
    { epoch: '1' }, { alias: 'foreign' }, { index: '*' }])
    await assert.rejects(service.switchRelease({ ...decision, ...invalid }), { name: 'ZodError' });
});
