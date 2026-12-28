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

function rankingHost(policy, middleware = () => {}) {
  const scalar = { type: 'string' };
  const collection = attributes => ({ kind: 'collectionType', options: { draftAndPublish: true }, attributes });
  const relation = target => ({ type: 'relation', relation: 'oneToOne', target });
  const models = {
    'api::work.work': collection({
      titleEn: scalar, titleAr: scalar, iabCode: scalar, originEn: { type: 'text' }, originAr: scalar,
      agentCredits: { type: 'component', component: 'shared.agent-credit', repeatable: true },
    }),
    'api::agent.agent': collection({ nameEn: scalar, nameAr: scalar, biographyEn: scalar }),
    'api::agent-role.agent-role': collection({ labelEn: scalar, labelAr: scalar }),
  };
  const credit = { attributes: {
    agent: relation('api::agent.agent'), agent_role: relation('api::agent-role.agent-role'),
  } };
  const { documentId, iabCode, publishedAt, titleEn, titleAr } = work;
  const agent = { documentId: 'a1', publishedAt, nameEn: '<em>Mary</em>', nameAr: 'مَريم', biographyEn: 'PRIVATE' };
  const role = { documentId: 'r1', publishedAt, labelEn: '  cREAtor ', labelAr: 'PRIVATE' };
  const row = { documentId, iabCode, publishedAt, titleEn, titleAr,
    originEn: 'Tunis <script>PRIVATE</script>', originAr: '<b>تونس</b>',
    agentCredits: [{ agent, agent_role: role }] };
  const queries = [];
  const hidden = [];
  function result(query) {
    queries.push(structuredClone(query));
    middleware(query);
    return row;
  }
  const strapi = {
    plugin: () => ({ config: key => key === 'rankingSources' ? policy : undefined }),
    config: { get: () => hidden }, components: { 'shared.agent-credit': credit }, contentType: uid => models[uid],
    // Middleware returns extra columns even when the selection omitted them.
    documents: () => ({
      findOne: async query => result(query),
      findMany: async query => [result(query)],
    }),
  };
  return { ...adapter({ strapi }), hidden, models, credit, row, agent, role, queries };
}

test('creator and origin require separate opt-ins even with a compatible host', async () => {
  for (const [policy, kinds] of [[undefined, []], [{ creatorRoles: [] }, []],
    [{ origin: true }, ['origin']], [{ creatorRoles: ['Artist', 'Creator'] }, ['creator']]]) {
    const { read, project, row, queries } = rankingHost(policy);
    const record = await read('w1');
    assert.deepEqual(project(row), record);
    assert.deepEqual(record._source.authorities?.map(a => a.kind) ?? [], kinds);
    assert.equal(queries[0].fields.includes('originEn'), kinds.includes('origin'));
    assert.equal(!!queries[0].populate.agentCredits, kinds.includes('creator'));
  }
});

test('ranking uses plain localized text and a published matching role on the same credit', async () => {
  const { read, readMany, row, agent, role, queries } = rankingHost({ origin: true, creatorRoles: ['Creator'] });
  const other = { ...agent, documentId: 'a2', nameEn: 'PRIVATE' };
  row.agentCredits.push(
    { agent: other, agent_role: { ...role, labelEn: 'Co-Creator', labelAr: 'Creator' } },
    { agent: other, agent_role: { ...role, publishedAt: null } },
    { agent: { ...other, publishedAt: null }, agent_role: role },
    { agent: other, agent_role: null }, { agent: null, agent_role: role },
    { agent, agent_role: role },
  );
  const record = await read('w1');
  assert.deepEqual((await readMany(['w1'])).get('w1'), record);
  assert.deepEqual(record._source.authorities, [
    { kind: 'creator', documentId: 'a1', label: { ar: 'مَريم', en: 'Mary' } },
    { kind: 'origin', documentId: 'w1', label: { ar: 'تونس', en: 'Tunis' } },
  ]);
  assert.doesNotMatch(JSON.stringify(record), /PRIVATE|agent_role|creatorIds|originIds|r1/);
  for (const query of queries) {
    assert.equal(query.status, 'published');
    const { agent, agent_role } = query.populate.agentCredits.populate;
    assert.deepEqual(agent.fields, ['documentId', 'publishedAt', 'nameAr', 'nameEn']);
    assert.deepEqual(agent_role.fields, ['documentId', 'publishedAt', 'labelEn']);
  }
  row.titleAr = null;
  assert.deepEqual((await read('w1'))._source.authorities.map(a => a.label), [{ en: 'Mary' }, { en: 'Tunis' }]);
  row.originEn = '<span hidden>PRIVATE</span>';
  agent.nameEn = null;
  assert.equal((await read('w1'))._source.authorities, undefined);
});

test('recheck ranking fields, component and both relation schemas on every published read', async () => {
  const policy = { origin: true, creatorRoles: ['Creator'] };
  const { read, readMany, models, credit, queries, hidden } = rankingHost(policy, query => {
    query.fields.push('originAr');
    query.populate.agentCredits?.populate.agent.fields.push('nameEn');
  });
  const root = models['api::work.work'];
  const agent = models['api::agent.agent'];
  const role = models['api::agent-role.agent-role'];
  hidden.push('originAr');
  agent.options.privateAttributes = ['nameEn'];
  const record = await read('w1');
  assert.deepEqual(record._source.authorities.map(a => a.label), [{ ar: 'مَريم' }, { en: 'Tunis' }]);
  assert.deepEqual((await readMany(['w1'])).get('w1'), record);
  assert.ok(!queries[0].fields.includes('originAr'));
  assert.ok(!queries[0].populate.agentCredits.populate.agent.fields.includes('nameEn'));
  root.attributes.originEn = { type: 'integer' };
  for (const [target, patch] of [
    [root.attributes.agentCredits, { private: true }], [root.attributes.agentCredits, { repeatable: false }],
    [root.attributes.agentCredits, { component: 'other.credit' }], [credit, { options: { privateAttributes: ['agent'] } }],
    [credit.attributes.agent_role, { private: true }], [credit.attributes.agent, { target: 'api::other.other' }],
    [credit.attributes.agent_role, { relation: 'oneToMany' }], [role.options, { draftAndPublish: false }],
    [agent.options, { draftAndPublish: false }], [role.attributes, { labelEn: { type: 'password' } }],
    [agent.attributes, { nameAr: { type: 'json' } }],
  ]) {
    const original = { ...target };
    Object.assign(target, patch);
    assert.equal((await readMany(['w1'])).get('w1')._source.authorities, undefined);
    assert.equal(queries.at(-1).populate.agentCredits, undefined);
    assert.ok(!queries.at(-1).fields.includes('originEn'));
    for (const key of Object.keys(patch)) delete target[key];
    Object.assign(target, original);
  }
});
