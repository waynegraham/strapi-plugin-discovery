import assert from 'node:assert/strict';
import { test } from 'node:test';
import plugin from 'strapi-plugin-discovery/strapi-server';

const uid = 'api::search-term-group.search-term-group';
const input = (content, format = 'csv') => ({ format, content });
const csv = input('label,text,behavior\r\n"Sheets, ""A""",Leaf,equivalent\r\n"Sheets, ""A""",وَرَقة,equivalent\r\n');
const confirm = (file, digest) => ({ ...file, digest, confirm: true });
const pack = proposals => input(JSON.stringify({ source: 'test', platformCommit: '1234abcd', contentType: uid, proposals }), 'json');
const classified = groups => input(JSON.stringify({ source: 'test', sha256: '1'.repeat(64), groups }), 'json');
const data = (label, ...terms) => ({ label, terms: terms.map(text => ({ text })) });
const group = (label, ...terms) => ({ label, terms: terms.map(([text, behavior = 'equivalent']) => ({ text, behavior })) });
const proposal = (...args) => ({ status: 'draft', data: data(...args) });
const existing = (documentId, value, published = false) =>
  ({ documentId, publishedAt: published ? new Date() : null, ...value });

// Only the external Strapi boundaries are substituted. Exercise actual admin
// controllers, parsing, decisions, authorization, stale checks and projection.
function host({ behavior, rows = [], enabled = true } = {}) {
  const attributes = { text: { type: 'string' }, ...(behavior && { behavior }) };
  const model = { kind: 'collectionType', options: { draftAndPublish: true }, attributes: {
    label: { type: 'string' }, terms: { type: 'component', repeatable: true, component: 'search.term' },
  } };
  const documents = {
    count: ({ status }) => rows.filter(row => !!row.publishedAt === (status === 'published')).length,
    findMany: ({ status, populate, start, limit }) =>
      rows.filter(row => !!row.publishedAt === (status === 'published')).slice(start, start + limit).map(row => ({
        ...row, terms: row.terms?.map(term => Object.fromEntries(populate.terms.fields.map(field => [field, term[field]]))) ?? null,
      })),
    create: ({ status, data }) => {
      const record = existing('new' + rows.length, data, status !== 'draft');
      rows.push(record);
      return record;
    },
  };
  const sync = { hasReleases: () => enabled, release: () => ({ config: {}, revisionId: 'v1', epoch: 1 }) };
  const checker = { can: { read: () => true, create: () => true }, requiresEntity: { read: () => false, create: () => false } };
  const strapi = {
    db: { metadata: { get: name => ({ tableName: name === uid ? 'groups' : 'terms' }) },
      transaction: async work => work({ trx: { raw: async () => {} } }) },
    config: { get: () => [] }, contentTypes: { [uid]: model }, components: { 'search.term': { attributes } },
    plugin: name => ({ service: () => name === 'content-manager' ? { create: () => checker } : sync }),
    documents: () => documents,
  };
  const controller = plugin.controllers.discovery({ strapi });
  async function request(action, body, expected = 200, id = 42) {
    const ctx = { method: body ? 'POST' : 'GET', state: { user: { id }, userAbility: {} }, request: { body },
      query: {}, set() {} };
    assert.equal(typeof controller[action], 'function', action);
    await controller[action](ctx);
    assert.equal(ctx.status ?? 200, expected, action);
    return ctx.body;
  }
  return { rows, request, checker, model, documents,
    preview: (...args) => request('previewTermImport', ...args),
    create: (...args) => request('createTermDrafts', ...args) };
}

const behavior = { type: 'enumeration', enum: ['equivalent', 'related', 'ambiguous'] };
test('published group refresh excludes every mixed or incomplete classification, even its equivalent subset', async () => {
  const rows = [
    existing('a', group('Keep', ['A'], ['ب']), true),
    existing('b', group('Related', ['C'], ['D'], ['E', 'related']), true),
    existing('c', group('Unsure', ['F'], ['G', 'ambiguous']), true),
    existing('d', data('Missing', 'H', 'I'), true),
  ];
  assert.deepEqual((await host({ behavior, rows }).request('termGroups')).groups,
    [{ id: 'a', label: 'Keep', terms: ['A', 'ب'] }]);
  await host({ behavior: { ...behavior, private: true }, rows }).request('termGroups', undefined, 404);
});

test('quoted CSV draft creation is explicit, preserves Arabic, writes the actor and cannot publish or replay', async () => {
  const { preview, create, rows } = host();
  const { digest, groups, ready } = await preview(csv);
  assert.equal(rows.length, 0);
  assert.equal(ready, 1);
  assert.deepEqual(groups, [{ ...group('Sheets, "A"', ['Leaf'], ['وَرَقة']), reason: 'ready' }]);
  await create({ ...csv, digest }, 400);
  await create({ ...confirm(csv, digest), status: 'published' }, 400);
  await create(confirm(csv, digest), 409, 43);
  await create(confirm({ ...csv, content: csv.content.replace('Leaf', 'Page') }, digest), 409);
  assert.equal(rows.length, 0);
  assert.deepEqual(await create(confirm(csv, digest)), { created: 1 });
  assert.deepEqual(rows, [existing('new0', { ...data('Sheets, "A"', 'Leaf', 'وَرَقة'), createdBy: 42, updatedBy: 42 })]);
  await create(confirm(csv, digest), 409);
  assert.equal((await preview(csv)).groups[0].reason, 'existing');
  assert.equal(rows.length, 1);
});

