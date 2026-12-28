import assert from 'node:assert/strict';

export async function seedPaging(app) {
  const published = { status: 'published' };
  const theme = await app.documents('api::theme.theme').create({
    ...published, data: { labelEn: 'Ornament', labelAr: 'زخرفة' },
  });
  for (const n of [1, 2, 3]) {
    await app.documents('api::work.work').create({ ...published, data: {
      iabCode: 'PAGE-' + n, titleAr: 'لوحة مزخرفة ' + n, titleEn: 'Lacquer panel ' + n,
      originEn: 'Port ' + n, originAr: 'ميناء ' + n,
      themes: [theme.documentId], earliestDate: 1500, latestDate: 1520, reviewNotes: 'PRIVATE',
    } });
  }
  return theme.documentId;
}

export async function testPaging(app, origin, token, search, preview, themeId, browser) {
  const plugin = app.plugin('discovery');
  const provider = plugin.service('embedding');
  const query = provider.query;
  const config = async () => (await (await fetch(origin + '/api/discovery/config')).json()).profiles;
  const api = async (path, data, status = 200) => {
    const response = await fetch(origin + '/discovery/' + path, {
      method: data ? 'POST' : 'GET', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    const result = await response.json();
    assert.equal(response.status, status, path + JSON.stringify(result).slice(0, 120));
    return result;
  };
  const modes = ['hybrid','semantic'];
  const { defaults } = await api('profiles');
  const publish = async candidateLimit => {
    const active = await api('releases');
    const parent = { parent: active.revision, epoch: active.epoch };
    const config = { ...active.config, rankedProfiles: modes, ranking: { ...defaults, candidateLimit } };
    if (candidateLimit === 2) {
      const { facets } = await api('fields');
      config.schemaVersion = 2;
      config.facets = [...facets, { kind: 'term', key: 'custom_port', en: 'Port', ar: 'ميناء', visible: true,
        limit: 5, fallback: 'sibling', binding: { path: 'originEn', en: 'originEn', ar: 'originAr' } }];
    }
    const { id } = await api('revisions', { ...parent, config });
    const revision = { revision: id };
    assert.equal((await api('revisions/submit', revision)).impact, 'query');
    await preview({ profile: 'hybrid', query: 'panel' }, 400);
    await api('releases/publish', { ...parent, ...revision, reason: 'Test ranked pages' });
    return () => api('releases/rollback', { parent: id, epoch: parent.epoch + 1,
      generation: active.generation, reason: 'Restore lexical profile' });
  };
  const restore = await publish(2);
  assert.deepEqual(await config(), ['lexical', ...modes]);
  const request = { profile: 'hybrid', query: 'panel', locale: 'ar', pageSize: 1, facets: ['themeIds'],
    filters: { themeIds: [themeId], year: [1520, 1520] } };
  const run = (extra = {}, status) => search({ ...request, ...extra }, status);
  const first = await run();
  assert.equal(first.meta.scope, 'candidates');
  assert.equal(first.meta.candidateLimit, 2);
  assert.equal(first.meta.effectiveMode, 'hybrid');
  assert.ok(first.meta.total >= 2 && first.meta.total <= 3);
  assert.deepEqual(first.facets.themeIds, [{ id: themeId, count: first.meta.total, label: 'زخرفة', locale: 'ar' }]);
  assert.doesNotMatch(JSON.stringify(first), /score|contributions|fingerprint|vector|_source|elapsedMs/);
  const next = { snapshot: first.meta.snapshot, page: 2 };
  await preview({ ...request, ...next }, 409);
  await preview({ ...request, page: 2 }, 409);
  const semantic = await preview({ ...request, profile: 'semantic' });
  assert.equal(semantic.meta.total, 2);
  assert.equal(semantic.facets.themeIds[0].count, 2);
  assert.equal(semantic.meta.effectiveMode, 'semantic');
  const ports = await preview({ ...request, query: '', facets: ['custom_port'] });
  assert.equal(ports.facets.custom_port.length, 3);
  for (const { id, label } of ports.facets.custom_port) {
    const restricted = await preview({ ...request, profile: 'semantic', facets: ['custom_port'],
      filters: { ...request.filters, custom_port: [id] } });
    assert.equal(restricted.meta.total, 1);
    assert.equal(restricted.facets.custom_port[0].label, label);
    assert.equal(restricted.items[0].identifier, 'PAGE-' + label.at(-1));
  }
  let calls = 0;
  provider.query = async () => { calls++; throw new Error('PRIVATE timeout'); };
  try {
    const found = [first.items[0].documentId];
    for (let page = 2; page <= first.meta.total; page++) {
      const response = await run({ ...next, page });
      assert.equal(response.meta.snapshot, next.snapshot);
      assert.equal(response.meta.exhausted, page === first.meta.total);
      assert.deepEqual(response.facets, first.facets);
      found.push(response.items[0].documentId);
    }
    assert.equal(new Set(found).size, first.meta.total);
    assert.equal(calls, 0);
    const byCode = await preview({ ...request, query: 'page-1' });
    assert.equal(byCode.meta.effectiveMode, 'lexical');
    assert.equal(byCode.meta.total, 1);
    assert.equal((await preview({ ...request, query: '' })).meta.effectiveMode, 'browse');
    assert.equal(calls, 0);
    const fallback = await preview(request);
    assert.equal(fallback.meta.warning, 'semantic_unavailable');
    assert.equal(fallback.meta.scope, 'all');
    assert.equal(fallback.meta.total, 3);
    await preview({ ...request, profile: 'semantic' }, 503);
    provider.query = query;
    const resumed = await preview({ ...request, page: 2, snapshot: fallback.meta.snapshot });
    assert.equal(resumed.meta.warning, fallback.meta.warning);
    assert.deepEqual(resumed.facets, fallback.facets);
  } finally { provider.query = query; }
  await restore();
  await run(next, 409);
  const rollback = await publish(100);
  if (browser) await browser();

  // Withdraw a page-one Work between semantic and keyword reads. Leave its
  // indexed text and vectors intact so both branches encounter the stale hit.
  const pageOne = await run();
  assert.equal(pageOne.meta.total, 3);
  assert.equal(pageOne.facets.themeIds[0].count, 3);
  const { documentId } = pageOne.items[0];
  const works = app.documents('api::work.work');
  const projection = plugin.service('workProjection');
  const readMany = projection.readMany;
  let withdrawn = false;
  projection.readMany = async ids => {
    const records = await readMany(ids);
    if (!withdrawn && records.has(documentId)) {
      withdrawn = true;
      await works.unpublish({ documentId });
    }
    return records;
  };
  try {
    const during = await run({ pageSize: 3 });
    assert.ok(withdrawn);
    assert.equal(during.meta.effectiveMode, 'hybrid');
    assert.equal(during.meta.total, 2);
    assert.equal(during.facets.themeIds[0].count, 2);
    assert.equal(during.items.length, 2);
    assert.ok(during.items.every(item => item.documentId !== documentId));
  } finally {
    projection.readMany = readMany;
  }
  const stale = { snapshot: pageOne.meta.snapshot, page: 2 };
  const rejected = await run(stale, 409);
  assert.ok(rejected.error.requestId);
  assert.deepEqual(rejected, { error: { code: 'results_changed', requestId: rejected.error.requestId } });
  await works.publish({ documentId });

  const selected = { profile: 'semantic', query: 'manuscript', locale: 'ar', filters: { year: [1850, 1850] } };
  const before = await preview(selected);
  assert.equal(before.items[0].locale, 'ar');
  return async () => {
    const invalid = await preview({ ...selected, snapshot: before.meta.snapshot }, 409);
    assert.doesNotMatch(JSON.stringify(invalid), /items|snippet|facet|مصحف/);
    const after = await preview(selected);
    assert.equal(after.items[0].locale, 'en');
    assert.doesNotMatch(JSON.stringify(after), /مصحف|سحب|تحديث/);
    await rollback();
    console.log('D21 published modes, bounded counts, pinned pages, outage, release change and withdrawal passed');
  };
}
