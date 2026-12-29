import assert from 'node:assert/strict';
import test from 'node:test';
import plugin from 'strapi-plugin-discovery/strapi-server';

function host() {
  const text = { type: 'string' };
  const gallery = 'api::gallery.gallery';
  const edition = 'api::biennale-edition.biennale-edition';
  const relation = target => ({ type: 'relation', target, relation: 'manyToOne' });
  const schemas = {
    'api::work.work': { gallery: relation(gallery), earliestDate: { type: 'integer' }, latestDate: { type: 'integer' },
      reviewNotes: { ...text, private: true } },
    [gallery]: { parent: relation(gallery), biennale_edition: relation(edition), nameAr: text, nameEn: text },
    [edition]: { titleAr: text, titleEn: text },
  };
  const hidden = [];
  const strapi = {
    store: () => ({ get: async () => null }),
    db: { metadata: { get: () => ({ attributes: { documentId: text } }) } },
    config: { get: () => hidden },
    contentType: uid => schemas[uid] && ({ options: { draftAndPublish: true }, attributes: schemas[uid] }),
    plugin: () => ({ service: () => ({
      fieldStream: () => 'test', enabled: () => true, hasReleases: () => true, release: async () => ({ revisionId: 'example', epoch: 1,
        config: { schemaVersion: 2, facets: [] } }),
    }) }),
  };
  const api = plugin.controllers.discovery({ strapi });
  return { hidden, schemas, async read(key) {
    const ctx = { query: {}, state: { user: { id: 1 } }, set() {} };
    await api.fields(ctx);
    assert.doesNotMatch(JSON.stringify(ctx.body), /reviewNotes/);
    return ctx.body.paths.find(p => p.key === key);
  } };
}

test('an approved nested binding checks every relation target and the published label path', async () => {
  const { hidden, schemas, read } = host();
  assert.deepEqual(await read('editionIds'), { key: 'editionIds', path: 'gallery.biennale_edition.documentId' });
  hidden.push('titleAr');
  assert.equal((await read('editionIds')).problemPath, 'gallery.biennale_edition.titleAr');
  hidden.pop();
  schemas['api::gallery.gallery'].biennale_edition.target = 'api::other.other';
  assert.equal((await read('editionIds')).issue, 'shape');
  assert.equal((await read('editionIds')).problemPath, 'gallery.biennale_edition');
  schemas['api::work.work'].gallery.private = true;
  assert.equal((await read('editionIds')).problemPath, 'gallery');
});

test('year facets require a complete, public integer pair', async () => {
  const { schemas, read } = host();
  assert.equal((await read('year')).issue, undefined);
  schemas['api::work.work'].latestDate.type = 'date';
  assert.equal((await read('year')).problemPath, 'latestDate');
  delete schemas['api::work.work'].earliestDate;
  assert.equal((await read('year')).issue, 'missing');
});

test('custom source policy checks nested types, private attributes, publication and approved display fields', async () => {
  const uid = 'api::maker.maker';
  const work = 'api::work.work';
  const text = { type: 'string' };
  const maker = { type: 'relation', relation: 'manyToMany', target: uid };
  const schemas = {
    [work]: { titleEn: text, titleAr: text, makers: maker, unknown: text },
    [uid]: { nameEn: text, nameAr: text, second: text, secret: { ...text, private: true }, role: text },
  };
  const policy = [{ path: 'makers', target: uid, en: ['nameEn', 'second', 'secret'], ar: ['nameAr'], conditions: ['role'] }];
  plugin.config.validator({ facetSources: policy });
  for (const facetSources of [[...policy, ...policy], [{ ...policy[0], path: 'makers.*' }],
    [{ ...policy[0], target: 'admin::user' }], [{ ...policy[0], en: ['constructor'] }]])
    assert.throws(() => plugin.config.validator({ facetSources }));
  const hidden = [];
  const options = { draftAndPublish: true };
  const strapi = {
    store: () => ({ get: async () => null }),
    db: { metadata: { get: () => ({ attributes: { documentId: text } }) } },
    config: { get: () => hidden },
    contentType: name => schemas[name] && { kind: 'collectionType', options, attributes: schemas[name] },
    plugin: () => ({ config: key => key === 'facetSources' ? policy : undefined, service: () => ({
      fieldStream: () => 'test', enabled: () => true, hasReleases: () => true, release: async () => ({ epoch: 1, config: { schemaVersion: 2, facets: [] } }),
    }) }),
  };
  const api = plugin.controllers.discovery({ strapi });
  async function read() {
    const ctx = { query: {}, state: { user: { id: 12 } }, set() {} };
    await api.fields(ctx);
    assert.doesNotMatch(JSON.stringify(ctx.body), /secret|unknown/);
    return ctx.body.sources;
  }
  assert.deepEqual((await read())[0].en, ['nameEn', 'second']);
  policy[0].requiresApproval = true;
  assert.deepEqual(await read(), [], 'A new candidate must be approved before editors see it');
  delete policy[0].requiresApproval;
  hidden.push('role');
  assert.deepEqual((await read())[0].conditions, []);
  maker.target = 'api::other.other';
  assert.deepEqual(await read(), []);
  maker.target = uid;
  options.draftAndPublish = false;
  assert.deepEqual(await read(), []);
});