test('classified files skip whole mixed groups and write only equivalent behavior on a classified host', async () => {
  const { preview, create, rows } = host({ behavior });
  const first = group('A', ['Ink'], ['حبر']);
  const file = classified([first, group('B', ['x'], ['y'], ['z', 'related']), group('C', ['v'], ['w', 'ambiguous'])]);
  const { groups, digest } = await preview(file);
  assert.deepEqual(groups.map(g => g.reason), ['ready', 'mixed', 'mixed']);
  assert.deepEqual(await create(confirm(file, digest)), { created: 1 });
  assert.deepEqual(rows[0].terms, first.terms);
  assert.deepEqual((await preview(input('label,text,behavior\nB,x,equivalent\nB,y,equivalent\nB,z,related'))).groups.map(g => g.reason), ['mixed']);
});

test('legacy draft packs detect collisions against both versions and all competing groups without disclosing stored values', async () => {
  const rows = [existing('a', data('PRIVATE', 'folio  b', 'PRIVATE')),
    existing('a', data('PRIVATE', 'Old', 'Former'), true), existing('b', { label: 'Started', terms: null })];
  const file = pack([proposal('A', 'FOLIO B', 'New'), proposal('B', 'old', 'Other'), proposal('started', 'One', 'Two'),
    proposal('C', 'AA', 'bb'), proposal('D', 'BB', 'CC'), proposal('E', 'É', 'E\u0301'),
    proposal('F', 'alone'), proposal('G', 'على', 'علي'), proposal('H', 'a', 'b'), proposal('h', 'c', 'd')]);
  const { preview, create } = host({ rows });
  const report = await preview(file);
  assert.doesNotMatch(JSON.stringify(report), /PRIVATE/);
  assert.deepEqual(report.groups.map(g => g.reason), ['conflict', 'conflict', 'conflict', 'duplicate', 'duplicate',
    'duplicate', 'invalid', 'ready', 'duplicate', 'duplicate']);
  rows.push(existing('c', data('X', 'على', 'PRIVATE')));
  await create(confirm(file, report.digest), 409);
  assert.equal(rows.length, 4);
});

test('draft-pack provenance is validated but never echoed or copied to the draft', async () => {
  const source = { branch: 'PRIVATE', commit: '2'.repeat(40), seedPath: 'PRIVATE/file.json',
    derivedFrom: 'PRIVATE', sourceSha256AsRecorded: '3'.repeat(64) };
  const file = { source, platformCommit: '1'.repeat(40), contentType: uid, proposals: [proposal('A', 'Alpha', 'ألف')] };
  const { preview, create, rows } = host();
  const request = input(JSON.stringify(file), 'json');
  const report = await preview(request);
  assert.equal(report.ready, 1);
  await create(confirm(request, report.digest));
  assert.doesNotMatch(JSON.stringify([report, rows]), /PRIVATE|platformCommit|sourceSha256/);
  await preview(input(JSON.stringify({ ...file, source: { ...source, commit: 'bad' } }), 'json'), 400);
});

test('rejects unsafe file envelopes, missing classifications, malformed CSV and oversized input before any write', async () => {
  const draft = proposal('A', 'a', 'b');
  const { preview, rows } = host();
  for (const file of [pack([{ ...draft, status: 'published' }]), pack([{ ...draft, documentId: '123' }]),
    pack([{ ...draft, data: group('B', ['b', 'related'], ['c']) }]), classified([data('A', 'x', 'y')]),
    classified([group('B', ['x'], ['y', 'unknown'])]), input('{"source":"PRIVATE"}', 'json'), input('{', 'json'),
    input('label,text\na,b'), input('label,text,behavior\na,b,'), input('label,text,behavior\na,"b,equivalent'),
    input('label,text,behavior\na,b,equivalent,extra'), input('x'.repeat(524289)), input('ع'.repeat(270000)),
    input('label,text,behavior\n'), { ...csv, publish: true }]) {
    const body = await preview(file, 400);
    assert.doesNotMatch(JSON.stringify(body), /PRIVATE/);
  }
  assert.equal(rows.length, 0);
});

test('both actions require a synchronized source, unrestricted read and create grants including component fields', async () => {
  const { preview, create, checker, request, rows } = host({ behavior });
  const { digest } = await preview(csv);
  assert.equal((await request('vocabulary')).canCreateGroups, true);
  for (const action of ['read', 'create']) {
    for (const field of [undefined, 'label', 'terms.text', 'terms.behavior']) {
      checker.can[action] = (_, name) => name !== field;
      assert.equal((await request('vocabulary')).canCreateGroups, false);
      await preview(csv, 403);
      await create(confirm(csv, digest), 403);
    }
    checker.can[action] = () => true;
    checker.requiresEntity[action] = () => true;
    await preview(csv, 403);
    await create(confirm(csv, digest), 403);
    checker.requiresEntity[action] = () => false;
  }
  for (const source of [host({ enabled: false }), host({ behavior: { type: 'integer' } })]) {
    await source.preview(csv, 404);
    await source.create(confirm(csv, digest), 404);
  }
  assert.equal(rows.length, 0);
});

test('an incomplete inventory fails closed and sanitizes errors', async () => {
  const { preview, documents } = host();
  documents.count = () => 2;
  assert.equal((await preview(csv, 503)).error.code, 'search_unavailable');
  documents.findMany = () => { throw new Error('PRIVATE'); };
  assert.doesNotMatch(JSON.stringify(await preview(csv, 503)), /PRIVATE/);
});

test('a full inventory cannot offer a batch that will exceed the snapshot limit', async () => {
  const rows = Array.from({ length: 10000 }, (_, i) => existing('id' + i, { label: 'Draft ' + i, terms: null }));
  const { preview, create } = host({ rows });
  const report = await preview(csv);
  assert.equal(report.ready, 0);
  assert.equal(report.groups[0].reason, 'capacity');
  await create(confirm(csv, report.digest), 409);
  assert.equal(rows.length, 10000);
});
