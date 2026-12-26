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
    db: { metadata: { get: () => ({ attributes: { documentId: text } }) } },
    config: { get: () => hidden },
    contentType: uid => schemas[uid] && ({ options: { draftAndPublish: true }, attributes: schemas[uid] }),
    plugin: () => ({ service: () => ({
      enabled: () => true, release: async () => ({ revisionId: 'example', epoch: 1,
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
