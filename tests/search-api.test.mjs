import test from 'node:test';
import assert from 'node:assert/strict';
import plugin from 'strapi-plugin-discovery/strapi-server';

function api(matches) {
  const catalog = { search: async () => ({ matches, release: 'r1', local: false }) };
  const strapi = { plugin: () => ({
    service: key => key === 'catalogSearch' ? catalog : { enabled: () => true },
  }) };
  const controller = plugin.controllers.discovery({ strapi });
  return async request => {
    const ctx = { request: { body: request }, ip: 'local', set: () => {}, query: {} };
    await controller.search(ctx);
    return ctx;
  };
}

const record = (documentId, title, authorities = []) => ({
  score: 28, source: { documentId, title, identifier: 'TEST-' + documentId, authorities },
});

test('facets cover the full result set, each Work once, with the published label language', async () => {
  const shared = { kind: 'theme', documentId: 't', label: { en: 'Ink' } };
  const search = api([
    record('w1', { en: 'Book' }, [shared, shared]),
    record('w2', { ar: 'كتاب' }, [{ ...shared, label: { ar: 'حبر' } }]),
    record('w3', { en: 'Glass' }, [{ kind: 'institution', documentId: 'm', label: { en: 'Museum' } }]),
  ]);
  const { body } = await search({ query: '', locale: 'ar', pageSize: 1, facets: ['themeIds', 'institutionIds'] });
  assert.equal(body.meta.total, 3);
  assert.equal(body.items.length, 1);
  assert.equal(body.items[0].locale, 'en');
  assert.equal(body.items[0].score, undefined);
  assert.deepEqual(body.facets, {
    themeIds: [{ id: 't', label: 'حبر', locale: 'ar', count: 2 }],
    institutionIds: [{ id: 'm', label: 'Museum', locale: 'en', count: 1 }],
  });
});

test('page token rejects changed ordering, locale and filters, duplicate facets and unknown profile fail', async () => {
  const matches = [record('w1', { en: 'One' }), record('w2', { en: 'Two' })];
  const search = api(matches);
  const request = { query: '', locale: 'en', pageSize: 1 };
  const { body } = await search(request);
  const page = { ...request, page: 2, snapshot: body.meta.snapshot };
  assert.equal((await search(page)).body.items[0].documentId, 'w2');
  assert.equal((await search({ ...page, locale: 'ar' })).status, 409);
  assert.equal((await search({ ...page, filters: { themeIds: ['t'] } })).status, 409);
  matches.reverse();
  assert.equal((await search(page)).status, 409);
  assert.equal((await search({ ...request, facets: ['themeIds', 'themeIds'] })).status, 400);
  assert.equal((await search({ ...request, profile: 'draft' })).status, 400);
});
