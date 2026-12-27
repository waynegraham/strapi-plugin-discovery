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
export type Signal = {
  term?: string;
  ruleId?: string;
  field: keyof Ranking['boosts'] | 'identifier';
  language?: 'ar' | 'en';
  boost: number;
};
