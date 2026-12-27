import type { Types } from '@opensearch-project/opensearch';
import { z } from 'zod';
import { documentId } from '../projection/document';
import { expand, scriptOf, type Addition, type Vocabulary } from './vocabulary';
import { defaults, type Ranking, type Signal } from './ranking';

type Query = Types.Common_QueryDsl.QueryContainer;
const languages = ['ar', 'en'] as const;
export const facets = ['institutionIds', 'galleryIds', 'editionIds', 'materialIds', 'themeIds', 'workTypeIds'] as const;
const ids = z.array(documentId).min(1).max(20);
const interval = z.tuple([z.int32(), z.int32()]).refine(([start, end]) => start <= end);
export const request = z.strictObject({
  query: z.string().max(256).trim(),
  filters: z.strictObject({
    institutionIds: ids.optional(), galleryIds: ids.optional(), editionIds: ids.optional(),
    materialIds: ids.optional(), themeIds: ids.optional(), workTypeIds: ids.optional(), year: interval.optional(),
  }).default({}),
});

// Fixed lexical pilot. Changing any of these choices requires new ranking evidence.
export const lexicalProfile = Object.freeze({
  id: 'work-bm25-v1', ...defaults.boosts,
  folded: 0.85, stemmed: 0.5, secondaryScript: 0.75, maxGroups: 32,
});

export function queryGroups(text: string) {
  const tokens = text.split(/\s+/u).filter(word => /[\p{Letter}\p{Number}]/u.test(word));
  const width = Math.ceil(tokens.length / lexicalProfile.maxGroups);
  const groups: string[] = [];
  for (let i = 0; i < tokens.length; i += width) groups.push(tokens.slice(i, i + width).join(' '));
  return groups;
}

function eligibility(filters: z.infer<typeof request>['filters']) {
  const clauses: Query[] = [{ terms: { availableLocales: [...languages] } }];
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

const best = (queries: Query[]): Query => ({ dis_max: { queries, tie_breaker: 0 } });

function name(signals: Signal[] | undefined, reason: Signal) {
  return signals ? { _name: String(signals.push(reason) - 1) } : {};
}

function lexical(text: string, script: ReturnType<typeof scriptOf>, config: Vocabulary | undefined,
  ranking: Ranking, signals?: Signal[]): Query {
  const profile = { ...lexicalProfile, ...ranking.boosts };
  const preferred = ranking.language === 'auto' ? script : ranking.language;
  const preference = (lang: string) =>
    (preferred === 'ar' || preferred === 'en') && lang !== preferred ? profile.secondaryScript : 1;

  function fields(token: string, path: 'title' | 'description' | 'authorities.label', weight: number, stem: boolean,
    ruleId?: string) {
    const queries: Query[] = [];
    for (const lang of languages) {
      const field = path + '.' + lang;
      const match = (suffix: string, factor: number): Query => {
        const boost = weight * preference(lang) * factor;
        const label = path === 'authorities.label' ? {} :
          name(signals, { field: path, language: lang, boost, term: token, ruleId });
        return { match_phrase: { [field + suffix]: { query: token, boost, ...label } } };
      };
      queries.push(match('', 1));
      if (lang === 'en') queries.push(match('.folded', profile.folded));
      if (stem) queries.push(match('.stemmed', profile.stemmed));
    }
    return queries;
  }

  function authority(token: string, kinds: string[], field: 'subject' | 'institution', factor: number, ruleId?: string): Query {
    const boost = profile[field] * factor;
    return { nested: { path: 'authorities', score_mode: 'max', ...name(signals, { field, boost, term: token, ruleId }), query: { bool: {
      filter: [{ terms: { 'authorities.kind': kinds } }],
      must: [best(fields(token, 'authorities.label', boost, false))],
    } } } };
  }

  // Bound the cross-product of terms, fields and analyzers below Lucene's
  // clause limit. Long queries group adjacent words into short phrases.
  const groups = queryGroups(text);
  // A group may match either language. Only its best field or nested label scores.
  const original = (token: string, factor = 1, ruleId?: string) => best([
    ...fields(token, 'title', profile.title * factor, true, ruleId),
    ...fields(token, 'description', profile.description * factor, true, ruleId),
    authority(token, ['theme', 'material', 'workType'], 'subject', factor, ruleId),
    authority(token, ['institution', 'gallery', 'edition'], 'institution', factor, ruleId),
  ]);
  function alternative({ scope, weight, to, from, id }: Addition): Query {
    if (scope === 'work') return original(to, weight, id);
    if (scope === 'title' || scope === 'description')
      return best(fields(to, scope, profile[scope] * weight, true, id));
    const field = ['theme', 'material', 'workType'].includes(scope) ? 'subject' : 'institution';
    const boost = profile[field] * weight;
    return { constant_score: { filter: { term: { [scope + 'Ids']: to } }, boost,
      ...name(signals, { field, boost, term: from, ruleId: id }) } };
  }
  const additions = config ? expand(groups, config) : [];
  const must: Query[] = [];
  for (let i = 0; i < groups.length;) {
    const choices = additions.filter(a => a.start === i);
    const length = choices[0]?.length ?? 1;
    const source = length === 1 ? original(groups[i]) : { bool: { must: groups.slice(i, i + length).map(t => original(t)) } };
    must.push(choices.length ? best([source, ...choices.map(alternative)]) : source);
    i += length;
  }
  const exact = best(languages.map(lang => {
    const boost = profile.exactTitle * preference(lang);
    return { term: { ['title.' + lang + '.exact']: {
      value: text, boost, ...name(signals, { field: 'exactTitle', language: lang, boost, term: text }),
    } } };
  }));
  return must.length ? { bool: { should: [exact, { bool: { must } }], minimum_should_match: 1 } } : exact;
}

// A normalized identifier is a whole keyword. Let the installed D05 normalizer
// decide equality, including case and decimal digits, without guessing a code format.
export function plan(input: unknown, config?: Vocabulary, ranking: Ranking = defaults, signals?: Signal[]) {
  const { query, filters } = request.parse(input);
  const script = scriptOf(query);
  const filter = eligibility(filters);
  const scoped = (clause: Query): Query => ({ bool: { filter, must: [clause] } });
  const identifier = query ? scoped({ constant_score: {
    ...name(signals, { field: 'identifier', boost: 1, term: query }),
    filter: { match: { 'identifier.normalized': { query } } },
  } }) : null;
  return {
    profile: lexicalProfile.id, script, identifier,
    fallback: scoped(query ? lexical(query, script, config, ranking, signals) : { match_all: {} }),
  };
}
