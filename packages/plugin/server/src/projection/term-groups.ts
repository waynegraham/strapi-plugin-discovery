import { z } from 'zod';
import type { Core } from '@strapi/strapi';
import { group } from '../search-core/vocabulary';
import { hash, type Sql } from '../sync/state';
import { documentId } from './document';

export const termGroupUid = 'api::search-term-group.search-term-group';
const componentUid = 'search.term';
const timestamp = z.union([z.date(), z.iso.datetime({ offset: true })]);
const row = z.object({
  documentId, publishedAt: timestamp.nullable(), label: z.string().nullable(),
  terms: z.array(z.object({ text: z.string().nullable(), behavior: z.string().nullish() })).nullable(),
});
export type TermRow = z.infer<typeof row>;

export function hasGroups(strapi: Core.Strapi) {
  const model = strapi.contentTypes[termGroupUid];
  const component = strapi.components[componentUid];
  const hidden = strapi.config.get<string[]>('api.responses.privateAttributes', []);
  const visible = (owner: typeof model | typeof component, name: string) => {
    const attr = owner.attributes[name];
    const blocked = owner.options && 'privateAttributes' in owner.options ? owner.options.privateAttributes : [];
    return attr && !('private' in attr && attr.private) && !hidden.includes(name) &&
      Array.isArray(blocked) && !blocked.includes(name);
  };
  const terms = model?.attributes.terms;
  const behavior = component?.attributes.behavior;
  const i18n = model?.pluginOptions?.i18n;
  const localized = i18n && typeof i18n === 'object' && 'localized' in i18n && i18n.localized;
  return !!(model?.options?.draftAndPublish && model.kind === 'collectionType' && !localized &&
    component && visible(model, 'label') && visible(model, 'terms') && visible(component, 'text') &&
    model.attributes.label.type === 'string' && component.attributes.text.type === 'string' &&
    terms?.type === 'component' && terms.repeatable && terms.component === componentUid &&
    (!behavior || (visible(component, 'behavior') && (behavior.type === 'string' ||
      (behavior.type === 'enumeration' && behavior.enum.includes('equivalent'))))));
}

export function hasBehavior(strapi: Core.Strapi) {
  return !!strapi.components[componentUid].attributes.behavior;
}

// Caller owns the transaction. A draft may be incomplete. Keep every available
// label and term for collision checks, but never expose draft rows to the client.
export async function readTermRows(strapi: Core.Strapi, status: 'draft' | 'published') {
  const documents = strapi.documents(termGroupUid);
  const count = z.int().min(0).max(10000).parse(await documents.count({ status }));
  const result: TermRow[] = [];
  while (result.length < count) {
    const rows = await documents.findMany({
      status, fields: ['label', 'publishedAt'],
      populate: { terms: { fields: hasBehavior(strapi) ? ['text', 'behavior'] : ['text'] } },
      sort: 'documentId:asc', start: result.length, limit: 100,
    });
    if (!rows.length) throw new Error('Incomplete term snapshot');
    for (const input of rows) {
      const item = row.parse(input);
      if ((item.publishedAt !== null) !== (status === 'published')) throw new Error('Wrong term status');
      result.push(item);
    }
  }
  if (result.length !== count || new Set(result.map(g => g.documentId)).size !== count)
    throw new Error('Inconsistent term snapshot');
  return result;
}

// On classified hosts the whole group must assert equivalence. Never turn the
// remaining members of a mixed group into a new, unreviewed equivalent group.
export async function publishedGroups(strapi: Core.Strapi) {
  if (!hasGroups(strapi)) return null;
  const groups = await strapi.db.transaction(async ({ trx }) => {
    await trx.raw('set transaction isolation level repeatable read');
    const rows = await readTermRows(strapi, 'published');
    const classified = hasBehavior(strapi);
    return rows.filter(row => !classified || row.terms?.every(term => term.behavior === 'equivalent'))
      .map(({ documentId: id, label, terms }) => group.parse({ id, label, terms: terms?.map(t => t.text) }));
  });
  return { groups, digest: hash(groups)! };
}

// Serialize with other imports and ordinary Content Manager writes, including
// edits to component text. Use the host's physical table names and a bounded wait.
export async function lockTermGroups(strapi: Core.Strapi, trx: Sql) {
  await trx.raw("set local lock_timeout = '5s'");
  await trx.raw('lock table ??, ?? in share row exclusive mode',
    [termGroupUid, componentUid].map(uid => strapi.db.metadata.get(uid).tableName));
}
