import assert from 'node:assert/strict';
import { query, projectWork, relationFields } from '../scripts/platform-index.mjs';
import { buildIndex } from '../scripts/reindex.mjs';

// Temporary tables in the disposable test database model both versions of a Work.
// Only the published row has an eligible institution. Hidden and draft links must stay out.
export async function testPlatformProjection(app, reader, node, alias) {
  const works = await app.db.connection.transaction(async trx => {
    await trx.raw(`
      CREATE TEMP TABLE works ON COMMIT DROP AS
        SELECT id, 'work1' AS document_id, 'T1' AS iab_code, 'Book' AS title_en, 'كتاب' AS title_ar,
          '<p>Public</p>' AS description_en, NULL AS description_ar, 1200 AS earliest_date, 1300 AS latest_date,
          'Cairo' AS origin_en, 'القاهرة' AS origin_ar,
          CASE WHEN id=1 THEN now() END AS published_at FROM generate_series(1,2) AS id;
      CREATE TEMP TABLE authorities ON COMMIT DROP AS
        SELECT id, 'link' || id AS document_id, 'Museum' AS name_en, 'متحف' AS name_ar,
          'Label' AS label_en, NULL AS label_ar, 'Story' AS title_en, NULL AS title_ar,
          'medium' AS type, 'book' AS slug, CASE WHEN id!=2 THEN now() END AS published_at,
          CASE WHEN id=3 THEN TRUE END AS hide_from_listings, FALSE AS is_visible
        FROM generate_series(1,3) AS id;
      CREATE TEMP TABLE links ON COMMIT DROP AS
        SELECT work_id, id AS institution_id, id AS gallery_id, id AS biennale_edition_id,
          id AS work_type_id, id AS material_id, id AS theme_id, id AS curated_story_id,
          id AS media_item_id, id AS iiif_asset_id, id AS iiif_image_id, id AS agent_credit_id,
          id AS agent_id, id AS agent_role_id FROM (VALUES (1,1),(1,2),(2,3)) AS samples(work_id,id);
      CREATE TEMP TABLE works_cmps ON COMMIT DROP AS
        SELECT 1 AS entity_id, 1 AS cmp_id, 'shared.agent-credit' AS component_type, 'agentCredits' AS field;
      CREATE TEMP TABLE curated_stories_works_lnk ON COMMIT DROP AS
        SELECT 1 AS work_id, id AS curated_story_id FROM authorities;
    `);
    for (const table of ['institutions','galleries','biennale_editions','work_types','materials',
      'themes','agents','agent_roles','curated_stories','media_items','iiif_assets','iiif_images'])
      await trx.raw('CREATE TEMP TABLE ?? ON COMMIT DROP AS SELECT * FROM authorities', [table]);
    for (const table of ['works_institution_lnk','works_gallery_lnk','galleries_biennale_edition_lnk',
      'works_work_type_lnk','works_materials_lnk','works_themes_lnk','components_shared_agent_credits_agent_lnk',
      'components_shared_agent_credits_agent_role_lnk','media_items_works_lnk','iiif_assets_work_lnk',
      'iiif_images_iiif_asset_lnk'])
      await trx.raw('CREATE TEMP TABLE ?? ON COMMIT DROP AS SELECT * FROM links', [table]);
    const { rows } = await trx.raw(query);
    const rich = projectWork(rows[0].document, true);
    assert.equal(rich.originEn, 'Cairo');
    assert.equal(rich.relations.find(r => r.kind === 'material').qualifier, 'medium');
    assert.equal(rich.relations.find(r => r.kind === 'workType').qualifier, 'book');
    return rows.map(row => projectWork(row.document));
  });
  assert.equal(works.length, 1);
  assert.ok(works[0].relations.every(r => r.documentId === 'link1'));
  assert.ok(!works[0].relations.some(r => r.kind === 'iiifAsset'));
  assert.equal(works[0].relations.filter(r => r.kind === 'story').length, 1);
  assert.equal(works[0].relations.find(r => r.kind === 'agent').roleId, 'link1');
  const { index } = await buildIndex(works, node, alias, relationFields);
  const { body } = await reader.search({ index, body: { query: { nested: {
    path: 'relations', query: { bool: { must: [
      { term: { 'relations.kind': 'institution' } },
      { match: { 'relations.labelAr': 'متحف' } },
    ] } },
  } } } });
  assert.deepEqual(body.hits.hits.map(h => h._id), ['work1']);
  console.log('Passed published platform relations, story visibility and Arabic nested query.');
}
