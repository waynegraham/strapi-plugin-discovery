import assert from 'node:assert/strict';
import test from 'node:test';
import plugin from 'strapi-plugin-discovery/strapi-server';
import work from './fixtures/work.json' with { type: 'json' };
import expected from './fixtures/work.public.json' with { type: 'json' };

const adapter = plugin.services.workProjection;
const { project } = adapter({ strapi: {} });

test('one bilingual Work, exact public snapshot, stable identity and independent authority IDs', () => {
  assert.deepEqual(project(work), expected);
  const reordered = { ...work, id: 101, themes: [...work.themes].reverse().concat(work.themes[0]) };
  assert.deepEqual(project(reordered), expected);
  assert.equal(project({ ...work, iabCode: 'NEW', titleEn: 'Changed' })._id, expected._id);
  const conflicting = { ...work.themes[0], labelEn: 'Other' };
  assert.throws(() => project({ ...work, themes: [...work.themes, conflicting] }), /Conflicting/);
});

test('withdrawing one title also withdraws its descriptions and labels, with no display fallback', () => {
  for (const [field, removed, remaining] of [['titleAr', 'ar', 'en'], ['titleEn', 'en', 'ar']]) {
    const { _id, _source } = project({ ...work, [field]: '  ', displayTitleAr: 'DRAFT' });
    assert.equal(_id, expected._id);
    assert.deepEqual(_source.availableLocales, [remaining]);
    for (const labels of [_source.title, _source.description, ..._source.authorities.map(a => a.label)])
      assert.ok(!(removed in labels));
    assert.equal(_source.title[remaining], expected._source.title[remaining]);
    assert.equal(_source.description[remaining], expected._source.description[remaining]);
  }
  assert.equal(project({ ...work, titleEn: null, titleAr: '<p>&nbsp;</p>' }), null);
  for (const publishedAt of [null, undefined]) {
    assert.equal(project({ ...work, publishedAt }), null);
    const { _source } = project({ ...work, gallery: { ...work.gallery, publishedAt } });
    assert.ok(!('galleryIds' in _source || 'editionIds' in _source));
  }
  assert.equal(project(null), null);
});

test('require published links, skip reserved types, retain signed and one-sided years', () => {
  const { documentId, iabCode, publishedAt, titleEn } = work;
  for (const slug of ['story', 'object', ' ']) {
    assert.deepEqual(project({
      documentId, iabCode, publishedAt, titleEn, earliestDate: 0,
      workType: { ...work.workType, slug }, institution: { documentId: 'i1', nameEn: 'DRAFT' },
      descriptionEn: '<template>PRIVATE</template>',
    })._source, { documentId, identifier: iabCode, availableLocales: ['en'], title: { en: titleEn }, dateStart: 0 });
  }
  assert.equal(project({ ...work, earliestDate: -30, latestDate: null })._source.dateStart, -30);
});

test('reject malformed input without echoing private content', () => {
  for (const invalid of [{ publishedAt: 'PRIVATE' }, { documentId: 'a:b' }, { iabCode: '  ' },
    { earliestDate: '1500' }, { themes: ['PRIVATE'] }, { titleAr: { draft: 'PRIVATE' } }])
    assert.throws(() => project({ ...work, ...invalid }), { message: 'Invalid Work projection input' });
  assert.throws(() => project({ ...work, latestDate: 1499 }), /Reversed/);
});

test('reader applies field, model and global privacy before and after published lookup', async () => {
  const attributes = {
    titleAr: { private: true }, titleEn: {}, iabCode: {}, descriptionEn: {}, reviewNotes: {},
    institution: { type: 'relation', target: 'api::institution.institution' },
    gallery: { type: 'relation', private: true }, themes: { type: 'relation' },
  };
  const options = { draftAndPublish: true, privateAttributes: ['themes'] };
  let query;
  const strapi = {
    config: { get: () => ['descriptionEn', 'nameAr'] },
    contentType: uid => uid === 'api::work.work' ? { attributes, options } :
      { attributes: { nameEn: {}, nameAr: {} }, options: { draftAndPublish: true } },
    documents: () => ({ findOne: async args => { query = args; return work; } }),
  };
  const { read } = adapter({ strapi });
  await assert.rejects(read('*'), /Invalid document ID/);
  assert.equal(query, undefined);
  const result = await read('w1');
  assert.deepEqual(query, {
    documentId: 'w1', status: 'published', fields: ['documentId', 'publishedAt', 'iabCode', 'titleEn'],
    populate: { institution: { fields: ['documentId', 'publishedAt', 'nameEn'], populate: {} } },
  });
  assert.deepEqual(result._source, {
    documentId: 'w1', identifier: work.iabCode, title: { en: work.titleEn }, availableLocales: ['en'],
    institutionIds: ['i1'], authorities: [{ kind: 'institution', documentId: 'i1', label: { en: 'Museum' } }],
  });
  await assert.rejects(read('w2'), /identity/);
  attributes.institution.target = 'api::another.another';
  await assert.rejects(read('w1'), /relation target/);
  options.draftAndPublish = false;
  await assert.rejects(read('w1'), /publishable/);
});
