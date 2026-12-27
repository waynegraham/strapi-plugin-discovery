import type { Client } from '@opensearch-project/opensearch';
import type { PublicDocument } from '../projection/document';
import { workUid } from '../projection/almadar';
import { checkpoint, checkModel, type VectorTarget } from './vector-index';
import type { Sql } from './state';
import type { Invalidation } from './contract';

// A retry after an ambiguous transport failure may replay the same version.
// A missing generation must never be mistaken for a successful withdrawal.
export async function write(client: Client, change: Invalidation, record: PublicDocument | null, hash: string,
  trx: Sql, vectors: VectorTarget) {
  const index = change.generation;
  const id = change.uid + ':' + change.documentId;
  const { body } = await client.indices.getMapping({ index });
  if (body[index]?.mappings?._meta?.mappingHash !== hash) throw new Error('Incompatible generation');
  checkModel(body[index].mappings._meta, vectors);
  const values = vectors && change.uid === workUid
    ? await checkpoint(trx, vectors, change.documentId, change.version, record) : undefined;
  const target = { index, id, version: change.version, version_type: 'external_gte' as const };
  if (record) {
    if (record._id !== id) throw new Error('Unexpected projection identity');
    await client.index({ ...target, body: values ? { ...record._source, ...values } : record._source });
  } else {
    const response = await client.delete(target, { ignore: [404] });
    if (response.statusCode === 404 && response.body.result !== 'not_found')
      throw new Error('Missing generation');
  }
}
