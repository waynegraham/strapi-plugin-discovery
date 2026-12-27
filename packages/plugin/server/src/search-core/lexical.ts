import type { Types } from '@opensearch-project/opensearch';
import { z } from 'zod';
import { documentId } from '../projection/document';
import { expand, scriptOf, type Addition, type Vocabulary } from './vocabulary';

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
  id: 'work-bm25-v1', exactTitle: 10, title: 8, subject: 5, institution: 4, description: 2,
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

function lexical(text: string, script: ReturnType<typeof scriptOf>, config?: Vocabulary): Query {
  const profile = lexicalProfile;
  const preference = (lang: string) =>
    (script === 'ar' || script === 'en') && lang !== script ? profile.secondaryScript : 1;

  function fields(token: string, path: string, weight: number, stem: boolean) {
    const queries: Query[] = [];
    for (const lang of languages) {
      const field = path + '.' + lang;
      const match = (suffix: string, factor: number): Query => ({
        match_phrase: { [field + suffix]: { query: token, boost: weight * preference(lang) * factor } },
      });
      queries.push(match('', 1));
      if (lang === 'en') queries.push(match('.folded', profile.folded));
      if (stem) queries.push(match('.stemmed', profile.stemmed));
    }
    return queries;
  }

  function authority(token: string, kinds: string[], weight: number): Query {
    return { bool: {
      filter: [{ terms: { 'authorities.kind': kinds } }],
      must: [best(fields(token, 'authorities.label', weight, false))],
    } };
  }

  // Bound the cross-product of terms, fields and analyzers below Lucene's
  // clause limit. Long queries group adjacent words into short phrases.
  const groups = queryGroups(text);
  // A group may match either language. Only its best field or nested label scores.
  const original = (token: string) => best([
    ...fields(token, 'title', profile.title, true),
    ...fields(token, 'description', profile.description, true),
    { nested: { path: 'authorities', score_mode: 'max', query: best([
      authority(token, ['theme', 'material', 'workType'], profile.subject),
      authority(token, ['institution', 'gallery', 'edition'], profile.institution),
    ]) } },
  ]);
  function alternative({ scope, weight, to }: Addition): Query {
    if (scope === 'work') return { bool: { must: [original(to)], boost: weight } };
    if (scope === 'title' || scope === 'description')
      return best(fields(to, scope, profile[scope] * weight, true));
    return { constant_score: { filter: { term: { [scope + 'Ids']: to } }, boost: weight *
      (['theme', 'material', 'workType'].includes(scope) ? profile.subject : profile.institution) } };
  }
  const additions = config ? expand(groups, config) : [];
  const must: Query[] = [];
  for (let i = 0; i < groups.length;) {
    const choices = additions.filter(a => a.start === i);
    const length = choices[0]?.length ?? 1;
    const source = length === 1 ? original(groups[i]) : { bool: { must: groups.slice(i, i + length).map(original) } };
    must.push(choices.length ? best([source, ...choices.map(alternative)]) : source);
    i += length;
  }
  const exact = best(languages.map(lang => ({
    term: { ['title.' + lang + '.exact']: { value: text, boost: profile.exactTitle * preference(lang) } },
  })));
  return must.length ? { bool: { should: [exact, { bool: { must } }], minimum_should_match: 1 } } : exact;
}

// A normalized identifier is a whole keyword. Let the installed D05 normalizer
// decide equality, including case and decimal digits, without guessing a code format.
export function plan(input: unknown, config?: Vocabulary) {
  const { query, filters } = request.parse(input);
  const script = scriptOf(query);
  const filter = eligibility(filters);
  const scoped = (clause: Query): Query => ({ bool: { filter, must: [clause] } });
  const identifier = query ? scoped({ constant_score: {
    filter: { match: { 'identifier.normalized': { query } } },
  } }) : null;
  return {
    profile: lexicalProfile.id, script, identifier,
    fallback: scoped(query ? lexical(query, script, config) : { match_all: {} }),
  };
}
