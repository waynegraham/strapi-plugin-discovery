import { z } from 'zod';
import type { Core } from '@strapi/strapi';
import { group } from '../search-core/vocabulary';
import { hash } from '../sync/state';

const uid = 'api::search-term-group.search-term-group';
const row = z.object({
  documentId: z.string(), publishedAt: z.union([z.date(), z.iso.datetime({ offset: true })]),
  label: z.string(), terms: z.array(z.object({ text: z.string() })),
});

// The existing platform collection remains authoritative. Never copy the
// draft row, summary, component metadata or editorial audit fields.
export function hasGroups(strapi: Core.Strapi) {
  const model = strapi.contentTypes[uid];
  const component = strapi.components['search.term'];
  const hidden = strapi.config.get<string[]>('api.responses.privateAttributes', []);
  const visible = (owner: typeof model | typeof component, name: string) => {
    const attr = owner.attributes[name];
    const blocked = owner.options && 'privateAttributes' in owner.options ? owner.options.privateAttributes : [];
    return attr && !('private' in attr && attr.private) && !hidden.includes(name) &&
      Array.isArray(blocked) && !blocked.includes(name);
  };
  const terms = model?.attributes.terms;
  return !!(model?.options?.draftAndPublish && component && visible(model, 'label') && visible(model, 'terms') &&
    visible(component, 'text') && model.attributes.label.type === 'string' && component.attributes.text.type === 'string' &&
    terms?.type === 'component' && terms.repeatable && terms.component === 'search.term');
}

export async function publishedGroups(strapi: Core.Strapi) {
  if (!hasGroups(strapi)) return null;
  const groups = await strapi.db.transaction(async ({ trx }) => {
    await trx.raw('set transaction isolation level repeatable read');
    const documents = strapi.documents(uid);
    const count = z.int().min(0).max(10000).parse(await documents.count({ status: 'published' }));
    const result = [];
    while (result.length < count) {
      const rows = await documents.findMany({
        status: 'published', fields: ['label', 'publishedAt'], populate: { terms: { fields: ['text'] } },
        sort: 'documentId:asc', start: result.length, limit: 100,
      });
      if (!rows.length) throw new Error('Incomplete term snapshot');
      for (const input of rows) {
        const { documentId: id, label, terms } = row.parse(input);
        result.push(group.parse({ id, label, terms: terms.map(t => t.text) }));
      }
    }
    if (result.length !== count || new Set(result.map(g => g.id)).size !== count)
      throw new Error('Inconsistent term snapshot');
    return result;
  });
  return { groups, digest: hash(groups)! };
}
