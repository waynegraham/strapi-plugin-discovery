import assert from 'node:assert/strict';
import test from 'node:test';
import plugin from 'strapi-plugin-discovery/strapi-server';
import { operate } from '../worker/operations.mts';

test('operator commands reject missing and extra arguments, invalid versions and overlapping scans', async () => {
  const sync = { reconcile: async () => null };
  await assert.rejects(operate(sync, ['reconcile']), /already running/);
  const retry = ['retry', 'discovery-pilot-works-v1-g1', 'api::work.work', 'w1'];
  for (const args of [[], ['other'], ['quarantine', 'extra'], ['reconcile', '*'], retry,
    [...retry, '0'], [...retry, '1e3'], [...retry, '1', 'extra']])
    await assert.rejects(operate(sync, args), /Invalid Discovery operator command/);
});

test('quarantine replay cannot change generation, authority type or payload', async () => {
  const strapi = {
    db: { connection: {
      client: { dialect: 'postgresql' },
      transaction: fn => fn({ raw: async () => {} }),
    } },
    plugin: () => ({ service: () => ({ read: async () => null }) }),
    documents: { use: () => {} },
  };
  const service = plugin.services.publicationSync({ strapi });
  const target = { prefix: 'discovery-pilot', generation: 'g1' };
  await assert.rejects(service.enable({ ...target, nativeUid: 'api::theme.theme' }), /separate collection/);
  await service.enable(target);
  const current = { generation: service.target(), uid: 'api::work.work', documentId: 'w1', version: 3 };
  for (const bad of [{ uid: 'api::theme.theme' }, { generation: 'discovery-pilot-works-v1-g2' },
    { documentId: '*' }, { title: 'PRIVATE' }, { version: 0 }])
    await assert.rejects(service.retry({ ...current, ...bad }), { message: 'Invalid Discovery job' });
});
