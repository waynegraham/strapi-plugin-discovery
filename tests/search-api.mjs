import assert from 'node:assert/strict';
import { seedPaging, testPaging } from './paging.mjs';
import { testFusion } from './fusion.mjs';
import { testHealth, retryVector } from './health.mjs';
import { testVectors } from './vectors.mjs';
import { testReleases } from './releases.mjs';
import { testFields } from './fields.mjs';
import { testLanguages } from './languages.mjs';
import { testVocabulary } from './vocabulary.mjs';
import { testProfiles } from './profiles.mjs';
import { login } from './access.mjs';

const post = (origin, token) => async (body, status = 200) => {
  const res = await fetch(origin + (token ? '/discovery/preview' : '/api/discovery/search'), {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
    body: JSON.stringify({ query: '', ...body }),
  });
  const data = await res.json();
  assert.equal(res.status, status, JSON.stringify(data).slice(0, 250));
  assert.doesNotMatch(JSON.stringify(data), /PRIVATE|127\.0\.0\.1|_source|_index|authorization|password/i);
  return data;
};

export async function testApi(app, origin, client, admin, accounts) {
  const plugin = app.plugin('discovery');
  const index = plugin.service('publicationSync').target();
  const works = app.documents('api::work.work');
  const search = post(origin);
  const config = await fetch(origin + '/api/discovery/config');
  assert.equal(config.status, 200);
  assert.deepEqual((await config.json()).profiles, ['lexical']);
  for (const bad of [{ query: 'a'.repeat(257) }, { profile: 'hybrid' }, { fields: ['*'] }, { index },
    { pageSize: 49 }, { page: -1 }, { locale: 'fr' }, { facets: ['bad'] }, { filters: { year: [1, 0] } },
    { filters: { themeIds: Array(21).fill('theme') } }]) await search(bad, 400);

  const create = async (code, data) => (await works.create({ status: 'published', data: {
    titleEn: 'Blue vessel', iabCode: code, reviewNotes: 'PRIVATE', ...data,
  } })).documentId;
  const a = await create('PLAY-1', { titleAr: 'إناء', descriptionAr: 'أزرق', earliestDate: 1250, latestDate: 1400 });
  const b = await create('PLAY-2', { earliestDate: 1500, latestDate: 1550 });
  const c = await create('PLAY-3', {});
  const indexWork = async id => {
    const record = await plugin.service('workProjection').read(id);
    await client.index({ index, id: record._id, body: record._source, refresh: true });
  };
  for (const id of [a, b, c]) await indexWork(id);
  // Stale hits must not displace eligible rows past the first 100 results.
  const old = Array.from({ length: 105 }, (_, i) => 'absent' + i);
  const stale = await client.bulk({ index, refresh: true, body: old.flatMap(documentId => [
    { index: { _id: 'api::work.work:' + documentId } },
    { documentId, identifier: documentId, title: { en: 'Blue' }, availableLocales: ['en'] },
  ]) });
  assert.equal(stale.body.errors, false);
  const first = await search({ query: 'Blue', pageSize: 1 });
  assert.equal(first.meta.total, 3);
  assert.ok(first.meta.hasMore);
  assert.equal(first.items[0].score, undefined);
  assert.equal(first.meta.elapsedMs, undefined);
  const second = await search({ query: 'Blue', page: 2, pageSize: 1, snapshot: first.meta.snapshot });
  assert.notEqual(first.items[0].documentId, second.items[0].documentId);
  await search({ query: 'Other', snapshot: first.meta.snapshot }, 409);
  assert.equal((await search({ filters: { year: [1400, 1500] } })).meta.total, 2);
  assert.equal((await search({ filters: { year: [1401, 1499] } })).meta.total, 0);
  const arabic = await search({ query: 'play-١', locale: 'ar' });
  assert.equal(arabic.items[0].snippet, 'أزرق');
  assert.equal(arabic.items[0].locale, 'ar');
  assert.equal((await search({ query: 'play-2', locale: 'ar' })).items[0].locale, 'en');
  assert.ok((await post(origin, admin)({ query: 'Blue' })).items[0].score > 0);
  await works.update({ documentId: a, data: { titleAr: null } });
  assert.equal((await search({ query: 'أزرق' })).meta.total, 1);
  await works.publish({ documentId: a });
  await works.unpublish({ documentId: b });
  assert.equal((await search({ query: 'أزرق' })).meta.total, 0);
  assert.equal((await search({ query: 'play-2' })).meta.total, 0);
  assert.equal((await search({ query: 'Blue' })).meta.total, 1);
  await search({ query: 'Blue', pageSize: 1, page: 2, snapshot: first.meta.snapshot }, 409);
  await indexWork(a);
  const fallback = await search({ query: 'play-1', locale: 'ar' });
  assert.equal(fallback.items[0].locale, 'en');
  assert.doesNotMatch(JSON.stringify(fallback), /أزرق|إناء/);
  // D09's synthetic index-only rows are never visible.
  assert.equal((await search({ query: 'Ottoman' })).meta.total, 0);
  const read = plugin.service('connection').readClient();
  const original = read.search;
  read.search = async () => { throw new Error('PRIVATE'); };
  try { assert.ok((await search({}, 503)).error.requestId); }
  finally { read.search = original; }
  await testReleases(app, origin, accounts, search);
  // Give each editor its own quota and keep public requests within the normal budget.
  const role = await app.db.query('admin::role').findOne({ where: { code: 'strapi-super-admin' } });
  await testFields(app, origin, client, await login(app, origin, role), search, post(origin, await login(app, origin, role)));
  await testLanguages(app, origin, client, admin);
  await testVocabulary(app, origin, client, await login(app, origin, role), search);
  await testProfiles(app, origin, client, search);
  const themeId = await seedPaging(app);
  await testVectors(app, client, async id => {
    const reviewer = await login(app, origin, role);
    await testFusion(app, origin, reviewer, id);
    const runBrowser = async () => {
      const { verifyFusion } = await import('./fusion-browser.mjs');
      await verifyFusion(origin, await login(app, origin, role), plugin.service('embedding'));
    };
    const publisher = await login(app, origin, role);
    return testPaging(app, origin, publisher, search, post(origin, publisher), themeId,
      process.argv[2] === 'fusion' ? runBrowser : undefined);
  }, failed => retryVector(origin, accounts, failed));
  await testHealth(app, origin, accounts, client, process.argv[2] === 'fusion' ? await login(app, origin, role) : null);
  let limited = false;
  for (let i = 0; i < 61 && !limited; i++) limited = (await fetch(origin + '/api/discovery/config')).status === 429;
  assert.ok(limited);
  console.log('D10 routes, validation, visible totals, dates, fallback, stale hits, snapshots and limits passed');
}

