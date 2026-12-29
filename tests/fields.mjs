import assert from 'node:assert/strict';
import { login } from './access.mjs';

export async function testFields(app, origin, client, admin, search, playground) {
  const plugin = app.plugin('discovery');
  const sync = plugin.service('publicationSync');
  const target = await sync.release();
  const operator = await login(app, origin, await app.db.query('admin::role').findOne({ where: { code: 'strapi-super-admin' } }));
  async function api(path, body, expected = 200) {
    const response = await fetch(origin + '/discovery/' + path, {
      method: body ? 'POST' : 'GET', headers: { Authorization: 'Bearer ' + (path.startsWith('fields/sources') ? operator : admin), 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const value = await response.json();
    assert.equal(response.status, expected, path + ' ' + JSON.stringify(value).slice(0, 200));
    assert.doesNotMatch(JSON.stringify(value), /reviewNotes|PRIVATE|_index|127\.0\.0\.1/);
    return value;
  }
  const config = async () => (await fetch(origin + '/api/discovery/config')).json();
  const initial = await config();
  const info = await api('fields');
  const shown = fields => fields.filter(f => f.visible).map(f => f.key);
  assert.deepEqual(shown(info.facets), ['institutionIds', 'themeIds', 'year'], JSON.stringify(info.paths));
  assert.ok(info.sources.some(s => s.path === 'agentCredits.agent' && s.sibling?.name === 'agent_role'), JSON.stringify(info.sources));
  const fields = info.facets.reverse();
  const term = fields.find(f => f.key === 'institutionIds');
  Object.assign(term, { en: 'Collection', ar: 'المجموعة', limit: 1, fallback: 'id' });
  fields.find(f => f.key === 'themeIds').visible = false;
  Object.assign(fields[0], { min: 1300, max: 1520 });
  const save = { ...info.draft, config: { ...info.draft.config, facets: fields } };
  const preview = { locale: 'ar', release: info.release, facets: fields };
  for (const invalid of [{ limit: 0 }, { limit: 101 }, { key: 'reviewNotes' }, { path: 'titleEn' }, { kind: 'range' }]) {
    const facets = fields.map(f => f === term ? { ...f, ...invalid } : f);
    await api('fields/preview', { ...preview, facets }, 400);
    await api('revisions', { ...save, config: { ...save.config, facets } }, 400);
  }
  await api('fields/preview', { ...preview, facets: [{ ...fields[0], max: 900 }, ...fields.slice(1)] }, 400);
  const gallery = fields.find(f => f.key === 'galleryIds');
  gallery.visible = true;
  assert.equal((await api('revisions', save, 409)).error.field.problemPath, 'gallery');
  gallery.visible = false;

  const uid = 'api::work.work';
  const published = { status: 'published' };
  const link = async (type, data) => (await app.documents('api::' + type + '.' + type).create({ ...published, data })).documentId;
  const creator = await link('agent', { nameEn: 'Mary', nameAr: 'مريم' });
  const editor = await link('agent', { nameEn: 'Other editor' });
  const role = await link('agent-role', { labelEn: 'Creator' });
  const other = await link('agent-role', { labelEn: 'Editor' });
  const ids = [];
  for (let i = 0; i < 2; i++) {
    const institution = await app.documents('api::institution.institution').create({
      ...published, data: { nameEn: 'Library ' + i },
    });
    const { documentId } = await app.documents(uid).create({ ...published, data: {
      iabCode: 'D12-' + i, titleEn: 'Library work', institution: institution.documentId,
      earliestDate: 1250, latestDate: 1550, originEn: i ? 'Cairo' : 'Tunis', originAr: i ? 'القاهرة' : 'تونس',
      titleAr: i ? null : 'المكتبة', agentCredits: i ? [] : [
        { agent: creator, agent_role: role }, { agent: editor, agent_role: other },
      ],
    } });
    ids.push(documentId);
    const record = await plugin.service('workProjection').read(documentId);
    await client.index({ index: target.index, id: record._id, body: record._source, refresh: true });
  }
  const sample = await api('fields/preview', preview);
  assert.deepEqual(sample.groups.map(g => g.key), ['year', 'institutionIds']);
  assert.deepEqual(sample.groups[0], { key: 'year', from: 1300, to: 1520 });
  const options = sample.groups[1].options;
  assert.equal(options.length, 1);
  assert.equal(options[0].label, options[0].id);
  const place = { kind: 'term', key: 'custom_place', en: 'Place', ar: 'المكان', visible: true, fallback: 'sibling',
    limit: 10, sort: 'label', control: 'searchable', binding: { path: 'originEn', en: 'originEn', ar: 'originAr' } };
  const artist = { ...place, key: 'custom_creator', en: 'Creator', ar: 'المبدع', binding: {
    path: 'agentCredits.agent', target: 'api::agent.agent', en: 'nameEn', ar: 'nameAr',
    where: { field: 'agent_role.labelEn', equals: 'Creator' },
  } };
  fields.push(place, artist);
  const inventory = await api('fields/sources');
  const find = (data, path) => data.choices.find(row => row.path === path);
  assert.equal(find(inventory, 'titleEn'), undefined);
  assert.ok(inventory.eligible.some(row => row.path === 'titleEn'));
  const approval = { version: inventory.version, action: 'approve', binding: artist.binding };
  await api('fields/sources', { ...approval, binding: { ...artist.binding, en: 'reviewNotes' } }, 409);
  await api('fields/sources/preview', { release: info.release, binding: { ...artist.binding, path: 'reviewNotes' } }, 409);
  const sampleNames = await api('fields/sources/preview', { release: info.release, binding: artist.binding });
  assert.equal(sampleNames.ar[0].label, 'مريم');
  assert.equal(sampleNames.en[0].label, 'Mary');
  const limited = await api('fields/sources', approval);
  await api('fields/sources', approval, 409);
  assert.deepEqual(find(limited, artist.binding.path).fixed, artist.binding);
  const bypass = fields.map(f => f !== artist ? f : { ...artist, binding: { ...artist.binding, where: undefined } });
  const refused = await api('fields/preview', { ...preview, facets: bypass }, 409);
  assert.equal(refused.error.field.issue, 'approval');
  await api('revisions', { ...save, config: { ...save.config, facets: bypass } }, 409);
  const reset = await api('fields/sources', { action: 'default', version: limited.version, path: artist.binding.path });
  assert.equal(find(reset, artist.binding.path).fixed, undefined);
  const edited = await api('fields/preview', preview);
  assert.deepEqual(edited.groups.at(-1).options, [{ id: creator, label: 'مريم', count: 1, locale: 'ar' }]);
  const places = edited.groups.at(-2).options;
  assert.deepEqual(places.map(o => o.label).sort(), ['Cairo', 'تونس']);
  await api('fields/preview', { ...preview, facets: [...fields, place] }, 400);
  for (const invalid of [{ en: 'reviewNotes' }, { target: 'api::theme.theme' }, { where: { field: 'nameEn', equals: 'Mary' } }]) {
    const facets = fields.map(f => f === artist ? { ...f, binding: { ...f.binding, ...invalid } } : f);
    await api('fields/preview', { ...preview, facets }, 409);
    await api('revisions', { ...save, config: { ...save.config, facets } }, 409);
  }
  await playground({ facets: ['custom_place'] }, 400);
  const draft = await api('revisions', save);
  const submission = { revision: draft.id };
  const publish = { ...submission, parent: save.parent, epoch: save.epoch, reason: 'Reviewed facets' };
  const inUse = await api('fields/sources');
  assert.ok(inUse.usage.some(item => item.path === 'originEn' && item.drafts > 0));
  const removal = { version: inUse.version, action: 'remove', path: 'originEn' };
  await api('fields/sources', removal, 409);
  const removed = await api('fields/sources', { ...removal, confirm: true });
  assert.equal(find(removed, 'originEn'), undefined);
  await api('revisions/submit', submission, 409);
  await api('fields/sources', { version: removed.version, action: 'default', path: 'originEn', confirm: true });
  const attrs = app.contentType('api::institution.institution').attributes;
  const original = attrs.nameEn;
  try {
    for (const [issue, attr] of [['private', { ...original, private: true }], ['shape', { type: 'integer' }],
      ['missing', undefined]]) {
      attrs.nameEn = attr;
      for (const [path, input] of [['revisions', save], ['fields/preview', preview], ['revisions/submit', submission]]) {
        const { error } = await api(path, input, 409);
        assert.equal(error.code, 'schema_drift');
        assert.equal(error.field.issue, issue);
        assert.equal(error.field.problemPath, 'institution.nameEn');
      }
    }
    attrs.nameEn = original;
    assert.equal((await api('revisions/submit', submission)).impact, 'query');
    const pending = await api('fields/sources');
    const locked = await api('fields/sources', { ...removal, version: pending.version, confirm: true });
    await api('releases/publish', publish, 409);
    await api('fields/sources', { version: locked.version, action: 'default', path: 'originEn', confirm: true });
    attrs.nameEn = { ...original, private: true };
    assert.equal((await api('releases/publish', publish, 409)).error.field.problemPath, 'institution.nameEn');
  } finally { attrs.nameEn = original; }
  assert.deepEqual(await config(), initial);
  await api('releases/publish', publish);
  const live = await config();
  const visible = ['year', 'institutionIds', 'custom_place', 'custom_creator'];
  assert.deepEqual(live.facets.map(f => f.key), visible);
  assert.doesNotMatch(JSON.stringify(live), /binding|originEn|agent_role|agentCredits/);
  assert.equal(live.facets.at(-1).control, 'searchable');
  const custom = { facets: ['custom_place', 'custom_creator'], locale: 'en', pageSize: 1 };
  const first = await playground(custom);
  assert.deepEqual(first.facets.custom_place.map(b => b.label), ['Cairo', 'Tunis']);
  const filter = { custom_creator: [creator] };
  assert.equal((await playground({ filters: filter })).meta.total, 1);
  const cairo = places.find(o => o.label === 'Cairo').id;
  assert.equal((await playground({ filters: { ...filter, custom_place: [cairo] } })).meta.total, 0);
  assert.equal((await playground({ query: 'D12-0', filters: { custom_place: [cairo] } })).meta.total, 0);
  await playground({ filters: { custom_unknown: [creator] } }, 400);
  const credit = app.components['shared.agent-credit'].attributes.agent_role;
  credit.private = true;
  try {
    await playground(custom, 503);
    const repaired = await api('fields/preview', { ...preview, release: live.release,
      facets: fields.filter(f => f !== artist) });
    assert.equal(repaired.groups.at(-1).key, 'custom_place');
    assert.equal((await fetch(origin + '/api/discovery/config')).status, 503);
  } finally { delete credit.private; }
  await app.documents('api::agent-role.agent-role').unpublish({ documentId: role });
  await playground({ ...custom, page: 2, snapshot: first.meta.snapshot }, 409);
  assert.deepEqual((await playground(custom)).facets.custom_creator, []);
  assert.equal((await playground({ filters: filter })).meta.total, 0);
  await app.documents(uid).update({ documentId: ids[0], data: { titleAr: null }, ...published });
  const current = await plugin.service('workProjection').read(ids[0]);
  await client.index({ index: target.index, id: current._id, body: current._source, refresh: true });
  const withdrawn = await api('preview', { query: '', locale: 'ar' });
  assert.doesNotMatch(JSON.stringify(withdrawn), /تونس|مريم|binding|agent_role/);
  assert.ok(withdrawn.facets.custom_place.some(b => b.label === 'Tunis' && b.locale === 'en'));
  assert.equal(live.facets[1].ar, term.ar);
  const request = { query: '', locale: 'ar', facets: ['institutionIds', 'custom_place'] };
  const publicPage = await search(request);
  assert.deepEqual(publicPage.facets.institutionIds, options);
  assert.deepEqual(publicPage.facets.custom_place.map(o => o.label), ['Cairo', 'Tunis']);
  await search({ facets: ['themeIds'] }, 400);
  await search({ filters: { themeIds: ['hidden'] } }, 400);
  await search({ filters: { year: [1299, 1520] } }, 400);
  assert.ok((await search({ filters: { year: [1300, 1520] } })).meta.total >= 2);
  await api('fields/preview', preview, 409);
  const active = await api('preview', { query: '' });
  assert.deepEqual(shown(active.layout), visible);
  console.log('D12 schema-driven scalar and credit facets, filtering, visibility, paging and withdrawal passed');
  await api('releases/rollback', { parent: draft.id, epoch: target.epoch + 1, generation: target.generation,
    reason: 'Restore legacy settings' });
  assert.deepEqual((await config()).facets, initial.facets);
  console.log('D12 drift, draft isolation, term fallback and limits, ordering, year bounds, activation and rollback passed');
}
