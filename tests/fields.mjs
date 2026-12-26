import assert from 'node:assert/strict';

export async function testFields(app, origin, client, admin, search) {
  const plugin = app.plugin('discovery');
  const sync = plugin.service('publicationSync');
  const target = await sync.release();
  async function api(path, body, expected = 200) {
    const response = await fetch(origin + '/discovery/' + path, {
      method: body ? 'POST' : 'GET', headers: { Authorization: 'Bearer ' + admin, 'Content-Type': 'application/json' },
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
  for (let i = 0; i < 2; i++) {
    const institution = await app.documents('api::institution.institution').create({
      ...published, data: { nameEn: 'Library ' + i },
    });
    const { documentId } = await app.documents(uid).create({ ...published, data: {
      iabCode: 'D12-' + i, titleEn: 'Library work', institution: institution.documentId,
      earliestDate: 1250, latestDate: 1550,
    } });
    const record = await plugin.service('workProjection').read(documentId);
    await client.index({ index: target.index, id: record._id, body: record._source, refresh: true });
  }
  const sample = await api('fields/preview', preview);
  assert.deepEqual(sample.groups.map(g => g.key), ['year', 'institutionIds']);
  assert.deepEqual(sample.groups[0], { key: 'year', from: 1300, to: 1520 });
  const options = sample.groups[1].options;
  assert.equal(options.length, 1);
  assert.equal(options[0].label, options[0].id);
  const draft = await api('revisions', save);
  const submission = { revision: draft.id };
  const publish = { ...submission, parent: save.parent, epoch: save.epoch, reason: 'Reviewed facets' };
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
    attrs.nameEn = { ...original, private: true };
    assert.equal((await api('releases/publish', publish, 409)).error.field.problemPath, 'institution.nameEn');
  } finally { attrs.nameEn = original; }
  assert.deepEqual(await config(), initial);
  await api('releases/publish', publish);
  const live = await config();
  assert.deepEqual(live.facets.map(f => f.key), ['year', 'institutionIds']);
  assert.equal(live.facets[1].ar, term.ar);
  const request = { query: '', locale: 'ar', facets: ['institutionIds'] };
  assert.deepEqual((await search(request)).facets.institutionIds, options);
  await search({ facets: ['themeIds'] }, 400);
  await search({ filters: { themeIds: ['hidden'] } }, 400);
  await search({ filters: { year: [1299, 1520] } }, 400);
  assert.ok((await search({ filters: { year: [1300, 1520] } })).meta.total >= 2);
  await api('fields/preview', preview, 409);
  const active = await api('preview', { query: '' });
  assert.deepEqual(shown(active.layout), ['year', 'institutionIds']);
  await api('releases/rollback', { parent: draft.id, epoch: target.epoch + 1, generation: target.generation,
    reason: 'Restore legacy settings' });
  assert.deepEqual((await config()).facets, initial.facets);
  console.log('D12 drift, draft isolation, term fallback and limits, ordering, year bounds, activation and rollback passed');
}
