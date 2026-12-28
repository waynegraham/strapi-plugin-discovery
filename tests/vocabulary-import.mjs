import assert from 'node:assert/strict';
import { login } from './access.mjs';

const uid = 'api::search-term-group.search-term-group';
const file = { format: 'csv', content: [
  'label,text,behavior', 'Sheets,Folio,equivalent', 'Sheets,Sheet,equivalent',
  'Pens,Pen,equivalent', 'Pens,قلم,equivalent', 'Other,One,equivalent', 'Other,Two,ambiguous',
].join('\n') };

export async function testVocabularyImport(app, origin, admin) {
  const documents = app.documents(uid);
  const query = { status: 'draft', fields: ['label', 'publishedAt'], populate: { terms: { fields: ['text'] } },
    sort: 'documentId:asc' };
  const before = await documents.findMany(query);
  async function request(action, data, who = admin) {
    const response = await fetch(origin + '/discovery/vocabulary/import/' + action, {
      method: 'POST', headers: { Authorization: 'Bearer ' + who, 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    const body = await response.json();
    assert.doesNotMatch(JSON.stringify(body), /PRIVATE|127\.0\.0\.1|termsSummary|admin:/);
    return { status: response.status, body };
  }
  const preview = await request('preview', file);
  assert.equal(preview.status, 200);
  assert.deepEqual(preview.body.groups.map(g => g.reason), ['conflict', 'ready', 'mixed']);
  const create = { ...file, digest: preview.body.digest, confirm: true };
  const grants = ['view', 'edit'].map(action => ({ action: 'plugin::discovery.' + action }));
  const permission = (action, fields = ['label', 'terms.text']) => ({
    action: 'plugin::content-manager.explorer.' + action, subject: uid, properties: { fields },
  });
  // These callers pass both Discovery policies. Check missing or incomplete
  // Content Manager access directly on both routes.
  for (const permissions of [[permission('read')], [permission('create')], [permission('read'), permission('create', ['label'])]]) {
    const role = await app.admin.services.role.create({ name: 'Group importer ' + permissions[0].action.split('.').pop() + permissions.length });
    await app.admin.services.role.assignPermissions(role.id, [...grants, ...permissions]);
    const token = await login(app, origin, role);
    assert.equal((await request('preview', file, token)).status, 403);
    assert.equal((await request('drafts', create, token)).status, 403);
  }
  assert.equal((await request('drafts', { ...create, publish: true })).status, 400);
  assert.deepEqual(await documents.findMany(query), before);

  // Change only a draft between steps. The entire batch needs another review.
  await documents.create({ status: 'draft', data: { label: 'PRIVATE', terms: [{ text: 'Ink' }, { text: 'حبر' }] } });
  assert.equal((await request('drafts', create)).status, 409);
  const prior = await documents.findMany(query);
  create.digest = (await request('preview', file)).body.digest;
  const results = await Promise.all([request('drafts', create), request('drafts', create)]);
  assert.deepEqual(results.map(r => r.status).sort(), [200, 409]);
  assert.deepEqual(results.find(r => r.status === 200).body, { created: 1 });
  const after = await documents.findMany(query);
  assert.deepEqual(after.filter(row => row.label !== 'Pens'), prior);
  const added = after.filter(row => row.label === 'Pens');
  assert.equal(added.length, 1);
  assert.equal(added[0].publishedAt, null);
  assert.deepEqual(added[0].terms.map(term => term.text), ['Pen', 'قلم']);
  assert.equal((await request('preview', file)).body.groups[1].reason, 'existing');

  // A host hook can reject a later group. Check the earlier create rolled back.
  const batch = { format: 'csv', content: [
    'label,text,behavior', 'First,ABC,equivalent', 'First,DEF,equivalent',
    'Second,GHI,equivalent', 'Second,JKL,equivalent',
  ].join('\n') };
  const { digest, ready } = (await request('preview', batch)).body;
  assert.equal(ready, 2);
  const removeHook = app.documents.use(async ({ uid: model, action, params }, next) => {
    if (model === uid && action === 'create' && params.data.label === 'Second') throw new Error('PRIVATE');
    return next();
  });
  try {
    assert.equal((await request('drafts', { ...batch, digest, confirm: true })).status, 503);
    assert.deepEqual(await documents.findMany(query), after);
  } finally { removeHook(); }
}
