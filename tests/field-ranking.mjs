import assert from 'node:assert/strict';

const versions = { corpusVersion: 'work-field-ranking-v1', querySetVersion: 'field-lookups-v1' };
const ids = result => result.items.map(item => item.documentId);
const signal = (item, field, boost, term) => assert.ok(item.signals.some(s =>
  s.field === field && s.boost === boost && s.term === term), JSON.stringify(item));

export async function testFieldRanking(app, client, api) {
  const plugin = app.plugin('discovery');
  const sync = plugin.service('publicationSync');
  const { index, generation, config } = await sync.release();
  assert.match(index, /^discovery-[0-9a-f]{16}-smoke-works-v1-g\d+$/);
  const { parent, epoch, release, defaults, boostFields } = await api('profiles');
  assert.deepEqual(boostFields.sort(), ['creator', 'institution', 'origin', 'theme']);
  assert.ok(!('overrides' in defaults));
  const preview = (query, changes, status) =>
    api('profiles/preview', { release, locale: 'en', query, ...changes }, status);
  const ranking = { ...defaults, overrides: { creator: 7, origin: 4, theme: 20 } };
  for (const overrides of [{ reviewNotes: 7 }, { subject: 3 }, { creator: 0 }, { origin: 20.1 }, { theme: '5' }, { gallery: 4 }]) {
    // Gallery is a valid override on other hosts but absent from this schema.
    const status = 'gallery' in overrides ? 409 : 400;
    const invalid = { ...defaults, overrides };
    await preview('Zahir', { ranking: invalid }, status);
    await api('profiles/drafts', { parent, epoch, ranking: invalid }, status);
    await api('revisions', { parent, epoch, config: { ...config, ranking: invalid } }, status);
  }

  const published = { status: 'published' };
  const create = async (kind, data) => (await app.documents('api::' + kind + '.' + kind)
    .create({ ...published, data })).documentId;
  async function refresh(documentId) {
    const record = await plugin.service('workProjection').read(documentId);
    await client.index({ index, id: record._id, body: record._source, refresh: true });
  }
  const artist = await create('agent', { nameEn: 'Zāhir', nameAr: 'زاهر' });
  const source = await create('work', {
    iabCode: 'D15-SOURCE', titleEn: 'Stone tablet', titleAr: 'لوح حجري',
    originEn: 'Nishapur', originAr: 'نيسابور', reviewNotes: 'PRIVATE',
    themes: [await create('theme', { labelEn: 'Falconry', labelAr: 'الصقارة' })],
    agentCredits: [
      { agent: artist, agent_role: await create('agent-role', { labelEn: 'Artist' }) },
      { agent: await create('agent', { nameEn: 'Farid' }), agent_role: await create('agent-role', { labelEn: 'Editor' }) },
    ],
  });
  const mention = await create('work', {
    iabCode: 'D15-MENTION', titleEn: 'Falconry guide', titleAr: 'دليل الصقارة',
    descriptionEn: 'Notes about Zahir', descriptionAr: 'ملاحظات عن زاهر',
  });
  await refresh(source);
  await refresh(mention);

  const draft = await api('profiles/drafts', { parent, epoch, ranking });
  assert.deepEqual((await api('profiles?revision=' + draft.revision)).ranking, ranking);
  const control = await preview('Falconry');
  assert.deepEqual(await preview('Falconry', { ranking: defaults }), control);
  assert.deepEqual((await preview('Falconry', { ranking: { ...defaults, overrides: {} } })).items, control.items);
  const tuned = await preview('Falconry', draft);
  assert.notEqual(control.profileId, tuned.profileId);
  const hit = (result, id) => result.items.find(item => item.documentId === id);
  signal(hit(control, source), 'theme', defaults.boosts.subject);
  signal(hit(tuned, source), 'theme', ranking.overrides.theme);
  assert.ok(hit(tuned, source).score > hit(control, source).score);
  assert.equal(hit(tuned, mention).score, hit(control, mention).score);
  assert.deepEqual(ids(await preview('Zahir')), [mention]);
  assert.deepEqual(ids(await preview('Nishapur')), []);
  assert.ok(ids(await preview('زاهر', draft)).includes(source));
  // The artist role on one credit must never admit the editor on another.
  assert.deepEqual(ids(await preview('Farid', draft)), []);
  const mixed = 'Zahir نيسابور';
  const combined = await preview(mixed, draft);
  assert.deepEqual(ids(combined), [source]);
  signal(combined.items[0], 'creator', 7);
  signal(combined.items[0], 'origin', 4);

  // Known-item judgments for field lookups. The guide merely mentions the
  // artist and shares the theme's wording. Let Lab measure both actual orders.
  const queries = [
    ['mixed', 'creator-origin', mixed], ['en', 'theme', 'Falconry'], ['ar', 'theme', 'الصقارة'],
    ['en', 'creator', 'Zahir'], ['ar', 'creator', 'زاهر'], ['en', 'origin', 'Nishapur'], ['ar', 'origin', 'نيسابور'],
  ].map(([language, task, query]) => ({
    id: task + '-' + language, family: task, language, task, query, split: 'dev',
    judgments: [{ documentId: source, grade: 3 }, { documentId: mention, grade: 0 }],
  }));
  const selection = { ...draft, locale: 'ar' };
  const compare = example => api('lab/compare', { ...versions, selection, example });
  const joint = await compare(queries[0]);
  assert.deepEqual(joint.active.items, []);
  assert.deepEqual(ids(joint.draft), [source]);
  signal(joint.draft.items[0], 'creator', 7, 'Zahir');
  signal(joint.draft.items[0], 'origin', 4, 'نيسابور');
  const labels = await compare(queries[1]);
  assert.deepEqual(ids(labels.active), ids(control));
  assert.deepEqual(ids(labels.draft), ids(tuned));
  signal(hit(labels.active, source), 'theme', defaults.boosts.subject, 'Falconry');
  signal(hit(labels.draft, source), 'theme', 20, 'Falconry');
  signal(hit(labels.draft, mention), 'title', defaults.boosts.title, 'Falconry');
  const explain = result => result.items.map(({ identifier, rank, score, signals }) => ({ identifier, rank, score, signals }));
  console.log('D15 Falconry', JSON.stringify({ active: explain(labels.active), draft: explain(labels.draft) }));
  const report = await api('lab/run', { set: { ...versions, queries }, release, selection });
  assert.equal(report.overall.count, queries.length);
  assert.equal(report.overall.unjudged, 0);
  assert.deepEqual(report.byLanguage.map(row => row.value), ['ar', 'en', 'mixed']);
  assert.notEqual(report.activeId, report.draftId);
  const { corpusId, profile, activeId, draftId, byLanguage } = report;
  assert.deepEqual([activeId, draftId], [labels.activeId, labels.draftId]);
  console.log('D15 field ranking', JSON.stringify({ ...versions, release, corpusId, profile, activeId, draftId, byLanguage }));

  // Exercise the public controller with a separate synthetic client so the
  // harness's shared loopback quota stays available for the paging tests.
  async function live() {
    const body = { query: mixed, locale: 'ar', facets: ['themeIds'] };
    const ctx = { request: { body }, ip: '192.0.2.15', query: {}, set() {} };
    await plugin.controller('discovery').search(ctx);
    assert.ok(!ctx.body.error, JSON.stringify(ctx.body));
    assert.doesNotMatch(JSON.stringify(ctx.body), /PRIVATE|overrides|signals|boost|score|agentCredits|Zāhir|نيسابور/);
    return ctx.body;
  }
  assert.equal((await api('revisions/submit', draft)).impact, 'query');
  assert.deepEqual(ids(await live()), []);
  await api('releases/publish', { parent, epoch, ...draft, reason: 'Verify field weights' });
  assert.equal((await sync.release()).generation, generation);
  await preview(mixed, draft, 409);
  const result = await live();
  assert.deepEqual(ids(result), [source]);
  assert.equal(result.facets.themeIds[0].label, 'الصقارة');
  await api('releases/rollback', { parent: draft.revision, epoch: epoch + 1, generation, reason: 'Restore group weights' });
  assert.deepEqual(ids(await live()), []);

  const restored = { release: (await api('profiles')).release, ranking };
  await app.documents('api::work.work').update({ ...published, documentId: source, data: { titleAr: null } });
  await refresh(source);
  assert.deepEqual(ids(await preview('زاهر', restored)), [mention]);
  assert.deepEqual(ids(await preview('نيسابور', restored)), []);
  assert.deepEqual(ids(await preview('Zahir Nishapur', restored)), [source]);
  await app.documents('api::agent.agent').update({ ...published, documentId: artist, data: { nameEn: 'Nasrin' } });
  assert.deepEqual(ids(await preview('Zahir Nishapur', restored)), [], 'Suppress the stale creator before reindexing');
  await refresh(source);
  assert.deepEqual(ids(await preview('Zahir', restored)), [mention]);
  assert.deepEqual(ids(await preview('Nasrin', restored)), [source]);
}
