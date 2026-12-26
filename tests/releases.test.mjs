import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import plugin from 'strapi-plugin-discovery/strapi-server';

function controller(service) {
  const actions = plugin.controllers.releases({ strapi: { plugin: () => ({ service: () => service }) } });
  return async (action, body, query = {}) => {
    const ctx = { state: { user: { id: 42 } }, method: 'POST', request: { body }, set() {}, query };
    await actions[action](ctx);
    return ctx;
  };
}

const config = {
  schemaVersion: 1, provider: 'opensearch', profile: 'work-bm25-v1', mappingHash: 'a'.repeat(64),
  codec: 'default', snippetLength: 200,
  facets: ['themeIds', 'galleryIds', 'institutionIds', 'materialIds', 'editionIds', 'workTypeIds']
    .map(key => ({ key, en: 'Name', ar: 'الاسم' })),
};

test('revision imports reject unknown providers, paths, unsafe labels and extra keys before persistence', async () => {
  const saved = [];
  const post = controller({ enabled: () => true, revisions: { save: (...args) => saved.push(args) } });
  const input = { parent: randomUUID(), epoch: 1, config };
  for (const change of [
    { schemaVersion: 3 }, { profile: 'remote' }, { provider: 'other' }, { credentials: {} },
    { endpoint: 'https://host.invalid' }, { query: { match_all: {} } }, { snippetLength: 39 },
    { snippetLength: 501 }, { facets: Array(6).fill(config.facets[0]) },
    ...[{ en: '<b>label</b>' }, { en: 'http://localhost' }, { ar: ' ' }, { key: 'notes' }, { secret: 1 }]
      .map(overrides => ({ facets: [{ ...config.facets[0], ...overrides }, ...config.facets.slice(1)] })),
  ]) assert.equal((await post('save', { ...input, config: { ...config, ...change } })).status, 400);
  await post('save', input);
  assert.deepEqual(saved, [[input, 'admin:42']]);
});

test('publishing requires explicit parent, epoch and reason and takes actor only from Strapi', async () => {
  const calls = [];
  const post = controller({ enabled: () => true, publish: (...args) => calls.push(args) });
  const input = { parent: randomUUID(), revision: randomUUID(), epoch: 1, reason: 'Reviewed' };
  for (const change of [{ parent: undefined }, { epoch: '1' }, { actor: 'other' }, { reason: '  ' },
    { alias: '*' }, { generation: 'g1,g2' }, { revision: 'unknown' }])
    assert.equal((await post('publish', { ...input, ...change })).status, 400);
  assert.equal((await post('publish', input, { force: 'yes' })).status, 400);
  await post('publish', input);
  assert.deepEqual(calls, [[input, 'admin:42']]);
});

test('release failures are sanitized and the disabled viewer cannot submit changes', async () => {
  const post = controller({ enabled: () => true, step: () => { throw new Error('PRIVATE'); } });
  const error = await post('step', { generation: 'g1' });
  assert.equal(error.status, 503);
  assert.doesNotMatch(JSON.stringify(error.body), /PRIVATE/);
  assert.equal((await controller({ enabled: () => false })('submit', { revision: randomUUID() })).status, 404);
});
