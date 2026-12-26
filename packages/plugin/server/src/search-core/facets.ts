import { z } from 'zod';
import { facets, type request } from './lexical';

export const label = z.string().trim().min(1).max(80).regex(/^[\p{L}\p{M}\p{N} '’،&()-]+$/u);
const labels = { ar: label, en: label, visible: z.boolean() };
const term = z.strictObject({
  ...labels, kind: z.literal('term'), key: z.enum(facets),
  limit: z.int().min(1).max(100), fallback: z.enum(['sibling', 'id']),
});
const bound = z.int32().nullable();
const range = z.strictObject({
  ...labels, kind: z.literal('range'), key: z.literal('year'), min: bound, max: bound,
}).refine(({ min, max }) => min === null || max === null || min <= max);
export const field = z.discriminatedUnion('kind', [term, range]);
export const layout = z.array(field).length(facets.length + 1)
  .refine(list => new Set(list.map(f => f.key)).size === list.length);
export type Field = z.infer<typeof field>;
export type FieldKey = Field['key'];
export type Path = { key: FieldKey; path: string; issue?: 'missing' | 'private' | 'shape' | 'publication' | 'excluded';
  problemPath?: string };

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
