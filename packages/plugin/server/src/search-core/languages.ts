import { z } from 'zod';

const terms = z.array(z.string().max(64).regex(/^[\p{L}\p{N}][\p{L}\p{N}\p{M}]*$/u)).max(100)
  .refine(list => new Set(list.map(term => term.toLowerCase())).size === list.length);

const protectedTerms = z.strictObject({ ar: terms, en: terms });
const legacy = z.strictObject({
  normalizeArabic: z.boolean(),
  foldAccents: z.boolean(),
  protected: protectedTerms,
});
const filters = z.strictObject({
  decimalDigit: z.boolean(), normalizeArabic: z.boolean(), stop: z.boolean(),
  keywords: z.boolean(), stemmer: z.boolean(),
});
const perLanguage = z.strictObject({
  ar: filters,
  en: filters.extend({ normalizeEnglish: z.boolean(), foldAccents: z.boolean() })
    .refine(en => en.normalizeEnglish || !en.foldAccents),
  protected: protectedTerms,
});

// Keep the stored representation intact. Revision digests cover the original keys.
export const languageSettings = z.union([legacy, perLanguage]);
export type LanguageSettings = z.infer<typeof languageSettings>;
export type LanguageOptions = z.infer<typeof perLanguage>;

export const defaults: LanguageSettings = {
  normalizeArabic: true, foldAccents: true, protected: { ar: [], en: [] },
};

export function languageOptions(settings: LanguageSettings): LanguageOptions {
  if ('ar' in settings) return settings;
  const common = {
    decimalDigit: true, normalizeArabic: settings.normalizeArabic, stop: false, keywords: true, stemmer: true,
  };
  return {
    ar: common, en: { ...common, normalizeEnglish: true, foldAccents: settings.foldAccents },
    protected: settings.protected,
  };
}
