import { createHash } from 'node:crypto';
import type { API } from '@opensearch-project/opensearch';
import { z } from 'zod';
import { defaults, languageOptions, languageSettings, type LanguageSettings } from './languages';

// Bump for any change to fields or tokenization. Never update an installed version.
const version = 1;
export const namespace = z.string().max(96).regex(/^discovery-[a-z0-9]+(?:-[a-z0-9]+)*$/);

function analysis(options: LanguageSettings) {
  const settings = languageOptions(options);
  const { ar, en } = settings;
  const keepAr = ar.keywords && ar.stemmer && settings.protected.ar.length > 0;
  const keepEn = en.keywords && en.stemmer && settings.protected.en.length > 0;
  // Stop words are matched before normalization on the recall fields only.
  // Keep original words available to phrase matching, names and exact lookups.
  function chain(lang: 'ar' | 'en', field: 'normalized' | 'folded' | 'stemmed') {
    const filters = settings[lang];
    const stemmed = field === 'stemmed';
    const names: string[] = [];
    if (stemmed && (lang === 'ar' ? keepAr : keepEn)) names.push(lang + '_keep');
    if (lang === 'ar' || en.normalizeEnglish) names.push('lowercase');
    if (filters.decimalDigit) names.push('decimal_digit');
    if (stemmed && filters.stop) names.push(lang + '_stop');
    if (filters.normalizeArabic) names.push('arabic_normalization');
    if (lang === 'en' && field !== 'normalized' && en.foldAccents) names.push('asciifolding');
    if (stemmed && filters.stemmer) names.push(lang + '_stem');
    return names;
  }
  const marker = (terms: string[]) => ({
    type: 'keyword_marker' as const, ignore_case: true, keywords: terms.map(term => term.toLowerCase()).sort(),
  });
  const standard = (filter: string[], char_filter: string[] = []) =>
    ({ type: 'custom' as const, tokenizer: 'standard', char_filter, filter });

  return {
    char_filter: {
      transliteration: {
        type: 'mapping' as const,
        mappings: ["'=>", '‘=>', '’=>', 'ʼ=>', 'ʾ=>', 'ʿ=>', '`=>'],
      },
    },
    filter: {
      ar_stem: { type: 'stemmer' as const, language: 'arabic' as const },
      en_stem: { type: 'stemmer' as const, language: 'english' as const },
      ...(keepAr && { ar_keep: marker(settings.protected.ar) }),
      ...(keepEn && { en_keep: marker(settings.protected.en) }),
      ...(ar.stop && { ar_stop: { type: 'stop' as const, stopwords: '_arabic_' } }),
      ...(en.stop && { en_stop: { type: 'stop' as const, stopwords: '_english_', ignore_case: true } }),
    },
    analyzer: {
      ar_normalized: standard(chain('ar', 'normalized')),
      ar_stemmed: standard(chain('ar', 'stemmed')),
      en_normalized: standard(chain('en', 'normalized')),
      en_folded: standard(chain('en', 'folded'), ['transliteration']),
      en_stemmed: standard(chain('en', 'stemmed'), ['transliteration']),
    },
    normalizer: {
      code: { type: 'custom' as const, filter: ['lowercase', 'decimal_digit'] },
    },
  };
}

function localized(stem: boolean) {
  const text = (analyzer: string) => ({ type: 'text' as const, analyzer });
  const field = (locale: 'ar' | 'en') => ({
    ...text(locale + '_normalized'),
    fields: {
      // Keep very long descriptions searchable without exceeding Lucene's term limit.
      exact: { type: 'keyword' as const, ignore_above: 8191 },
      ...(locale === 'en' && { folded: text('en_folded') }),
      ...(stem && { stemmed: text(locale + '_stemmed') }),
    },
  });
  return { type: 'object' as const, dynamic: 'strict' as const, properties: { ar: field('ar'), en: field('en') } };
}

function definition(options: LanguageSettings) {
  const keyword = { type: 'keyword' } as const;
  const year = { type: 'integer', coerce: false } as const;
  return {
    settings: { analysis: analysis(options) },
    mappings: {
      dynamic: 'strict' as const,
      properties: {
        documentId: keyword, availableLocales: keyword,
        identifier: { ...keyword, fields: { normalized: { ...keyword, normalizer: 'code' } } },
        title: localized(true), description: localized(true),
        dateStart: year, dateEnd: year,
        institutionIds: keyword, galleryIds: keyword, editionIds: keyword,
        materialIds: keyword, themeIds: keyword, workTypeIds: keyword,
        authorities: {
          type: 'nested' as const, dynamic: 'strict' as const,
          properties: { kind: keyword, documentId: keyword, label: localized(false) },
        },
      },
    },
  };
}

// A pure request builder. Installation belongs to generation creation, never plugin startup.
export function workTemplate(prefix: string, options: LanguageSettings = defaults) {
  if (!namespace.safeParse(prefix).success) throw new Error('Invalid Discovery index namespace');
  const name = prefix + '-works-v' + version;
  const schema = definition(languageSettings.parse(options));
  const mappingHash = createHash('sha256').update(JSON.stringify(schema)).digest('hex');
  const metadata = { version, mappingHash };
  return {
    name, create: true,
    body: {
      version, index_patterns: [name + '-*'], _meta: metadata,
      template: { ...schema, mappings: { ...schema.mappings, _meta: metadata } },
    },
  } satisfies API.Indices_PutIndexTemplate_Request;
}
