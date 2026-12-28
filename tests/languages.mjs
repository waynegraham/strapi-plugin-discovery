import assert from 'node:assert/strict';

export async function testLanguages(app, origin, client, admin) {
  const plugin = app.plugin('discovery');
  const sync = plugin.service('publicationSync');
  const active = await sync.release();
  const request = async (path, body, expected = 200) => {
    const response = await fetch(origin + '/discovery/' + path, {
      method: body ? 'POST' : 'GET', headers: { Authorization: 'Bearer ' + admin, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await response.json();
    assert.equal(response.status, expected, path + ' ' + JSON.stringify(data).slice(0, 220));
    assert.doesNotMatch(JSON.stringify(data), /PRIVATE|_index|127\.0\.0\.1|buildId|mappingHash/);
    return data;
  };
  const info = await request('languages');
  const common = { decimalDigit: true, normalizeArabic: true, stop: false, keywords: true, stemmer: true };
  assert.deepEqual(info.analysis, {
    ar: common, en: { ...common, normalizeEnglish: true, foldAccents: true }, protected: { ar: [], en: [] },
  });
  const { parent, epoch, release } = info;
  const ar = { release, language: 'ar', text: 'أَوْقَــاف الكتب على علي ١٢٣ Ottoman' };
  const en = { release, language: 'en', text: 'Books Musée Qurʾān مُصْحَف' };
  const inspect = (input, expected) => request('languages/analyze', input, expected);
  const tokens = (result, kind) => result.groups.find(g => g.kind === kind).tokens.map(t => t.token);
  const compare = async (input, index) => {
    const result = await inspect(input);
    for (const { field, tokens } of result.groups) {
      const { body } = await client.indices.analyze({ index, body: { field, text: input.text } });
      assert.deepEqual(tokens, body.tokens.map(({ token, position, start_offset, end_offset }) =>
        ({ token, position, start_offset, end_offset, original: input.text.slice(start_offset, end_offset) })));
    }
    assert.deepEqual(tokens(result, 'exact'), [input.text]);
    return result;
  };
  const initial = await compare(ar, active.index);
  assert.deepEqual(tokens(initial, 'normalized'), ['اوقاف', 'الكتب', 'علي', 'علي', '123', 'ottoman']);
  assert.equal(tokens(initial, 'stemmed')[1], 'كتب');
  assert.deepEqual(tokens(await compare(en, active.index), 'folded'), ['books', 'musee', 'quran', 'مصحف']);
  for (const bad of [{ index: '*' }, { field: 'reviewNotes' }, { analyzer: 'standard' }, { text: ' ' },
    { text: 'a'.repeat(513) }, { language: 'fr' }]) await inspect({ ...ar, ...bad }, 400);
  const analysis = {
    ar: { normalizeArabic: false, decimalDigit: false, stop: true, keywords: true, stemmer: true },
    en: { normalizeArabic: true, decimalDigit: true, stop: true, keywords: true, stemmer: true,
      normalizeEnglish: true, foldAccents: false },
    protected: { ar: ['الكتب'], en: ['Books'] },
  };
  const save = { parent, epoch, analysis };
  for (const ar of [{ ...analysis.ar, stemmer: 'arabic' }, { ...analysis.ar, filter: ['stop'] }])
    await request('languages/drafts', { ...save, analysis: { ...analysis, ar } }, 400);
  await request('languages/drafts', { ...save, mappingHash: active.mappingHash }, 400);
  await request('revisions', { parent, epoch, config: { ...active.config, analysis } }, 409);
  const draft = await request('languages/drafts', save);
  const lab = (status = 200) => request('lab/compare', { selection: { ...draft, locale: 'ar' },
    corpusVersion: 'analyzer-v1', querySetVersion: 'terms-v1',
    example: { id: 'one', family: 'books', query: 'الكتب', language: 'ar', task: 'morphology', split: 'dev' } }, status);
  const status = () => request('languages?revision=' + draft.revision);
  assert.equal((await status()).ready, false);
  const generation = 'g13';
  const publish = { ...draft, parent, epoch, reason: 'Check analyzer change' };
  const read = plugin.service('connection').readClient();
  const original = read.indices.analyze;
  let calls = 0;
  read.indices.analyze = () => { calls++; throw new Error('PRIVATE'); };
  try {
    await inspect({ ...ar, ...draft }, 409);
    assert.equal((await request('revisions/submit', draft)).impact, 'rebuild');
    await request('releases/publish', publish, 409);
    await request('releases/stage', { ...draft, generation });
    await inspect({ ...ar, ...draft }, 409);
    assert.equal((await sync.step(generation, 1)).ready, false);
    await lab(409);
    await inspect({ ...ar, ...draft }, 409);
    assert.equal(calls, 0);
    await inspect(ar, 503);
  } finally { read.indices.analyze = original; }
  while (!(await sync.step(generation)).ready) { /* drain checkpoints */ }
  assert.equal((await status()).ready, true);
  assert.equal((await lab()).revision, draft.revision);
  // Even a sibling with identical analysis cannot borrow this build.
  const sibling = await request('languages/drafts', save);
  await request('revisions/submit', sibling);
  await inspect({ ...ar, ...sibling }, 409);
  const mapping = read.indices.getMapping;
  try {
    read.indices.getMapping = async input => {
      const result = await mapping.call(read.indices, input);
      result.body[input.index].mappings._meta.buildId = 'unowned';
      return result;
    };
    await inspect({ ...ar, ...draft }, 409);
  } finally { read.indices.getMapping = mapping; }
  const staged = active.index.replace(/-g\d+$/, '-g13');
  const changed = await compare({ ...ar, ...draft }, staged);
  assert.equal(tokens(changed, 'normalized')[0], 'أَوْقَــاف');
  assert.deepEqual(tokens(changed, 'normalized').slice(2), ['على', 'علي', '١٢٣', 'ottoman']);
  assert.equal(tokens(changed, 'stemmed')[1], 'الكتب');
  const arabicStop = await compare({ ...ar, ...draft, text: 'في الكتب' }, staged);
  assert.deepEqual(tokens(arabicStop, 'normalized'), ['في', 'الكتب']);
  assert.deepEqual(tokens(arabicStop, 'stemmed'), ['الكتب']);
  const english = await compare({ ...en, ...draft }, staged);
  assert.equal(tokens(english, 'folded')[1], 'musée');
  assert.equal(tokens(english, 'stemmed')[0], 'books');
  const englishStop = await compare({ ...en, ...draft, text: 'The Books ١٢٣ أوقاف' }, staged);
  assert.deepEqual(tokens(englishStop, 'normalized'), ['the', 'books', '123', 'اوقاف']);
  assert.deepEqual(tokens(englishStop, 'stemmed'), ['books', '123', 'اوقاف']);
  assert.deepEqual(await inspect(ar), initial);
  await request('releases/publish', { ...publish, generation });
  await inspect(ar, 409);
  await inspect({ ...ar, release: 'r' + (epoch + 1), ...sibling }, 409);
  assert.deepEqual((await request('languages')).analysis, analysis);
  assert.equal(tokens(await inspect({ ...ar, release: 'r' + (epoch + 1) }), 'stemmed')[1], 'الكتب');
  assert.doesNotMatch(JSON.stringify(await (await fetch(origin + '/api/discovery/config')).json()), /protected|analysis|mappingHash/);
  await request('releases/rollback', { generation: active.generation, epoch: epoch + 1,
    parent: draft.revision, reason: 'Restore original analyzer' });
  assert.deepEqual((await request('languages')).analysis, info.analysis);
  console.log('D13 engine offsets, normalization, protection, draft and partial build isolation, activation and rollback passed');
}
