import type { Core } from '@strapi/strapi';
import { Parser } from 'htmlparser2';
import { z } from 'zod';
import { documentId, publicDocument, type Authority } from './document';
import { pick, publishedReader, queryFor } from './reader';

export const workUid = 'api::work.work';
const text = z.string().nullish();
const entity = z.object({
  documentId, publishedAt: z.union([z.iso.datetime({ offset: true }), z.date()]).nullish(),
});
const named = entity.extend({ nameAr: text, nameEn: text });
const labeled = entity.extend({ labelAr: text, labelEn: text });
const titled = entity.extend({ titleAr: text, titleEn: text });
const gallery = named.extend({
  parent: named.nullish(), biennale_edition: titled.nullish(),
});
// Strip unknown keys at every level. No editor payload is copied into the output.
const work = titled.extend({
  iabCode: z.string().trim().min(1), descriptionAr: text, descriptionEn: text,
  earliestDate: z.int32().nullish(), latestDate: z.int32().nullish(),
  institution: named.nullish(), gallery: gallery.nullish(),
  materials: z.array(named.extend({ type: text })).nullish(),
  themes: z.array(labeled).nullish(), workType: labeled.extend({ slug: text }).nullish(),
});

const names = ['nameAr', 'nameEn'];
const labels = ['labelAr', 'labelEn'];
const titles = ['titleAr', 'titleEn'];
const selection = {
  fields: ['iabCode', ...titles, 'descriptionAr', 'descriptionEn', 'earliestDate', 'latestDate'],
  relations: {
    institution: { target: 'api::institution.institution', fields: names },
    gallery: {
      target: 'api::gallery.gallery', fields: names,
      relations: {
        parent: { target: 'api::gallery.gallery', fields: names },
        biennale_edition: { target: 'api::biennale-edition.biennale-edition', fields: titles },
      },
    },
    materials: { target: 'api::material.material', fields: [...names, 'type'] },
    themes: { target: 'api::theme.theme', fields: labels },
    workType: { target: 'api::work-type.work-type', fields: [...labels, 'slug'] },
  },
} as const;

const blocks = new Set(['p', 'br', 'div', 'li', 'tr', 'td', 'th', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote']);
const hidden = new Set(['script', 'style', 'noscript', 'svg', 'template', 'iframe']);
export function plainText(html: string | null | undefined) {
  if (!html) return undefined;
  const parts: string[] = [];
  let depth = 0;
  new Parser({
    onopentag(tag, attrs) {
      if (depth || hidden.has(tag) || 'hidden' in attrs || attrs['aria-hidden'] === 'true') depth++;
      else if (blocks.has(tag)) parts.push(' ');
    },
    onclosetag(tag) {
      if (depth) depth--;
      else if (blocks.has(tag)) parts.push(' ');
    },
    ontext(value) { if (!depth) parts.push(value); },
  }, { decodeEntities: true }).end(html);
  return parts.join('').replace(/\s+/gu, ' ').trim() || undefined;
}

function pair(ar: z.infer<typeof text>, en: z.infer<typeof text>) {
  return { ar: plainText(ar), en: plainText(en) };
}

function project(value: unknown) {
  if (value == null) return null;
  const parsed = work.safeParse(value);
  if (!parsed.success) throw new Error('Invalid Work projection input');
  const w = parsed.data;
  if (!w.publishedAt) return null;

  const authorities: Authority[] = [];
  function add(kind: Authority['kind'], row: z.infer<typeof entity>, label: Authority['label']) {
    if (row.publishedAt) authorities.push({ kind, documentId: row.documentId, label });
  }
  const { institution, gallery, workType } = w;
  if (institution) add('institution', institution, pair(institution.nameAr, institution.nameEn));
  if (gallery?.publishedAt) {
    add('gallery', gallery, pair(gallery.nameAr, gallery.nameEn));
    const { parent, biennale_edition: edition } = gallery;
    if (parent) add('gallery', parent, pair(parent.nameAr, parent.nameEn));
    if (edition) add('edition', edition, pair(edition.titleAr, edition.titleEn));
  }
  for (const m of w.materials ?? []) {
    if (m.type === 'medium') add('material', m, pair(m.nameAr, m.nameEn));
  }
  for (const theme of w.themes ?? []) add('theme', theme, pair(theme.labelAr, theme.labelEn));
  if (workType?.slug?.trim() && !['object', 'story'].includes(workType.slug.trim()))
    add('workType', workType, pair(workType.labelAr, workType.labelEn));

  return publicDocument(workUid, {
    documentId: w.documentId, identifier: w.iabCode, title: pair(w.titleAr, w.titleEn),
    description: pair(w.descriptionAr, w.descriptionEn),
    dateStart: w.earliestDate, dateEnd: w.latestDate, authorities,
  });
}

const { institution, gallery: galleryLink, materials, themes, workType } = selection.relations;
export const authorityUids = {
  institution: institution.target, gallery: galleryLink.target,
  edition: galleryLink.relations.biennale_edition.target,
  material: materials.target, theme: themes.target, workType: workType.target,
} satisfies Record<Authority['kind'], string>;

// Use the same privacy and target checks as the projection. In particular, a
// gallery may be linked directly or through the immediate parent of a section.
export async function linkedWorks(strapi: Core.Strapi, uid: string, id: string) {
  const { populate } = queryFor(strapi, workUid, selection);
  const filters = [];
  const key = { documentId: id };
  for (const [field, relation] of Object.entries(selection.relations)) {
    if (populate[field] && relation.target === uid) filters.push({ [field]: key });
  }
  for (const [field, relation] of Object.entries(galleryLink.relations)) {
    if (populate.gallery?.populate[field] && relation.target === uid)
      filters.push({ gallery: { [field]: key } });
  }
  if (!filters.length) return [];
  const rows = await strapi.documents(workUid).findMany({
    status: 'published', fields: ['documentId'], filters: { $or: filters },
  });
  return rows.map(row => documentId.parse(row.documentId));
}

export function workProjection({ strapi }: { strapi: Core.Strapi }) {
  async function readMany(ids: string[]) {
    const query = queryFor(strapi, workUid, selection);
    const rows = await strapi.documents(workUid).findMany({
      ...query, status: 'published', filters: { documentId: { $in: ids } }, limit: ids.length,
    });
    const current = new Map<string, NonNullable<ReturnType<typeof project>>>();
    for (const row of rows) {
      if (!ids.includes(row.documentId) || current.has(row.documentId)) throw new Error('Invalid publication page');
      const record = project(pick(row, query));
      if (record) current.set(row.documentId, record);
    }
    return current;
  }
  return { project, read: publishedReader(strapi, workUid, selection, project), readMany };
}
