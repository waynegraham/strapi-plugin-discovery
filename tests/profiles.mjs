import assert from 'node:assert/strict';
import { login } from './access.mjs';
import { testFieldRanking } from './field-ranking.mjs';
import { testLab } from './lab.mjs';

export async function testProfiles(app, origin, client, search) {
  const plugin = app.plugin('discovery');
  const sync = plugin.service('publicationSync');
  const active = await sync.release();
  const role = await app.db.query('admin::role').findOne({ where: { code: 'strapi-super-admin' } });
  const editor = token => async (path, body, expected = 200) => {
    const response = await fetch(origin + '/discovery/' + path, {
      method: body ? 'POST' : 'GET', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await response.json();
    assert.equal(response.status, expected, path + ' ' + JSON.stringify(data).slice(0, 300));
    assert.doesNotMatch(JSON.stringify(data), /PRIVATE|_index|_source|matched_queries|127\.0\.0\.1|match_phrase/);
    return data;
  };
  const api = editor(await login(app, origin, role));
  const info = await api('profiles');
  assert.equal(info.hybridAvailable, false, 'A keyword generation cannot use fusion');
  const { parent, epoch, release, defaults } = info;
  assert.deepEqual(info.ranking, defaults);
  const base = { parent, epoch };
  const query = { query: 'Amber', locale: 'en', release };
  const preview = (value = {}, status) => api('profiles/preview', { ...query, ...value }, status);
  const ranking = { ...defaults, boosts: { ...defaults.boosts, title: 1, description: 18 },
    fusion: { preset: 'precise', ...info.presets.precise }, candidateLimit: 2 };
  for (const change of [
    { mode: 'semantic' }, { mode: 'hybrid' }, { candidateLimit: 501 }, { language: 'fr' }, { extra: 1 },
    { boosts: { ...ranking.boosts, reviewNotes: 7 } }, { boosts: { ...ranking.boosts, title: -1 } },
    { fusion: { ...ranking.fusion, preset: 'discovery' } },
    { fusion: { preset: 'custom', lexical: 0.5, semantic: 0.35 } },
  ]) {
    const invalid = { ...ranking, ...change };
    await preview({ ranking: invalid }, 400);
    await api('profiles/drafts', { ...base, ranking: invalid }, 400);
    await api('revisions', { ...base, config: { ...active.config, ranking: invalid } }, 400);
  }
  const works = app.documents('api::work.work');
  const create = async (code, titleEn, titleAr, descriptionEn, descriptionAr) => {
    const { documentId } = await works.create({ status: 'published', data: {
      iabCode: code, titleEn, titleAr, descriptionEn, descriptionAr, reviewNotes: 'PRIVATE',
    } });
    const doc = await plugin.service('workProjection').read(documentId);
    await client.index({ index: active.index, id: doc._id, body: doc._source, refresh: true });
    return documentId;
  };
  const a = await create('RANK-1', 'Amber drawing', 'رسم كهرمان', 'Ink sketch', 'رسم بالحبر');
  const b = await create('RANK-2', 'Gold vessel', 'إناء ذهبي', 'Amber bowl', 'وعاء كهرمان');
  const order = response => response.items.map(i => i.documentId);
  const draft = await api('profiles/drafts', { ...base, ranking });
  const other = await api('revisions', { ...base, config: {
    ...active.config, ranking, snippetLength: active.config.snippetLength === 200 ? 201 : 200,
  } });
  await api('profiles?revision=' + other.id, undefined, 409);
  await preview({ revision: other.id }, 409);
  const reopened = await api('profiles?revision=' + draft.revision);
  assert.deepEqual(reopened.ranking, ranking);
  await preview({ ...draft, ranking: defaults }, 400);
  await preview({ release: 'stale' }, 409);
  const edited = await preview({ ranking });
  const profileId = edited.profileId;
  for (const [script, text] of [['en', 'Amber'], ['ar', 'كهرمان'], ['mixed', 'Amber كهرمان']]) {
    const control = await preview({ query: text });
    const tuned = await preview({ ...draft, query: text });
    assert.deepEqual(order(control), [a, b]);
    assert.deepEqual(order(tuned), [b, a]);
    assert.equal(tuned.profileId, profileId);
    assert.equal(tuned.revision, draft.revision);
    assert.ok(tuned.items[0].signals.some(s => s.field === 'description' && s.boost === 18));
    assert.ok(tuned.items[1].signals.some(s => s.field === 'title' && s.boost === 1));
    console.log('D15 work-profile-fixture-v1', script, 'work-bm25-v1 -> description-v1',
      control.items.map(i => i.score), tuned.items.map(i => i.score));
  }
  assert.equal((await preview({ ranking: { ...ranking, language: 'ar' } })).items[0].signals[0].boost, 13.5);
  assert.equal((await preview({ query: 'RANK-1', ...draft })).items[0].signals[0].field, 'identifier');
  assert.ok((await preview({ query: 'Amber drawing' })).items[0].signals.some(s => s.field === 'exactTitle'));
  assert.ok((await preview({ query: 'Shared name' })).items[0].signals.some(s => s.field === 'institution'));
  const short = { ...ranking, candidateLimit: 1 };
  assert.equal((await preview({ ranking: short })).items.length, 1);
  assert.equal((await api('revisions/submit', draft)).impact, 'query');
  const lab = await testLab(app, origin, draft, release, a, b);
  assert.deepEqual(order(await search({ query: 'Amber' })), [a, b]);
  const limited = await api('profiles/drafts', { ...base, ranking: short });
  await api('revisions/submit', limited);
  await api('releases/publish', { ...base, ...limited, reason: 'Test lexical controls' });
  assert.equal((await sync.release()).generation, active.generation);
  const internal = await plugin.service('workSearch').search({ query: 'Amber' });
  assert.equal(internal.items.length, 1);
  assert.equal(internal.total, 2);
  const live = await search({ query: 'Amber' });
  assert.deepEqual(order(live), [b, a]);
  assert.equal(live.meta.total, 2);
  assert.doesNotMatch(JSON.stringify(live), /signals|boost|ranking|score|fusion|profileId/);
  await preview(draft, 409);
  await lab.stale();
  await api('releases/rollback', { parent: limited.revision, epoch: epoch + 1, generation: active.generation,
    reason: 'Restore pilot profile' });
  assert.deepEqual(order(await search({ query: 'Amber' })), [a, b]);
  await works.update({ documentId: b, status: 'published', data: { titleAr: null, descriptionAr: null } });
  const stale = await preview({ query: 'كهرمان', release: 'r' + (epoch + 2), ranking });
  assert.deepEqual(order(stale), [a]);
  await lab.withdrawn();
  console.log('D15 typed controls, immutable preview, explanations, candidate window, full totals and rollback passed');
  // Keep the field evidence and its editor quota separate from the browser fixture.
  if (process.argv[2] === 'test') await testFieldRanking(app, client, editor(await login(app, origin, role)));
}
