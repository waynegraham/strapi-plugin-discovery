import { z } from 'zod';
import { source } from './document';
import { passageText } from '../search-core/embeddings';

// The input must already have passed the published Work projection. Never
// embed a sibling title, identifier, staff field or unapproved creator credit.
const localized = z.strictObject({ source, locale: z.enum(['ar', 'en']) });
export type LocalizedWork = z.infer<typeof localized>;
const topics = new Set(['theme', 'material', 'workType']);

export function workPassage(value: LocalizedWork) {
  const result = localized.safeParse(value);
  if (!result.success) throw new Error('Expected a public Work');
  const { source: work, locale } = result.data;
  const title = work.title[locale];
  if (!title?.trim() || !work.availableLocales.includes(locale)) throw new Error('Unavailable Work locale');
  const subjects = (work.authorities ?? []).filter(link => topics.has(link.kind))
    .map(link => link.label[locale] ?? '');
  return passageText(title, subjects, work.description?.[locale]);
}
