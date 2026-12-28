import type { Core } from '@strapi/strapi';
import { z } from 'zod';
import { facetKinds, source, type Authority } from '../projection/document';
import type { Rule } from '../search-core/vocabulary';
import { Conflict } from '../sync/revisions';
import { input } from './contract';
import type { catalogSearch } from './search';

const projected = source.shape.authorities.unwrap().element;
const limit = 12;
export const authorityLookup = z.strictObject({
  release: z.string().min(1).max(64), scope: z.enum(facetKinds),
  locale: z.enum(['en', 'ar']), query: z.string().trim().max(255),
});
const response = z.strictObject({
  options: z.array(projected.pick({ documentId: true, label: true })).max(limit), more: z.boolean(),
});
export type AuthorityResults = z.infer<typeof response>;

// Browse uses D10's generation, publication and hash checks, including on the
// private snapshot. No facet layout, draft content or raw authority lookup.
async function eligible(strapi: Core.Strapi, release: string, scopes: Set<Rule['scope']>) {
  const catalog = strapi.plugin('discovery').service<ReturnType<typeof catalogSearch>>('catalogSearch');
  const data = await catalog.search(input.parse({ query: '' }), true, { release, fields: [] });
  if (!data) throw new Conflict();
  const result = new Map<string, AuthorityResults['options'][number]>();
  for (const { source } of data.matches) {
    for (const { kind, documentId, label } of source.authorities ?? []) {
      if (kind === 'creator' || kind === 'origin' || !scopes.has(kind) || !source[`${kind}Ids`]?.includes(documentId)) continue;
      const key = kind + ':' + documentId;
      const permitted: Authority['label'] = result.get(key)?.label ?? {};
      for (const locale of source.availableLocales) {
        if (label[locale]) permitted[locale] = label[locale];
      }
      if (permitted.en || permitted.ar) result.set(key, { documentId, label: permitted });
    }
  }
  return result;
}

export async function authorities(strapi: Core.Strapi, { release, scope, query, locale }: z.infer<typeof authorityLookup>) {
  const records = await eligible(strapi, release, new Set([scope]));
  const normalize = (value: string) => value.normalize('NFC').toLowerCase();
  const search = normalize(query);
  const matches = [...records.values()].filter(({ documentId, label }) =>
    documentId === query || Object.values(label).some(value => normalize(value).includes(search)));
  const collator = new Intl.Collator(locale);
  const name = ({ label }: AuthorityResults['options'][number]) => label[locale] ?? label.en ?? label.ar!;
  matches.sort((a, b) => Number(b.documentId === query) - Number(a.documentId === query) ||
    collator.compare(name(a), name(b)) || (a.documentId < b.documentId ? -1 : 1));
  return response.parse({ options: matches.slice(0, limit), more: matches.length > limit });
}

export async function validTargets(strapi: Core.Strapi, release: string, rules: Rule[]) {
  const targets = rules.filter(rule => rule.type === 'alias' || rule.type === 'historical');
  if (!targets.length) return true;
  const records = await eligible(strapi, release, new Set(targets.map(rule => rule.scope)));
  return targets.every(({ scope, to }) => records.has(scope + ':' + to));
}
