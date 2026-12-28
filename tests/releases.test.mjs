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

const boosts = { exactTitle: 10, title: 8, subject: 5, institution: 4, description: 2 };
const ranking = { mode: 'lexical', boosts, language: 'auto', candidateLimit: 100,
  fusion: { preset: 'balanced', lexical: 0.6, semantic: 0.4 } };

test('revision imports reject unknown providers, paths, unsafe labels and extra keys before persistence', async () => {
  const saved = [];
  const post = controller({ hasReleases: () => true, revisions: { save: (...args) => saved.push(args) } });
  const input = { parent: randomUUID(), epoch: 1, config };
  for (const change of [
    { rankedProfiles: ['draft'] }, { rankedProfiles: ['semantic','semantic'] }, { schemaVersion: 3 }, { profile: 'remote' }, { provider: 'other' }, { credentials: {} },
    { endpoint: 'https://host.invalid' }, { query: { match_all: {} } }, { snippetLength: 39 },
    { snippetLength: 501 }, { facets: Array(6).fill(config.facets[0]) },
    ...[{ en: '<b>label</b>' }, { en: 'http://localhost' }, { ar: ' ' }, { key: 'notes' }, { secret: 1 }]
      .map(overrides => ({ facets: [{ ...config.facets[0], ...overrides }, ...config.facets.slice(1)] })),
  ]) assert.equal((await post('save', { ...input, config: { ...config, ...change } })).status, 400);
  await post('save', input);
  assert.deepEqual(saved, [[input, 'admin:42']]);
});

test('profile imports enforce finite boosts, integer K and exact preset totals', async () => {
  const saved = [];
  const post = controller({ hasReleases: () => true, revisions: { save: value => saved.push(value) } });
  const send = changes => post('save', { parent: randomUUID(), epoch: 1,
    config: { ...config, ranking: { ...ranking, ...changes } } });
  for (const invalid of [
    ...[NaN, Infinity, -1, 0, 20.01, '8'].map(title => ({ boosts: { ...boosts, title } })),
    { boosts: { ...boosts, creator: 7 } }, { boosts: { title: 8 } }, { mode: 'semantic' },
    ...[0, 1.5, 501, '1'].map(candidateLimit => ({ candidateLimit })),
    ...[['precise', 0.6, 0.4], ['other', 0.5, 0.5], ['custom', 0.2, 0.7], ['custom', -0.1, 1.1]]
      .map(([preset, lexical, semantic]) => ({ fusion: { preset, lexical, semantic } })),
  ]) assert.equal((await send(invalid)).status, 400);
  assert.equal(saved.length, 0);
  for (const [preset, lexical, semantic] of [['precise', 0.85, 0.15], ['balanced', 0.6, 0.4],
    ['discovery', 0.35, 0.65], ['custom', 0.42, 0.58]]) await send({ fusion: { preset, lexical, semantic } });
  assert.equal(saved.length, 4);
});

test('authority overrides are sparse, strict and stable across JSONB key reordering', async () => {
  const saved = [];
  const post = controller({ hasReleases: () => true, revisions: { save: value => saved.push(value.config.ranking) } });
  const send = changes => post('save', { parent: randomUUID(), epoch: 1,
    config: { ...config, ranking: { ...ranking, ...changes } } });
  for (const overrides of [
    null, [], 1, { title: 8 }, { subject: 5 }, { theme: 1, notes: 2 }, { ['__proto__']: 4 },
    ...[0, 0.09, 20.01, Infinity, NaN, '7', null, {}].map(creator => ({ creator })),
  ]) assert.equal((await send({ overrides })).status, 400);
  assert.equal(saved.length, 0);
  await send({});
  assert.equal(JSON.stringify(saved[0]), JSON.stringify(ranking));
  await send({ overrides: { creator: 7 } });
  assert.deepEqual(saved[1], { ...ranking, overrides: { creator: 7 } });
  const all = { theme: 0.1, material: 1, workType: 20, institution: 5, gallery: 6, edition: 7, creator: 8, origin: 9 };
  await send({ overrides: all });
  await send({ overrides: Object.fromEntries(Object.entries(all).reverse()) });
  assert.deepEqual(saved[2].overrides, all);
  assert.equal(JSON.stringify(saved[2]), JSON.stringify(saved[3]));
});

test('publishing requires explicit parent, epoch and reason and takes actor only from Strapi', async () => {
  const calls = [];
  const post = controller({ hasReleases: () => true, publish: (...args) => calls.push(args) });
  const input = { parent: randomUUID(), revision: randomUUID(), epoch: 1, reason: 'Reviewed' };
  for (const change of [{ parent: undefined }, { epoch: '1' }, { actor: 'other' }, { reason: '  ' },
    { alias: '*' }, { generation: 'g1,g2' }, { revision: 'unknown' }])
    assert.equal((await post('publish', { ...input, ...change })).status, 400);
  assert.equal((await post('publish', input, { force: 'yes' })).status, 400);
  await post('publish', input);
  assert.deepEqual(calls, [[input, 'admin:42']]);
});

test('release failures are sanitized and the disabled viewer cannot submit changes', async () => {
  const post = controller({ hasReleases: () => true, step: () => { throw new Error('PRIVATE'); } });
  const error = await post('step', { generation: 'g1' });
  assert.equal(error.status, 503);
  assert.doesNotMatch(JSON.stringify(error.body), /PRIVATE/);
  assert.equal((await controller({ hasReleases: () => false })('submit', { revision: randomUUID() })).status, 404);
});
