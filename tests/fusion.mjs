import assert from 'node:assert/strict';

export async function testFusion(app, origin, token, documentId) {
  const plugin = app.plugin('discovery');
  const embedding = plugin.service('embedding');
  const original = embedding.query;
  const read = plugin.service('connection').readClient();
  const search = read.search;
  let calls = 0;
  const send = async (route, body, status = 200) => {
    const response = await fetch(origin + '/discovery/lab/' + route, {
      method: 'POST', body: JSON.stringify(body),
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    });
    const data = await response.json();
    assert.equal(response.status, status, route + ' ' + JSON.stringify(data).slice(0, 180));
    assert.doesNotMatch(JSON.stringify(data), /PRIVATE|_index|_source|vectorAr|vectorEn|127\.0\.0\.1|fingerprint|matched_queries/);
    return data;
  };
  const versions = { corpusVersion: 'd18-vectors', querySetVersion: 'd20-probe' };
  const example = { id: 'one', language: 'en', query: 'manuscript', family: 'book', split: 'dev', task: 'thematic' };
  const filters = { year: [1850, 1850] };
  const selection = { mode: 'hybrid', locale: 'en', filters };
  const compare = (params = {}, status = 200) => send('compare', { ...versions, example, selection, ...params }, status);
  try {
    embedding.query = async query => { calls++; return original(query); };
    await compare({ selection: { ...selection, mode: 'other' } }, 400);
    await compare({ selection: { ...selection, mode: 'lexical' } });
    const exact = await compare({ example: { ...example, query: 'd18-one' } });
    assert.equal(exact.draft.branch, 'identifier');
    assert.equal(calls, 0);
    const result = await compare();
    assert.equal(calls, 1);
    assert.equal(result.active.branch, 'lexical');
    assert.equal(result.draft.branch, 'hybrid');
    assert.deepEqual(result.draft.items.map(i => i.documentId), [documentId]);
    const first = result.draft.items[0];
    assert.equal(first.score, .6 / 61 + .4 / 61);
    assert.equal(first.contributions.lexical.rank, 1);
    assert.equal(first.contributions.semantic.rank, 1);
    assert.ok(first.signals.length);
    const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
    const profile = await fetch(origin + '/discovery/profiles', { headers });
    assert.equal(profile.status, 200);
    const { parent, epoch, defaults, presets, hybridAvailable } = await profile.json();
    assert.equal(hybridAvailable, true, 'Lab can use fusion before Hybrid is published');
    const modes = async () => (await fetch(origin + '/discovery/lab/modes', { headers })).json();
    assert.deepEqual(await modes(), { hybridAvailable: true });
    const enabled = embedding.enabled;
    try {
      embedding.enabled = () => false;
      const unavailable = await fetch(origin + '/discovery/profiles', { headers });
      assert.equal((await unavailable.json()).hybridAvailable, false);
      assert.deepEqual(await modes(), { hybridAvailable: false });
    } finally { embedding.enabled = enabled; }
    assert.equal(calls, 1, 'Loading the editor must not call inference');
    const ranking = { ...defaults, candidateLimit: 1, fusion: { preset: 'discovery', ...presets.discovery } };
    const draft = await fetch(origin + '/discovery/profiles/drafts', {
      method: 'POST', headers, body: JSON.stringify({ parent, epoch, ranking }),
    });
    assert.equal(draft.status, 200);
    const { revision } = await draft.json();
    const tuned = await compare({ selection: { ...selection, revision } });
    assert.equal(tuned.draft.items[0].contributions.semantic.value, .65 / 61);
    assert.notEqual(result.draftId, tuned.draftId);
    const before = calls;
    const keyword = await compare({ selection: { ...selection, ranking: { ...ranking,
      fusion: { preset: 'custom', lexical: 1, semantic: 0 } } } });
    assert.equal(calls, before);
    assert.equal(keyword.draft.items[0].contributions.semantic.value, 0);
    const semantic = { ...selection, mode: 'semantic' };
    const only = await compare({ selection: semantic });
    assert.equal(only.draft.branch, 'semantic');
    assert.deepEqual(only.draft.items[0].signals, []);
    assert.notEqual(only.draftId, result.draftId);
    const unmatched = await compare({ example: { ...example, query: 'astronomy' } });
    assert.equal(unmatched.draft.items[0].contributions.lexical.rank, null);
    assert.equal(unmatched.draft.items[0].score, .4 / 61);
    const empty = await compare({ selection: { ...selection, filters: { year: [1901, 1901] } } });
    assert.equal(empty.draft.branch, 'hybrid');
    assert.deepEqual(empty.draft.items, []);
    // Fail closed on index faults. Only the inference failure may degrade.
    read.search = async function (request) {
      if (request.body.query.knn) throw new Error('PRIVATE engine failure');
      return search.call(this, request);
    };
    assert.ok((await compare({}, 503)).error.requestId);
    read.search = search;
    embedding.query = async () => { throw new Error('PRIVATE timeout'); };
    const degraded = await compare();
    assert.equal(degraded.draft.warning, 'semantic_unavailable');
    assert.equal(degraded.draft.branch, 'lexical');
    assert.deepEqual(degraded.draft.items, degraded.active.items);
    assert.notEqual(degraded.comparisonId, result.comparisonId);
    await compare({ save: { comparisonId: result.comparisonId, grades: [{ documentId, grade: 3 }] } }, 409);
    const failure = await compare({ selection: semantic }, 503);
    assert.equal(failure.error.code, 'search_unavailable');
    assert.ok(failure.error.requestId);
    const report = await send('run', { selection, release: result.release, set: { ...versions,
      queries: [example, { ...example, id: 'two', query: 'D18-ONE' }] } });
    assert.equal(report.mode, 'hybrid');
    assert.equal(report.fallback.overall.count, 1);
    assert.equal(report.withoutFallback.overall.count, 1);
    assert.deepEqual(report.branches, { identifier: 1, lexical: 1, semantic: 0, hybrid: 0 });
    console.log('D20 filtered RRF, one inference, keyword and code bypass, outage, semantic 503 and fallback metrics passed');
  } finally {
    embedding.query = original;
    read.search = search;
  }
}
