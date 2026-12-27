import type { PublicDocument } from '../projection/document';
import type { Facet, Input, Preview } from './contract';
import type { Field } from '../search-core/facets';
import type { Contributions, Signal } from '../search-core/ranking';

export type Match = { source: PublicDocument['_source']; score: number; signals?: Signal[]; contributions?: Contributions };

export function buckets(matches: Match[], key: Facet, locale: Input['locale'], settings?: Extract<Field, { kind: 'term' }>) {
  const counts = new Map<string, { id: string; label: string; locale: Input['locale']; count: number }>();
  for (const { source } of matches) {
    const seen = new Set<string>();
    for (const { kind, documentId: id, label } of source.authorities ?? []) {
      if (kind + 'Ids' !== key || seen.has(id)) continue;
      seen.add(id);
      const language = label[locale] || settings?.fallback === 'id' ? locale : label.en ? 'en' : 'ar';
      const prior = counts.get(id);
      if (prior) prior.count++;
      if (!prior || (prior.locale !== locale && label[locale]))
        counts.set(id, { id, label: label[language] ?? id, locale: language, count: prior?.count ?? 1 });
    }
  }
  return [...counts.values()].sort((a, b) => b.count - a.count || (a.id < b.id ? -1 : 1)).slice(0, settings?.limit);
}

export function results(matches: Match[], input: Input, length = 200, layout?: Field[]) {
  const { locale, page, pageSize } = input;
  const offset = (page - 1) * pageSize;
  const facets: Preview['facets'] = {};
  if (layout) {
    for (const f of layout) if (f.visible && f.kind === 'term' && input.facets.includes(f.key))
      facets[f.key] = buckets(matches, f.key, locale, f);
  } else for (const key of input.facets) facets[key] = buckets(matches, key, locale);
  const items = matches.slice(offset, offset + pageSize).map(({ source, score }) => {
    const { documentId, identifier, dateStart, dateEnd, title, description } = source;
    const language = title[locale] ? locale : title.en ? 'en' : 'ar';
    const text = description?.[language] ?? '';
    const position = input.query ? text.toLowerCase().indexOf(input.query.toLowerCase()) : 0;
    const start = Math.max(0, position - Math.min(55, Math.floor(length / 3)));
    const snippet = (start ? '…' : '') + text.slice(start, start + length) + (text.length > start + length ? '…' : '');
    return {
      documentId, identifier, title: title[language]!, locale: language, snippet,
      ...(dateStart != null && dateEnd != null && { year: [dateStart, dateEnd] }),
      score: input.query ? score : null,
    };
  });
  return { items, facets, total: matches.length, hasMore: offset + pageSize < matches.length };
}
