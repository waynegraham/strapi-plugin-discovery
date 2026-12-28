import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { login } from './access.mjs';

// Only the synchronized disposable host has this prefix and these schemas.
export async function withAuthorities(app, run) {
  const plugin = app.plugin('discovery');
  const { index, epoch, revisionId } = await plugin.service('publicationSync').release();
  assert.match(process.env.DISCOVERY_TEST_INDEX, /^discovery-[0-9a-f]{16}-smoke$/);
  assert.ok(index.startsWith(process.env.DISCOVERY_TEST_INDEX + '-works-v1-'));
  const client = plugin.service('connection').indexingClient();
  const institutions = app.documents('api::institution.institution');
  const works = app.documents('api::work.work');
  const created = [];
  const indexed = new Set();
  async function create(service, data, status = 'published') {
    const { documentId } = await service.create({ status, data });
    created.push({ service, documentId });
    return documentId;
  }
  async function refresh(id) {
    const record = await plugin.service('workProjection').read(id);
    await client.index({ index, id: record._id, body: record._source, refresh: true });
    indexed.add(record._id);
  }
  const label = { en: 'Museum of Glass', ar: 'متحف الزجاج' };
  try {
    const pairs = [];
    for (const i of [1, 2]) {
      const documentId = await create(institutions, { nameEn: label.en, nameAr: label.ar });
      const work = await create(works, { institution: documentId, titleEn: 'PRIVATE Work', titleAr: 'زجاج',
        iabCode: 'D28-' + i, reviewNotes: 'PRIVATE note' });
      await refresh(work);
      pairs.push({ documentId, work });
    }
    await institutions.update({ documentId: pairs[0].documentId, data: { nameEn: 'PRIVATE draft' } });
    const unlinked = await create(institutions, { nameEn: 'PRIVATE unlinked' });
    const draft = await create(institutions, { nameEn: 'PRIVATE unpublished' }, 'draft');
    await run({ pairs, label, institutions, works, refresh, unlinked, draft, release: 'r' + epoch, parent: revisionId, epoch });
  } finally {
    for (const id of indexed) await client.delete({ index, id, refresh: true });
    for (const { service, documentId } of created.reverse()) await service.delete({ documentId });
  }
}

export async function testAuthority(app, origin, admin) {
  // Leave the main editor's request budget intact for the other smoke checks.
  const role = await app.admin.services.role.create({ name: 'D28 vocabulary editor' });
  await app.admin.services.role.assignPermissions(role.id,
    ['view', 'edit'].map(key => ({ action: 'plugin::discovery.' + key })));
  const token = await login(app, origin, role);
  async function post(path, body, expected = 200, user = token) {
    const response = await fetch(origin + '/discovery/vocabulary/' + path, {
      method: 'POST', headers: { Authorization: 'Bearer ' + user, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const text = await response.text();
    assert.equal(response.status, expected, text.slice(0, 200));
    assert.match(response.headers.get('cache-control'), /no-store/);
    assert.doesNotMatch(text, /PRIVATE|127\.0\.0\.1|_source|_index|reviewNotes|D28-1/);
    return JSON.parse(text);
  }
  await withAuthorities(app, async ({ pairs, label, works, refresh, institutions, unlinked, draft, release, epoch, parent }) => {
    const [a, b] = pairs;
    const request = { scope: 'institution', locale: 'ar', query: 'متحف الزجاج', release };
    const lookup = query => post('authorities', { ...request, query });
    const options = pairs.map(({ documentId }) => ({ documentId, label })).sort((a, b) => a.documentId < b.documentId ? -1 : 1);
    assert.deepEqual(await post('authorities', request), { options, more: false });
    assert.deepEqual(await lookup('GLASS'), { options, more: false });
    for (const query of [unlinked, draft, a.work, 'D28-1', 'PRIVATE', 'i1'])
      assert.deepEqual((await lookup(query)).options, []);
    await post('authorities', { ...request, scope: 'work' }, 400, admin);
    await post('authorities', { ...request, release: 'r99999' }, 409);
    const alias = { id: randomUUID(), from: 'Old museum', to: a.documentId, type: 'alias', scope: 'institution',
      direction: 'forward', note: 'Historic label', approved: true, language: 'en', weight: 0.7 };
    const preview = { release, query: alias.from, rules: [alias] };
    assert.equal((await post('preview', preview)).additions[0].to, a.documentId);
    const rules = [{ ...alias, type: 'historical', scope: 'theme' }];
    assert.equal((await post('drafts', { parent, epoch, rules }, 400)).error.code, 'vocabulary_authority');
    await works.update({ documentId: a.work, status: 'published', data: { titleAr: null } });
    assert.deepEqual((await lookup(a.documentId)).options, []);
    await refresh(a.work);
    assert.deepEqual((await lookup(a.documentId)).options, [{ documentId: a.documentId, label: { en: label.en } }]);
    assert.deepEqual((await lookup(request.query)).options, [{ documentId: b.documentId, label }]);
    await institutions.unpublish({ documentId: a.documentId });
    assert.deepEqual((await lookup(a.documentId)).options, []);
    assert.equal((await post('preview', preview, 400)).error.code, 'vocabulary_authority');
    await works.unpublish({ documentId: b.work });
    assert.deepEqual((await lookup('glass')).options, []);
  });
  console.log('D28 published authority collisions, scope, stale hits and locale withdrawal passed');
}
