import { z } from 'zod';
import { facets, type request } from './lexical';

export const label = z.string().trim().min(1).max(80).regex(/^[\p{L}\p{M}\p{N} '’،&()-]+$/u);
export const customKey = z.templateLiteral(['custom_', z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,47}$/)]);
export const termKey = z.union([z.enum(facets), customKey]);
export const attribute = z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/)
  .refine(name => !['constructor', 'prototype', 'password', 'publishedAt', 'documentId', 'id'].includes(name));
export const fieldPath = z.string().max(129).refine(path => path.split('.').length <= 2 &&
  path.split('.').every(part => attribute.safeParse(part).success));
export const collection = z.string().regex(/^api::[a-z0-9-]+\.[a-z0-9-]+$/).max(128);
export const binding = z.strictObject({
  path: fieldPath, target: collection.optional(), en: attribute, ar: attribute,
  where: z.strictObject({ field: fieldPath, equals: z.string().trim().min(1).max(100) }).optional(),
});
const labels = { ar: label, en: label, visible: z.boolean() };
const term = z.strictObject({
  ...labels, kind: z.literal('term'), key: termKey,
  limit: z.int().min(1).max(100), fallback: z.enum(['sibling', 'id']),
  control: z.enum(['checkbox', 'searchable']).optional(), sort: z.enum(['count', 'label']).optional(),
});
const range = z.strictObject({
  ...labels, kind: z.literal('range'), key: z.literal('year'), min: z.int32().nullable(), max: z.int32().nullable(),
}).refine(({ min, max }) => min === null || max === null || min <= max);
export const publicField = z.discriminatedUnion('kind', [term, range]);
export const field = z.discriminatedUnion('kind', [
  term.extend({ binding: binding.optional() }).refine(f => customKey.safeParse(f.key).success === !!f.binding),
  range,
]);
export const layout = z.array(field).max(19).refine(list => {
  const keys = new Set(list.map(f => f.key));
  return keys.size === list.length && keys.has('year') && facets.every(key => keys.has(key)) &&
    list.filter(f => f.visible && f.kind === 'term').length <= 12;
});
export type Field = z.infer<typeof field>;
export type Term = Extract<Field, { kind: 'term' }>;
export type Binding = z.infer<typeof binding>;
export type FieldKey = Field['key'];
export type Path = { key: FieldKey; path: string; issue?: 'approval' | 'missing' | 'private' | 'shape' | 'publication' | 'excluded';
  problemPath?: string };

export function visibleFields(fields: Field[]) {
  return fields.filter(f => f.visible).map(f => {
    if (f.kind === 'range') return f;
    const settings = { ...f };
    delete settings.binding;
    return settings;
  });
}

export function upgrade(terms: { key: string; en: string; ar: string }[], paths: Path[]) {
  const visible = (key: string) => paths.some(p => p.key === key && !p.issue);
  return layout.parse([
    ...terms.map(f => ({ ...f, kind: 'term', visible: visible(f.key), limit: 20, fallback: 'sibling' })),
    { key: 'year', kind: 'range', visible: visible('year'), en: 'Year range', ar: 'النطاق الزمني', min: null, max: null },
  ]);
}

export function allowed(fields: Field[], filters: z.infer<typeof request>['filters'], requested: string[]) {
  const visible = fields.filter(f => f.visible);
  if (![...Object.keys(filters), ...requested].every(key => visible.some(f => f.key === key))) return false;
  const year = filters.year;
  const range = visible.find(f => f.kind === 'range');
  return !year || !!range && (range.min === null || year[0] >= range.min) && (range.max === null || year[1] <= range.max);
}
