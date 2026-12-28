import type { Types } from '@opensearch-project/opensearch';
import type { z } from 'zod';
import type { request } from './lexical';

export const facets = ['institutionIds', 'galleryIds', 'editionIds', 'materialIds', 'themeIds', 'workTypeIds'] as const;
export const fields = { ar: 'vectorAr', en: 'vectorEn' } as const;
type Locale = keyof typeof fields;
type Filters = z.infer<typeof request>['filters'];
type Query = Types.Common_QueryDsl.QueryContainer;

// Lexical and semantic branches share the same eligibility contract.
// The vector language must also be present on the indexed Work.
export function eligibility(filters: Filters, locale?: Locale, ids?: string[]) {
  const clauses: Query[] = [{ terms: { availableLocales: locale ? [locale] : ['ar', 'en'] } }];
  if (ids) clauses.push(ids.length ? { terms: { documentId: ids } } : { match_none: {} });
  for (const field of facets) {
    const values = filters[field];
    if (values) clauses.push({ terms: { [field]: values } });
  }
  if (filters.year) {
    const [start, end] = filters.year;
    clauses.push({ range: { dateStart: { lte: end } } }, { range: { dateEnd: { gte: start } } });
  }
  return clauses;
}

export function nearest(vector: number[], filters: Filters, k: number, locale: Locale | 'combined', ids?: string[]) {
  const field = locale === 'combined' ? 'combined' : fields[locale];
  const filter = { bool: { filter: eligibility(filters, locale === 'combined' ? undefined : locale, ids) } };
  const query: Query = { knn: { [field]: { vector, k, filter } } };
  const sort: Types.Common.Sort = [{ _score: 'desc' }, { documentId: 'asc' }];
  return { size: k, query, sort };
}

type Candidate = { documentId: string; score: number; locale: Locale | 'combined' };

// Only merge scores within one model, distance and release. An additional
// translation is another chance to match, never a second rank or a bonus.
export function rankWorks(candidates: Candidate[], limit: number) {
  const best = new Map<string, Candidate>();
  for (const candidate of candidates) {
    const prior = best.get(candidate.documentId);
    if (!prior || candidate.score > prior.score ||
        (candidate.score === prior.score && candidate.locale < prior.locale))
      best.set(candidate.documentId, candidate);
  }
  return [...best.values()].sort((a, b) => b.score - a.score || (a.documentId === b.documentId ? 0 : a.documentId < b.documentId ? -1 : 1))
    .slice(0, limit).map((item, index) => ({ ...item, rank: index + 1 }));
}
