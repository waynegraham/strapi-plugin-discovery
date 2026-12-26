import assert from 'node:assert/strict';

const work = 'api::work.work';
const keyword = { type: 'keyword' };
const text = { type: 'text' };
const localized = { properties: { ar: text, en: text } };

// Only the fields populated by this experiment. D05 owns release mappings.
const mappings = { dynamic: 'strict', properties: {
  documentId: keyword, identifier: keyword, availableLocales: keyword,
  title: localized, description: localized, institutionIds: keyword,
  authorities: { type: 'nested', properties: {
    kind: keyword, documentId: keyword, label: { properties: { ar: keyword, en: keyword } },
  } },
} };

export async function testProjection(app, Client, node, prefix) {
  const client = new Client({ node });
  const index = prefix + '-projection-v1';
  const alias = prefix + '-projection-release';
  const works = app.documents(work);
  const institutions = app.documents('api::institution.institution');
  const projection = app.plugin('discovery').service('workProjection');
  const { documentId: institution } = await institutions.create({
    status: 'published', data: { nameEn: 'Manuscript Museum', nameAr: 'متحف المخطوطات' },
  });
  const data = {
    iabCode: 'D04-1', titleEn: 'Manuscript', titleAr: 'مخطوط',
    descriptionAr: '<p>مذهب</p>', institution, reviewNotes: 'PRIVATE',
  };
  if (app.contentType(work).attributes.identifiers)
    data.identifiers = [{ type: 'IAB', value: data.iabCode, preferred: true }];
  const { documentId } = await works.create({ data });
  assert.equal(await projection.read(documentId), null);
  await works.publish({ documentId });

  async function verify(record, arabic, linked) {
    assert.equal(record._id, work + ':' + documentId);
    assert.deepEqual(record._source, {
      documentId, identifier: data.iabCode, availableLocales: arabic ? ['ar', 'en'] : ['en'],
      title: { en: 'Manuscript', ...(arabic && { ar: 'مخطوط' }) },
      ...(arabic && { description: { ar: 'مذهب' } }),
      ...(linked && { institutionIds: [institution], authorities: [{
        kind: 'institution', documentId: institution,
        label: { en: 'Manuscript Museum', ...(arabic && { ar: 'متحف المخطوطات' }) },
      }] }),
    });
    await client.index({ index, id: record._id, body: record._source, refresh: true });
    const { body } = await client.search({ index: alias, body: {
      query: { match: { 'title.en': 'Manuscript' } },
      aggs: { links: { nested: { path: 'authorities' }, aggs: {
        ar: { terms: { field: 'authorities.label.ar' } },
        en: { terms: { field: 'authorities.label.en' } },
      } } },
    } });
    assert.equal(body.hits.total.value, 1);
    assert.deepEqual(body.hits.hits[0]._source, record._source);
    assert.deepEqual(body.aggregations.links.ar.buckets.map(b => b.key), arabic ? ['متحف المخطوطات'] : []);
    assert.deepEqual(body.aggregations.links.en.buckets.map(b => b.key), linked ? ['Manuscript Museum'] : []);
    const { body: snippets } = await client.search({ index: alias, body: {
      query: { multi_match: { query: 'مخطوط مذهب', fields: ['title.ar', 'description.ar'] } },
      highlight: { fields: { 'description.ar': {} } },
    } });
    assert.equal(snippets.hits.total.value, Number(arabic));
    if (arabic) assert.deepEqual(snippets.hits.hits[0].highlight['description.ar'], ['<em>مذهب</em>']);
  }

  try {
    await client.indices.create({ index, body: {
      aliases: { [alias]: {} }, mappings, settings: { number_of_shards: 1, number_of_replicas: 0 },
    } });
    const first = await projection.read(documentId);
    await verify(first, true, true);
    await works.update({ documentId, data: { titleAr: null } });
    await institutions.update({ documentId: institution, data: { nameEn: 'DRAFT' } });
    assert.deepEqual(await projection.read(documentId), first);
    await works.publish({ documentId });
    await verify(await projection.read(documentId), false, true);
    await institutions.unpublish({ documentId: institution });
    await verify(await projection.read(documentId), false, false);
    if (app.contentType(work).attributes.gallery) await platformLinks(app, projection, documentId);
    await works.unpublish({ documentId });
    assert.equal(await projection.read(documentId), null);
    console.log('D04 published Work, stable ID, draft isolation, withdrawal, snippets and authority facets passed');
  } finally {
    await client.close();
  }
}

async function platformLinks(app, projection, documentId) {
  const create = async (type, data) => (await app.documents('api::' + type + '.' + type)
    .create({ status: 'published', data })).documentId;
  const edition = await create('biennale-edition', { titleEn: 'First' });
  const parent = await create('gallery', { nameEn: 'Main hall' });
  const gallery = await create('gallery', { nameEn: 'Section', parent, biennale_edition: edition });
  const medium = await create('material', { type: 'medium', nameEn: 'Ink' });
  const support = await create('material', { type: 'support', nameEn: 'Paper' });
  const theme = await create('theme', { labelEn: 'Art', labelAr: 'فن' });
  const workType = await create('work-type', { labelEn: 'Book', labelAr: 'كتاب', slug: 'book' });
  await app.documents(work).update({ documentId, status: 'published', data: {
    gallery, materials: [medium, support], themes: [theme], workType,
  } });
  const { _source } = await projection.read(documentId);
  assert.deepEqual(_source.galleryIds, [parent, gallery].sort());
  assert.deepEqual(_source.editionIds, [edition]);
  assert.deepEqual(_source.materialIds, [medium]);
  assert.deepEqual(_source.themeIds, [theme]);
  assert.deepEqual(_source.workTypeIds, [workType]);
  assert.deepEqual(_source.authorities.map(a => a.label).every(label => !('ar' in label)), true);
  await app.documents('api::gallery.gallery').unpublish({ documentId: gallery });
  const after = await projection.read(documentId);
  assert.ok(!after._source.galleryIds && !after._source.editionIds);
  assert.deepEqual(after._source.themeIds, [theme]);
  console.log('D04 platform gallery, parent, edition, medium, theme and work type passed');
}
