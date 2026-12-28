import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { testVocabularyImport } from './vocabulary-import.mjs';

export async function testVocabulary(app, origin, client, admin, search) {
  const plugin = app.plugin('discovery');
  const sync = plugin.service('publicationSync');
  const workSearch = plugin.service('workSearch');
  const active = await sync.release();
  async function api(path, body, expected = 200) {
    const response = await fetch(origin + '/discovery/' + path, {
      method: body ? 'POST' : 'GET', headers: { Authorization: 'Bearer ' + admin, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await response.json();
    assert.equal(response.status, expected, path + ' ' + JSON.stringify(data).slice(0, 180));
    assert.doesNotMatch(JSON.stringify(data), /PRIVATE|127\.0\.0\.1|termsSummary/);
    return data;
  }
  const info = await api('vocabulary');
  assert.equal(info.canImport, true);
  assert.equal(info.canCreateGroups, true);
  const { parent, epoch, release } = info;
  const groups = app.documents('api::search-term-group.search-term-group');
  const terms = ['Folio', 'ورقة', 'Leaf'].map(text => ({ text }));
  const { documentId } = await groups.create({ status: 'published', data: { label: 'Pages', terms } });
  await groups.update({ documentId, data: { label: 'PRIVATE' } });
  await groups.create({ data: { label: 'PRIVATE', terms } });
  const imported = await api('vocabulary/groups');
  assert.deepEqual(imported.groups, [{ id: documentId, label: 'Pages', terms: terms.map(t => t.text) }]);
  await testVocabularyImport(app, origin, admin);
  assert.deepEqual(await api('vocabulary/groups'), imported);

  const institutions = app.documents('api::institution.institution');
  const works = app.documents('api::work.work');
  const create = async (code, titleEn) => {
    const { documentId: institution } = await institutions.create({ status: 'published', data: { nameEn: 'Shared name' } });
    const { documentId: id } = await works.create({ status: 'published', data: {
      iabCode: code, titleEn, institution, descriptionEn: 'Drawing', titleAr: 'رسم',
    } });
    const record = await plugin.service('workProjection').read(id);
    await client.index({ index: active.index, id: record._id, body: record._source, refresh: true });
    return { id, institution };
  };
  const a = await create('VOC-1', 'Persian Folio');
  const b = await create('VOC-2', 'Record');
  const rule = (from, to, extra = {}) => ({
    id: randomUUID(), from, to, type: 'equivalent', scope: 'title', language: 'en', direction: 'forward',
    note: 'Reviewer note', weight: 0.5, approved: true, ...extra,
  });
  const rules = [
    rule('Archive name', a.institution, { type: 'historical', scope: 'institution' }),
    rule('Folio', 'Record'), rule('Codex', 'Folio'), rule('Sketch', 'Drawing'),
    rule('خام', 'Folio', { language: 'ar', approved: false }),
    rule('VOC-2', 'Folio'),
  ];
  const save = { parent, epoch, rules, importDigest: imported.digest };
  const preview = { release, query: 'Persian ورقة', rules, importDigest: imported.digest };
  const additions = (await api('vocabulary/preview', preview)).additions;
  assert.deepEqual(additions.map(a => a.to), ['Folio', 'Leaf']);
  assert.equal(additions[0].weight, 0.7);
  await api('vocabulary/drafts', { ...save, importDigest: '0'.repeat(64) }, 409);
  await api('vocabulary/drafts', { ...save, groups: [] }, 400);
  await api('vocabulary/drafts', { ...save, rules: [{ ...rules[0], reviewer: 'admin:2' }] }, 400);
  assert.equal((await api('vocabulary/preview', { ...preview, rules: [...rules, rule('Record', 'Leaf')] }, 400))
    .error.code, 'vocabulary_cycle');
  const draft = await api('vocabulary/drafts', save);
  const lab = await api('lab/compare', { selection: { ...draft, locale: 'en' },
    corpusVersion: 'voc-v1', querySetVersion: 'rules-v1',
    example: { id: 'leaf', family: 'leaf', query: 'Leaf', language: 'en', task: 'names', split: 'dev' } });
  assert.deepEqual(lab.active.items, []);
  assert.equal(lab.draft.items[0].documentId, a.id);
  assert.ok(lab.draft.items[0].signals.some(s => s.term === 'Folio' && s.ruleId === documentId));
  assert.doesNotMatch(JSON.stringify(lab), /Reviewer note|admin:/);
  const saved = await sync.revisions.read(draft.revision);
  assert.match(saved.config.vocabulary.rules[0].reviewer, /^admin:\d+$/);
  assert.equal(saved.config.vocabulary.rules[4].reviewer, null);
  await api('revisions', { parent, epoch, config: saved.config }, 409);
  await groups.unpublish({ documentId });
  assert.deepEqual((await api('vocabulary/groups')).groups, []);
  const reopened = await api('vocabulary?revision=' + draft.revision);
  assert.deepEqual(reopened.vocabulary.groups, imported.groups);
  assert.deepEqual(reopened.activeGroups, [], 'A saved draft is separate from the active vocabulary');
  assert.equal((await api('revisions/submit', draft)).impact, 'query');

  const query = async (query, filters = {}) => (await workSearch.search({ query, filters })).items;
  const check = async (text, expected, filters) => assert.deepEqual((await query(text, filters)).map(i => i.documentId), expected, text);
  const judgments = ['ورقة', 'Leaf', 'Persian ورقة'];
  for (const text of judgments) await check(text, []);
  await api('releases/publish', { ...draft, parent, epoch, reason: 'Test query rules' });
  assert.equal((await sync.release()).generation, active.generation);
  for (const text of judgments) await check(text, [a.id]);
  await check('Codex', [a.id]);
  await check('Sketch', []);
  await check('خام', []);
  await check('Archive name', [a.id]);
  await check('Archive name', [], { institutionIds: [b.institution] });
  await check('VOC-2', [b.id]);
  await check('unrelated Leaf', []);
  const scores = await query('Folio');
  assert.deepEqual(scores.map(i => i.documentId), [a.id, b.id]);
  const publicResult = await search({ query: 'Leaf' });
  assert.deepEqual(publicResult.items.map(i => i.documentId), [a.id]);
  assert.doesNotMatch(JSON.stringify(publicResult), /reviewer|admin:|Archive name|Reviewer note|vocabulary/i);
  console.log('D14 vocabulary-fixture-v1, work-bm25-v1 + vocabulary-v1. Arabic, English, mixed known item each absent -> rank 1. Folio scores', scores.map(i => i.score));
  await api('releases/rollback', { parent: draft.revision, epoch: epoch + 1, generation: active.generation,
    reason: 'Restore baseline vocabulary' });
  await check('Leaf', []);
  await api('vocabulary/preview', preview, 409);
  console.log('D14 published snapshot, strict drafts, reviewer, scope, one hop, original scores, identifiers and rollback passed');
}
