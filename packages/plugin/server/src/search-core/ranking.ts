import { z } from 'zod';

const boost = z.number().min(0.1).max(20);
const boosts = z.strictObject({ exactTitle: boost, title: boost, subject: boost, institution: boost, description: boost });

export const presets = {
  precise: { lexical: 0.85, semantic: 0.15 },
  balanced: { lexical: 0.6, semantic: 0.4 },
  discovery: { lexical: 0.35, semantic: 0.65 },
} as const;
const weight = z.number().min(0).max(1);
const fusion = z.strictObject({
  preset: z.enum(['precise', 'balanced', 'discovery', 'custom']),
  lexical: weight, semantic: weight,
}).refine(({ preset, lexical, semantic }) => lexical + semantic === 1 &&
  (preset === 'custom' || (lexical === presets[preset].lexical && semantic === presets[preset].semantic)));

export const ranking = z.strictObject({
  mode: z.literal('lexical'),
  boosts,
  language: z.enum(['auto', 'equal', 'ar', 'en']),
  candidateLimit: z.int().min(1).max(500),
  fusion,
});
export type Ranking = z.infer<typeof ranking>;
export const defaults: Ranking = {
  mode: 'lexical', boosts: { exactTitle: 10, title: 8, subject: 5, institution: 4, description: 2 },
  language: 'auto', candidateLimit: 100, fusion: { preset: 'balanced', ...presets.balanced },
};

// Each input is already ordered by its own scoring function. Never compare
// the underlying BM25 and vector scores. Deduplicate before assigning ranks.
export function fuse(lexical: string[], semantic: string[], settings: Ranking['fusion']) {
  const weights = fusion.parse(settings);
  const ranks = (ids: string[]) => new Map([...new Set(ids)].map((id, i) => [id, i + 1]));
  const left = ranks(lexical);
  const right = ranks(semantic);
  function part(rank: number | undefined, weight: number) {
    return { rank: rank ?? null, weight, value: rank ? weight / (60 + rank) : 0 };
  }
  const ids = new Set([...left.keys(), ...right.keys()]);
  return [...ids].map(documentId => {
    const contributions = {
      lexical: part(left.get(documentId), weights.lexical),
      semantic: part(right.get(documentId), weights.semantic),
    };
    return { documentId, contributions, score: contributions.lexical.value + contributions.semantic.value };
  }).filter(item => item.score > 0)
    .sort((a, b) => b.score - a.score || (a.documentId < b.documentId ? -1 : a.documentId > b.documentId ? 1 : 0));
}

export type Contributions = ReturnType<typeof fuse>[number]['contributions'];

export type Signal = {
  term?: string;
  ruleId?: string;
  field: keyof Ranking['boosts'] | 'identifier';
  language?: 'ar' | 'en';
  boost: number;
};
