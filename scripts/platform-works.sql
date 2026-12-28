-- Use row IDs for joins so a draft never supplies the published version's data.
-- Return one row per Work with nested, typed links rather than a cross product.
WITH links(work_id, kind, target, en, ar, role, role_en, role_ar, qualifier) AS (
  SELECT l.work_id, 'institution', i.document_id, i.name_en, i.name_ar, NULL::text, NULL::text, NULL::text, NULL::text
  FROM works_institution_lnk l JOIN institutions i ON i.id=l.institution_id AND i.published_at IS NOT NULL
  UNION ALL
  SELECT l.work_id, 'gallery', g.document_id, g.name_en, g.name_ar, NULL, NULL, NULL, NULL
  FROM works_gallery_lnk l JOIN galleries g ON g.id=l.gallery_id AND g.published_at IS NOT NULL
  UNION ALL
  SELECT l.work_id, 'edition', e.document_id, e.title_en, e.title_ar, NULL, NULL, NULL, NULL
  FROM works_gallery_lnk l JOIN galleries g ON g.id=l.gallery_id AND g.published_at IS NOT NULL
  JOIN galleries_biennale_edition_lnk ge ON ge.gallery_id=g.id
  JOIN biennale_editions e ON e.id=ge.biennale_edition_id AND e.published_at IS NOT NULL
  UNION ALL
  SELECT l.work_id, 'workType', t.document_id, t.label_en, t.label_ar, NULL, NULL, NULL, t.slug
  FROM works_work_type_lnk l JOIN work_types t ON t.id=l.work_type_id AND t.published_at IS NOT NULL
  UNION ALL
  SELECT l.work_id, 'material', m.document_id, m.name_en, m.name_ar, NULL, NULL, NULL, m.type
  FROM works_materials_lnk l JOIN materials m ON m.id=l.material_id AND m.published_at IS NOT NULL
  UNION ALL
  SELECT l.work_id, 'theme', t.document_id, t.label_en, t.label_ar, NULL, NULL, NULL, NULL
  FROM works_themes_lnk l JOIN themes t ON t.id=l.theme_id AND t.published_at IS NOT NULL
  UNION ALL
  SELECT c.entity_id, 'agent', a.document_id, a.name_en, a.name_ar, r.document_id, r.label_en, r.label_ar, NULL
  FROM works_cmps c JOIN components_shared_agent_credits_agent_lnk ca ON ca.agent_credit_id=c.cmp_id
  JOIN agents a ON a.id=ca.agent_id AND a.published_at IS NOT NULL
  LEFT JOIN components_shared_agent_credits_agent_role_lnk cr ON cr.agent_credit_id=c.cmp_id
  LEFT JOIN agent_roles r ON r.id=cr.agent_role_id AND r.published_at IS NOT NULL
  WHERE c.component_type='shared.agent-credit' AND c.field='agentCredits'
  UNION ALL
  SELECT l.work_id, 'story', s.document_id, s.title_en, s.title_ar, NULL, NULL, NULL, NULL
  FROM curated_stories_works_lnk l JOIN curated_stories s ON s.id=l.curated_story_id
  -- The platform's public search treats a legacy NULL as listed.
  WHERE s.published_at IS NOT NULL AND s.hide_from_listings IS NOT TRUE
  UNION ALL
  SELECT l.work_id, 'media', m.document_id, m.title_en, m.title_ar, NULL, NULL, NULL, NULL
  FROM media_items_works_lnk l JOIN media_items m ON m.id=l.media_item_id AND m.published_at IS NOT NULL
  UNION ALL
  SELECT l.work_id, 'iiifAsset', a.document_id, NULL, NULL, NULL, NULL, NULL, NULL
  FROM iiif_assets_work_lnk l JOIN iiif_assets a ON a.id=l.iiif_asset_id AND a.published_at IS NOT NULL
  WHERE EXISTS (
    SELECT 1 FROM iiif_images_iiif_asset_lnk im JOIN iiif_images i ON i.id=im.iiif_image_id
    WHERE im.iiif_asset_id=a.id AND i.published_at IS NOT NULL AND i.is_visible IS TRUE
  )
), grouped AS (
  SELECT work_id, json_agg(json_strip_nulls(json_build_object(
    'kind',kind, 'documentId',target, 'labelEn',en, 'labelAr',ar,
    'roleId',role, 'roleEn',role_en, 'roleAr',role_ar, 'qualifier',qualifier
  )) ORDER BY kind,target,role) AS relations FROM links GROUP BY work_id
)
SELECT json_build_object(
  'documentId', w.document_id, 'iabCode', w.iab_code,
  'titleEn', w.title_en, 'titleAr', w.title_ar,
  'originEn', w.origin_en, 'originAr', w.origin_ar,
  'descriptionEn', w.description_en, 'descriptionAr', w.description_ar,
  'earliestDate', w.earliest_date, 'latestDate', w.latest_date,
  'relations', coalesce(g.relations, '[]'::json)
) AS document
FROM works w LEFT JOIN grouped g ON g.work_id=w.id
WHERE w.published_at IS NOT NULL
ORDER BY w.document_id;
