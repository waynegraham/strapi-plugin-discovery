import { z } from 'zod';

export const documentId = z.string().regex(/^[A-Za-z0-9_-]{1,255}$/);
const text = z.string().min(1);
const languages = ['ar', 'en'] as const;
type Locale = typeof languages[number];
const localized = z.strictObject({ ar: text.optional(), en: text.optional() });
export const facetKinds = ['institution', 'gallery', 'edition', 'material', 'theme', 'workType'] as const;
const kinds = [...facetKinds, 'creator', 'origin'] as const;
type Kind = typeof kinds[number];
const authority = z.strictObject({ kind: z.enum(kinds), documentId, label: localized });
const ids = z.array(documentId).nonempty().optional();
export const source = z.strictObject({
  documentId, identifier: text.max(255),
  availableLocales: z.array(z.enum(languages)).nonempty(),
  title: localized, description: localized.optional(),
  dateStart: z.int32().optional(), dateEnd: z.int32().optional(),
  institutionIds: ids, galleryIds: ids, editionIds: ids, materialIds: ids, themeIds: ids, workTypeIds: ids,
  authorities: z.array(authority).nonempty().optional(),
});

type Labels = Partial<Record<Locale, string>>;
type Authority = { kind: Kind; documentId: string; label: Labels };
type Input = {
  documentId: string;
  identifier: string;
  title: Labels;
  description: Labels;
  dateStart?: number | null;
  dateEnd?: number | null;
  authorities: Authority[];
};

function select(labels: Labels, locales: Locale[]): Labels {
  const result: Labels = {};
  for (const locale of locales) {
    const label = labels[locale];
    if (label?.trim()) result[locale] = label;
  }
  return result;
}

// Only the source adapter knows Strapi field names. All text, including facet
// labels, passes through the same locale gate before serialization.
export function publicDocument(uid: string, input: Input) {
  const availableLocales = languages.filter(locale => input.title[locale]?.trim());
  if (!availableLocales.length) return null;
  const title = select(input.title, availableLocales);
  const description = select(input.description, availableLocales);
  const { dateStart, dateEnd } = input;
  if (dateStart != null && dateEnd != null && dateStart > dateEnd)
    throw new Error('Reversed public date range');

  const authorities: Authority[] = [];
  const filters: Partial<Record<`${typeof facetKinds[number]}Ids`, string[]>> = {};
  for (const kind of kinds) {
    const byId = new Map<string, Labels>();
    for (const item of input.authorities) {
      if (item.kind !== kind) continue;
      const label = select(item.label, availableLocales);
      if ((kind === 'creator' || kind === 'origin') && !label.ar && !label.en) continue;
      const prior = byId.get(item.documentId);
      if (prior && (prior.ar !== label.ar || prior.en !== label.en))
        throw new Error('Conflicting labels for one public authority');
      byId.set(item.documentId, label);
    }
    if (!byId.size) continue;
    const keys = [...byId.keys()].sort();
    // Ranking-only labels have no facet, vocabulary target or public ID array.
    if (kind !== 'creator' && kind !== 'origin') filters[`${kind}Ids`] = keys;
    for (const id of keys) authorities.push({ kind, documentId: id, label: byId.get(id)! });
  }

  const checked = source.safeParse({
    documentId: input.documentId, identifier: input.identifier, availableLocales, title,
    ...(Object.keys(description).length && { description }),
    ...(dateStart != null && { dateStart }), ...(dateEnd != null && { dateEnd }),
    ...filters, ...(authorities.length && { authorities }),
  });
  if (!checked.success) throw new Error('Invalid public document');
  return { _id: uid + ':' + checked.data.documentId, _source: checked.data };
}

export type PublicDocument = NonNullable<ReturnType<typeof publicDocument>>;
export type { Authority };
