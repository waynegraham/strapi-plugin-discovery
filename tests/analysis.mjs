import assert from 'node:assert/strict';
import { createWorkIndex } from './work-index.mjs';
import cases from './fixtures/analysis.json' with { type: 'json' };
import work from './fixtures/work.json' with { type: 'json' };

export async function testAnalysis(app, client, prefix) {
  const { index, alias } = await createWorkIndex(app, client, prefix);
  const { project } = app.plugin('discovery').service('workProjection');
  const records = [
    project(work),
    project({ ...work, documentId: 'w2', iabCode: 'OS-2', titleAr: 'على', titleEn: 'Books',
      earliestDate: 1600, latestDate: 1699 }),
    project({ ...work, documentId: 'w3', iabCode: 'OS-3', titleAr: 'علي', titleEn: 'Book',
      themes: [], descriptionEn: 'Manuscript '.repeat(3500) + 'colophon' }),
  ];
  for (const [field, text, expected] of cases) {
    const { body } = await client.indices.analyze({ index: alias, body: { field, text } });
    const tokens = body.tokens.map(t => t.token);
    console.log(field, JSON.stringify(text), JSON.stringify(tokens));
    assert.deepEqual(tokens, expected, field + ' token mismatch for ' + text + ': ' + JSON.stringify(tokens));
  }
  // Start with the installed baseline template, then override analysis on a separate generation.
  const variant = app.plugin('discovery').service('workMapping').template(prefix, {
    ar: { decimalDigit: true, normalizeArabic: true, keywords: false, stop: false, stemmer: true },
    en: { decimalDigit: false, normalizeArabic: false, normalizeEnglish: false, foldAccents: false,
      stop: true, keywords: false, stemmer: false },
    protected: { ar: ['الكتب'], en: ['Books'] },
  });
  const custom = variant.name + '-g510';
  await client.indices.create({ index: custom, body: variant.body.template });
  for (const [field, text, expected] of [
    ['title.ar.stemmed', 'الكتب ١٢٣', ['كتب', '123']],
    ['title.en', 'Books أوقاف ١٢٣', ['Books', 'أوقاف', '١٢٣']],
    ['title.en.folded', 'Qurʾān Musée', ['Qurān', 'Musée']],
    ['description.en.stemmed', 'The Books and books', ['Books', 'books']],
    ['identifier.normalized', 'AB-١٢٣', ['ab-123']],
  ]) {
    const { body } = await client.indices.analyze({ index: custom, body: { field, text } });
    assert.deepEqual(body.tokens.map(t => t.token), expected, field);
  }

  const { body: bulk } = await client.bulk({ index, refresh: true, body: records.flatMap(
    ({ _id, _source }) => [{ index: { _id } }, _source]) });
  assert.equal(bulk.errors, false);
  for (const { _id, _source } of records) {
    const { body } = await client.get({ index: alias, id: _id });
    assert.deepEqual(body._source, _source);
  }

  async function hits(query, expected) {
    const { body } = await client.search({ index: alias, body: { query } });
    assert.equal(body._shards.failed, 0);
    assert.deepEqual(body.hits.hits.map(h => h._source.documentId).sort(), expected, JSON.stringify(query));
  }
  await hits({ match: { 'title.en.folded': 'Quran' } }, ['w1']);
  await hits({ match: { 'title.en': 'Book' } }, ['w3']);
  await hits({ match: { 'title.en.stemmed': 'Book' } }, ['w2', 'w3']);
  await hits({ match: { 'description.en': 'colophon' } }, ['w3']);
  await hits({ exists: { field: 'description.en.exact' } }, ['w1', 'w2']);
  await hits({ match: { 'title.ar': 'مصحف' } }, ['w1']);
  // False positive: a preposition and a personal name collapse in the normalized field.
  await hits({ match: { 'title.ar': 'علي' } }, ['w2', 'w3']);
  await hits({ term: { 'title.ar.exact': 'علي' } }, ['w3']);
  await hits({ term: { identifier: 'test_os-01/5' } }, []);
  await hits({ term: { identifier: 'TEST_OS-01/5' } }, ['w1']);
  await hits({ match: { 'identifier.normalized': 'test_os-٠١/5' } }, ['w1']);
  await hits({ match: { 'identifier.normalized': 'TEST-OS-01/5' } }, []);
  await hits({ bool: { filter: [
    { term: { themeIds: 't1' } }, { term: { availableLocales: 'ar' } },
    { range: { dateStart: { lte: 1500 } } }, { range: { dateEnd: { gte: 1500 } } },
  ] } }, ['w1']);
  // A theme label cannot satisfy the institution clause via another nested object.
  const art = kind => ({ nested: { path: 'authorities', query: { bool: { filter: [
    { term: { 'authorities.kind': kind } }, { term: { 'authorities.label.en.exact': 'Art' } },
  ] } } } });
  await hits(art('theme'), ['w1', 'w2']);
  await hits(art('institution'), []);
  for (const invalid of [{ reviewNotes: 'PRIVATE' }, { title: { fr: 'PRIVATE' } },
    { authorities: [{ email: 'PRIVATE' }] }, { dateStart: '1500' }]) {
    await assert.rejects(client.index({ index, id: 'invalid', body: { ...records[0]._source, ...invalid } }),
      error => error.statusCode === 400);
  }
  console.log('D05 passed', cases.length, 'analysis cases, original source, collision, filters and strict mappings');
}
