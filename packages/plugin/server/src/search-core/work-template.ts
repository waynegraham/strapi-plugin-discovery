import { createHash } from 'node:crypto';
import type { API } from '@opensearch-project/opensearch';
import { z } from 'zod';
import { defaults, languageSettings, type LanguageSettings } from './languages';

// Bump for any change to fields or tokenization. Never update an installed version.
const version = 1;
export const namespace = z.string().max(96).regex(/^discovery-[a-z0-9]+(?:-[a-z0-9]+)*$/);

function analysis(options: LanguageSettings) {
  // Arabic runs in mixed English text should behave like those in Arabic fields.
  const normalized = ['lowercase', 'decimal_digit', ...(options.normalizeArabic ? ['arabic_normalization'] : [])];
  const folded = [...normalized, ...(options.foldAccents ? ['asciifolding'] : [])];
  const { ar, en } = options.protected;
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
      ...(ar.length && { ar_keep: marker(ar) }),
      ...(en.length && { en_keep: marker(en) }),
    },
    analyzer: {
      ar_normalized: standard(normalized),
      ar_stemmed: standard([...(ar.length ? ['ar_keep'] : []), ...normalized, 'ar_stem']),
      en_normalized: standard(normalized),
      en_folded: standard(folded, ['transliteration']),
      en_stemmed: standard([...(en.length ? ['en_keep'] : []), ...folded, 'en_stem'], ['transliteration']),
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
