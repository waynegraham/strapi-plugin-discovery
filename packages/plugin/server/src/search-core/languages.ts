import { z } from 'zod';

const terms = z.array(z.string().max(64).regex(/^[\p{L}\p{N}][\p{L}\p{N}\p{M}]*$/u)).max(100)
  .refine(list => new Set(list.map(term => term.toLowerCase())).size === list.length);

export const languageSettings = z.strictObject({
  normalizeArabic: z.boolean(),
  foldAccents: z.boolean(),
  protected: z.strictObject({ ar: terms, en: terms }),
});
export type LanguageSettings = z.infer<typeof languageSettings>;

export const defaults: LanguageSettings = {
  normalizeArabic: true, foldAccents: true, protected: { ar: [], en: [] },
};
