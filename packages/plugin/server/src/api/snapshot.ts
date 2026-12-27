import { randomUUID } from 'node:crypto';
import type { Client } from '@opensearch-project/opensearch';
import { z } from 'zod';
import { workUid } from '../projection/almadar';
import { documentId, publicDocument, type PublicDocument } from '../projection/document';
import { workTemplate } from '../search-core/work-template';
import { hash } from '../sync/state';
import { indexIds, inventory } from '../sync/inventory';

const text = z.string().nullish();
const row = z.object({
  documentId, iabCode: z.string(), titleAr: text, titleEn: text, descriptionAr: text, descriptionEn: text,
  earliestDate: z.int32().nullish(), latestDate: z.int32().nullish(),
  relations: z.array(z.object({ kind: z.string(), documentId, labelAr: text, labelEn: text })),
});
// D01b has already checked publication and extracted plain text. Its flat links
// lack the medium and reserved-type discriminators required by D04.
const approved = z.enum(['institution', 'theme', 'gallery', 'edition']);

export async function prepareSnapshot(client: Client, prefix: string, rows: unknown) {
  const template = workTemplate(prefix);
  const records = new Map<string, PublicDocument>();
  for (const entry of z.array(row).nonempty().parse(rows)) {
    const record = publicDocument(workUid, {
      documentId: entry.documentId, identifier: entry.iabCode,
      title: { ar: entry.titleAr ?? undefined, en: entry.titleEn ?? undefined },
      description: { ar: entry.descriptionAr ?? undefined, en: entry.descriptionEn ?? undefined },
      dateStart: entry.earliestDate, dateEnd: entry.latestDate,
      authorities: entry.relations.flatMap(link => {
        const kind = approved.safeParse(link.kind);
        return kind.success ? [{ kind: kind.data, documentId: link.documentId,
          label: { ar: link.labelAr ?? undefined, en: link.labelEn ?? undefined } }] : [];
      }),
    });
    if (!record || records.has(entry.documentId)) throw new Error('Invalid snapshot Work');
    records.set(entry.documentId, record);
  }

  const docs = [...records.values()];
  const { mappingHash } = template.body._meta;
  const digest = hash([mappingHash, docs])!;
  const alias = prefix + '-preview-' + digest.slice(0, 24);
  const exists = (await client.indices.existsAlias({ name: alias })).body;
  const index = exists ? Object.keys((await client.indices.getAlias({ name: alias })).body)[0]
    : template.name + '-' + randomUUID();
  if (!index?.startsWith(template.name + '-') || !z.uuid().safeParse(index.slice(template.name.length + 1)).success)
    throw new Error('Unrecognized snapshot index');
  if (!exists) {
    const body = template.body.template;
    await client.indices.create({ index, body: {
      ...body, settings: { ...body.settings, number_of_shards: 1, number_of_replicas: 0 },
    } });
    for (let i = 0; i < docs.length; i += 100) {
      const batch = docs.slice(i, i + 100);
      const result = await client.bulk({ index, body: batch.flatMap(doc => [{ create: { _id: doc._id } }, doc._source]) });
      if (result.body.errors || result.body.items.length !== batch.length) throw new Error('Incomplete snapshot');
    }
    await client.indices.refresh({ index });
  }
  const ids = await indexIds(client, index, mappingHash);
  const actual = await inventory(client, index, workUid, [...records.keys()]);
  if (ids.size !== records.size || docs.some(doc => !ids.has(doc._id) ||
      actual.get(doc._source.documentId)?.hash !== hash(doc._source))) throw new Error('Snapshot verification failed');
  if (!exists) await client.indices.putAlias({ index, name: alias });
  const { body } = await client.indices.getAlias({ name: alias });
  if (Object.keys(body).length !== 1 || Object.keys(body[index]?.aliases?.[alias] ?? { invalid: true }).length)
    throw new Error('Unexpected snapshot alias');
  return { index, alias, records, mappingHash, release: 'snapshot-' + digest.slice(0, 12) };
}
