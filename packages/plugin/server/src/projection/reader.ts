import type { Core, Schema, UID } from '@strapi/strapi';
import { documentId, type PublicDocument } from './document';

type Selection = {
  fields: readonly string[];
  relations?: Record<string, Selection & { target: UID.ContentType }>;
};

export type Query = { fields: string[]; populate: Record<string, Query> };

export function publicAttributes(strapi: Core.Strapi, model: Schema.ContentType | Schema.Component) {
  const privateAttributes = model.options && 'privateAttributes' in model.options ? model.options.privateAttributes : [];
  if (!Array.isArray(privateAttributes)) throw new Error('Invalid private attributes');
  const hidden = new Set([
    ...strapi.config.get<string[]>('api.responses.privateAttributes', []),
    ...privateAttributes,
  ]);
  return (name: string) => {
    const field = model.attributes[name];
    if (field && Object.hasOwn(model.attributes, name) && !('private' in field && field.private) && !hidden.has(name))
      return field;
  };
}

// A private attribute or an unexpected target must never become searchable
// just because the adapter still knows its old name.
export function queryFor(strapi: Core.Strapi, uid: UID.ContentType, selection: Selection): Query {
  const model = strapi.contentType(uid);
  if (!model?.options?.draftAndPublish) throw new Error('Expected a publishable content type');
  const visible = publicAttributes(strapi, model);
  const fields = ['documentId', 'publishedAt', ...selection.fields.filter(visible)];
  const populate: Record<string, Query> = {};
  for (const [key, child] of Object.entries(selection.relations ?? {})) {
    const attr = visible(key);
    if (!attr) continue;
    if (attr.type !== 'relation' || !('target' in attr) || attr.target !== child.target)
      throw new Error('Unexpected public relation target');
    populate[key] = queryFor(strapi, child.target, child);
  }
  return { fields, populate };
}

// Document Service middleware can add fields to a result after selection.
// Apply the effective schema again, including privacy rules on nested rows.
export function pick(row: unknown, query: Query): unknown {
  if (row == null) return row;
  if (Array.isArray(row)) return row.map(item => pick(item, query));
  if (typeof row !== 'object') throw new Error('Invalid published relation');
  const data = row as Record<string, unknown>;
  const result: Record<string, unknown> = {};
  for (const field of query.fields) result[field] = data[field];
  for (const [key, child] of Object.entries(query.populate)) result[key] = pick(data[key], child);
  return result;
}

export function publishedReader<T = PublicDocument | null>(strapi: Core.Strapi, uid: UID.ContentType, selection: Selection | (() => Query),
  project: (value: unknown) => T) {
  return async (id: string, locale?: 'ar' | 'en') => {
    if (!documentId.safeParse(id).success) throw new Error('Invalid document ID');
    const query = typeof selection === 'function' ? selection() : queryFor(strapi, uid, selection);
    if (locale) query.fields.push('locale');
    const row = await strapi.documents(uid).findOne({
      ...structuredClone(query), documentId: id, status: 'published', ...(locale && { locale }),
    });
    if (!row) return null;
    if (row.documentId !== id || (locale && row.locale !== locale)) throw new Error('Unexpected document identity');
    return project(pick(row, query));
  };
}