export async function testPreview(app, origin, prefix, token, viewer) {
  const titles = [
    ['Illuminated Qurʾān manuscript', 'مصحف مذهّب'],
    ['Ottoman prayer book', 'كتاب أدعية عثماني'],
    ['Folio from a royal Qurʾān', 'ورقة من مصحف ملكي'],
    ['Calligraphic album', 'ألبوم خطي'],
    ['Manuscript of the stars', 'مخطوط النجوم'],
    ['Blue glazed vessel', 'إناء أزرق'],
  ];
  const rows = Array.from({ length: 13 }, (_, i) => {
    const [titleEn, titleAr] = ({
      6: ['Manuscript in gold ink', 'مصحف بالحبر الذهبي'],
      8: ['A page in Kufic script', 'صفحة من مصحف كوفي'],
      10: ['Illustrated manuscript of herbal remedies', 'مخطوط الأدوية المصور'],
      12: ['A miniature manuscript', 'مصحف صغير'],
    })[i] ?? titles[i % titles.length];
    return {
      documentId: 'sample' + String(i).padStart(2, '0'), titleEn, titleAr,
      iabCode: 'MS-' + (1200 + i), earliestDate: 1450 + 10 * i, latestDate: 1470 + 10 * i,
      descriptionEn: ['Gold and ink on paper, with a border of delicate floral ornament.',
        'Bound in tooled leather with an indigo silk lining.', 'A double page with a gilded opening panel.'][i % 5 % 3],
      descriptionAr: ['ذهب وحبر على ورق، تحيط به زخارف نباتية دقيقة.',
        'تجليد من الجلد المزخرف ببطانة حريرية نيلية.', 'صفحتان متقابلتان مع لوحة افتتاحية مذهبة.'][i % 5 % 3],
      relations: [
        { kind: 'gallery', documentId: 'hall', labelEn: 'Oriental Gallery', labelAr: 'قاعة المخطوطات' },
        { kind: 'edition', documentId: 'biennale', labelEn: 'First edition', labelAr: 'الدورة الأولى' },
        { kind: 'institution', documentId: 'i' + i % 2, labelEn: i % 2 ? 'Museum of Art' : 'Royal Library',
          labelAr: i % 2 ? 'متحف الفن' : 'المكتبة الملكية' },
        { kind: 'theme', documentId: 't' + i % 3, labelEn: ['Illumination', 'Calligraphy', 'Geometry'][i % 3],
          labelAr: ['التذهيب', 'الخط', 'الهندسة'][i % 3] },
        { kind: 'agent', documentId: 'a', labelEn: 'PRIVATE' },
        { kind: 'workType', qualifier: 'story', documentId: 'story', labelEn: 'PRIVATE' },
        { kind: 'material', documentId: 'missing', labelEn: 'PRIVATE' },
        { kind: 'agent', documentId: 'artist', labelEn: 'Salīm', labelAr: 'سليم', roleId: 'role', roleEn: 'Artist' },
      ],
    };
  });
  const { documentId, iabCode, titleEn, titleAr } = rows[0];
  const entry = await app.documents('api::work.work').create({ data: { documentId, iabCode, titleEn, titleAr } });
  assert.equal(entry.documentId, documentId);
  await app.plugin('discovery').service('catalogSearch').loadSnapshot(prefix + '-local', rows);
  await post(origin)({}, 404);
  assert.equal((await fetch(origin + '/api/discovery/config')).status, 404);
  const search = post(origin, token);
  const facets = ['institutionIds', 'themeIds'];
  const all = await search({ facets });
  assert.equal(all.meta.total, 13);
  assert.equal(all.items[0].canOpen, true);
  assert.equal((await post(origin, viewer)({})).items[0].canOpen, false);
  assert.deepEqual(all.facets.institutionIds.map(b => b.count), [7, 6]);
  const filtered = await search({ facets, filters: { institutionIds: ['i0'], themeIds: ['t1', 't2'] } });
  assert.equal(filtered.meta.total, 4);
  assert.deepEqual(filtered.facets.themeIds.map(b => b.count), [2, 2]);
  assert.equal((await search({ query: 'مصحف manuscript' })).meta.total, 3);
  console.log('D10a private snapshot isolation, permission-aware links and filtered facets passed');
}
