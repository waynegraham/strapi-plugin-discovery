import type { Types } from '@opensearch-project/opensearch';
import { z } from 'zod';
import { documentId } from '../projection/document';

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

function scriptOf(text: string) {
  // Decimal digits, punctuation and combining marks alone are neutral.
  const arabic = /(?=\p{Letter})\p{Script=Arabic}/u.test(text);
  const latin = /(?=\p{Letter})\p{Script=Latin}/u.test(text);
  return arabic ? (latin ? 'mixed' : 'ar') : (latin ? 'en' : 'neutral');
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

function lexical(text: string, script: ReturnType<typeof scriptOf>): Query {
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
  const tokens = text.split(/\s+/u).filter(word => /[\p{Letter}\p{Number}]/u.test(word));
  const width = Math.ceil(tokens.length / profile.maxGroups);
  const groups: string[] = [];
  for (let i = 0; i < tokens.length; i += width) groups.push(tokens.slice(i, i + width).join(' '));
  // A group may match either language. Only its best field or nested label scores.
  const must = groups.map(token => best([
    ...fields(token, 'title', profile.title, true),
    ...fields(token, 'description', profile.description, true),
    { nested: { path: 'authorities', score_mode: 'max', query: best([
      authority(token, ['theme', 'material', 'workType'], profile.subject),
      authority(token, ['institution', 'gallery', 'edition'], profile.institution),
    ]) } },
  ]));
  const exact = best(languages.map(lang => ({
    term: { ['title.' + lang + '.exact']: { value: text, boost: profile.exactTitle * preference(lang) } },
  })));
  return must.length ? { bool: { should: [exact, { bool: { must } }], minimum_should_match: 1 } } : exact;
}

// A normalized identifier is a whole keyword. Let the installed D05 normalizer
// decide equality, including case and decimal digits, without guessing a code format.
export function plan(input: unknown) {
  const { query, filters } = request.parse(input);
  const script = scriptOf(query);
  const filter = eligibility(filters);
  const scoped = (clause: Query): Query => ({ bool: { filter, must: [clause] } });
  const identifier = query ? scoped({ constant_score: {
    filter: { match: { 'identifier.normalized': { query } } },
  } }) : null;
  return {
    profile: lexicalProfile.id, script, identifier,
    fallback: scoped(query ? lexical(query, script) : { match_all: {} }),
  };
}
