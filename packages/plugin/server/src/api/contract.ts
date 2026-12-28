import { z } from 'zod';
import { documentId } from '../projection/document';
import { facets, request } from '../search-core/lexical';
import { customKey, publicField, termKey } from '../search-core/facets';

const language = z.enum(['ar', 'en']);
const facet = termKey;
const builtIn = request.shape.filters.unwrap();
type Filters = z.infer<typeof builtIn> & Partial<Record<z.infer<typeof customKey>, string[]>>;
const filters = z.record(z.string(), z.unknown()).transform((raw, ctx): Filters => {
  const base = builtIn.strip().safeParse(raw);
  if (!base.success) {
    ctx.addIssue({ code: 'custom', message: 'Invalid filters' });
    return z.NEVER;
  }
  const result: Filters = base.data;
  for (const key of Object.keys(raw)) {
    if (key === 'year' || facets.some(f => f === key)) continue;
    const name = customKey.safeParse(key);
    const values = z.array(documentId).min(1).max(20).safeParse(raw[key]);
    if (!name.success || !values.success) {
      ctx.addIssue({ code: 'custom', message: 'Invalid facet' });
      return z.NEVER;
    }
    result[name.data] = values.data;
  }
  return result;
});
export const rankedProfile = z.enum(['hybrid', 'semantic']);
const profile = z.enum(['lexical', ...rankedProfile.options]);
const count = z.int().nonnegative();
export const input = request.extend({
  filters: filters.default({}),
  locale: language.default('en'),
  profile: profile.default('lexical'),
  facets: z.array(facet).max(12).refine(keys => new Set(keys).size === keys.length).default([]),
  page: z.int().min(1).max(1000000).default(1),
  pageSize: z.int().min(1).max(48).default(24),
  snapshot: z.uuid().optional(),
});
export type Input = z.infer<typeof input>;
export type Facet = z.infer<typeof facet>;

const bucket = z.strictObject({ id: documentId, label: z.string(), locale: language, count });
const item = z.strictObject({
  documentId, identifier: z.string(), title: z.string(), locale: language,
  snippet: z.string(), year: z.tuple([z.int32(), z.int32()]).optional(),
});
const meta = z.strictObject({
  release: z.string(),
  total: count, page: count, pageSize: count, hasMore: z.boolean(), snapshot: z.uuid(),
});
const all = {
  effectiveMode: z.enum(['lexical', 'browse']), scope: z.literal('all'),
  warning: z.literal('semantic_unavailable').optional(),
};
const bounded = {
  effectiveMode: rankedProfile, scope: z.literal('candidates'),
  candidateLimit: z.int().min(1).max(500), exhausted: z.boolean(),
};
const previewMeta = meta.extend({ elapsedMs: count, source: z.enum(['live', 'snapshot']) });
const previewItem = item.extend({ score: z.number().nonnegative().nullable(), canOpen: z.boolean() });
export const output = z.strictObject({
  items: z.array(item), facets: z.partialRecord(facet, z.array(bucket)),
  meta: z.discriminatedUnion('scope', [meta.extend(all), meta.extend(bounded)]),
});
export const preview = output.extend({
  layout: z.array(publicField).optional(),
  items: z.array(previewItem),
  profiles: z.array(profile),
  meta: z.discriminatedUnion('scope', [previewMeta.extend(all), previewMeta.extend(bounded)]),
});
export type Preview = z.infer<typeof preview>;
export const configuration = Object.freeze({
  profiles: ['lexical'], locales: ['en', 'ar'], limits: { query: 256, pageSize: 48, facets: 12, filterValues: 20 },
  facets: [
    { key: 'institutionIds', en: 'Institution', ar: 'المؤسسة' },
    { key: 'themeIds', en: 'Theme', ar: 'الموضوع' },
    { key: 'materialIds', en: 'Medium', ar: 'الخامة' },
    { key: 'workTypeIds', en: 'Work type', ar: 'نوع العمل' },
    { key: 'galleryIds', en: 'Gallery', ar: 'قاعة العرض' },
    { key: 'editionIds', en: 'Edition', ar: 'الدورة' },
  ],
});
