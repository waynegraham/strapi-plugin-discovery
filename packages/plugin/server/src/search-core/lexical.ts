import type { Types } from '@opensearch-project/opensearch';
import { z } from 'zod';
import { eligibility } from './retrieval';
import { documentId } from '../projection/document';
import { expand, scriptOf, type Addition, type Vocabulary } from './vocabulary';
import { boostFields, defaults, inheritedBoost, type BoostField, type Ranking, type Signal } from './ranking';

type Query = Types.Common_QueryDsl.QueryContainer;
const languages = ['ar', 'en'] as const;
export { facets } from './retrieval';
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

// Lucene counts a phrase as one leaf. Reserve 16 of 1,024 leaves for the
// exact titles, eligibility filters and engine filters. Each Work lookup costs
// ten text variants plus one kind filter and three labels per enabled field.
function boundedGroups(text: string, config: Vocabulary | undefined, kinds: number) {
  const groups = queryGroups(text);
  const additions = config ? expand(groups, config) : [];
  const cost = 10 + 4 * kinds;
  const extra = additions.reduce((sum, { scope }) => sum + (scope === 'work' ? cost :
    scope === 'title' || scope === 'description' ? 5 : 1), 0);
  const limit = Math.floor((1024 - 16 - extra) / cost);
  if (groups.length <= limit) return { groups, additions };

  // Preserve D09 phrase boundaries wherever possible, especially on either
  // side of a D14 expansion. Join the shortest adjacent groups first.
  while (groups.length > limit) {
    let cut = -1;
    let shortest = Infinity;
    for (let i = groups.length - 1; i > 0; i--) {
      if (additions.some(a => a.start === i || a.start + a.length === i)) continue;
      const size = groups[i - 1].length + groups[i].length;
      if (size < shortest) { cut = i; shortest = size; }
    }
    // Eight separate expansions alternating with nine gaps can need 17
    // originals when only 16 fit. Include the adjacent word in both the
    // source and replacement phrases of one Work rule. Never alter an ID.
    if (cut === -1) {
      const rule = additions.find(a => a.scope === 'work')!;
      cut = rule.start + rule.length;
      rule.to += ' ' + groups[cut];
    }
    groups.splice(cut - 1, 2, groups[cut - 1] + ' ' + groups[cut]);
    for (const a of additions) {
      if (a.start > cut) a.start--;
      else if (a.start + a.length > cut) a.length--;
    }
  }
  return { groups, additions };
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

  const weights = new Map<BoostField, number>();
  for (const field of boostFields) {
    const weight = ranking.overrides?.[field] ?? inheritedBoost(field, ranking.boosts);
    if (weight !== undefined) weights.set(field, weight);
  }

  function authority(token: string, field: BoostField, boost: number, ruleId?: string): Query {
    return { nested: { path: 'authorities', score_mode: 'max', ...name(signals, { field, boost, term: token, ruleId }), query: { bool: {
      filter: [{ term: { 'authorities.kind': field } }],
      must: [best(fields(token, 'authorities.label', boost, false))],
    } } } };
  }

  // A group may match either language. Only its best field or nested label scores.
  const original = (token: string, factor = 1, ruleId?: string) => best([
    ...fields(token, 'title', profile.title * factor, true, ruleId),
    ...fields(token, 'description', profile.description * factor, true, ruleId),
    ...Array.from(weights, ([field, weight]) => authority(token, field, weight * factor, ruleId)),
  ]);
  function alternative({ scope, weight, to, from, id }: Addition): Query {
    if (scope === 'work') return original(to, weight, id);
    if (scope === 'title' || scope === 'description')
      return best(fields(to, scope, profile[scope] * weight, true, id));
    const boost = weights.get(scope)! * weight;
    return { constant_score: { filter: { term: { [scope + 'Ids']: to } }, boost,
      ...name(signals, { field: scope, boost, term: from, ruleId: id }) } };
  }
  const { groups, additions } = boundedGroups(text, config, weights.size);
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
export function plan(input: unknown, config?: Vocabulary, ranking: Ranking = defaults, signals?: Signal[], ids?: string[]) {
  const { query, filters } = request.parse(input);
  const script = scriptOf(query);
  const filter = eligibility(filters, undefined, ids);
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
