import { z } from 'zod';
import { vectorTarget } from './vector-index';
import { tag } from './contract';
import type { Sql } from './state';
import type { PublicDocument } from '../projection/document';
import type { BoostField } from '../search-core/ranking';

export const releases = 'discovery_sync.releases';
export const generations = 'discovery_sync.generations';
export type FrozenWorks = { index: string; alias: string; records: ReadonlyMap<string, PublicDocument>; boostFields: BoostField[] };
export type Catalog = { stream: string; prefix: string; name: string; mappingHash: string; snapshot?: FrozenWorks };

export function destination(catalog: Catalog, generation: string) {
  const suffix = tag.parse(generation);
  // The viewer starts from the verified, content-addressed snapshot. Only
  // additional analyzer generations use the release's own namespace.
  if (catalog.snapshot && suffix === 'g1') {
    const { index, alias } = catalog.snapshot;
    return { generation: suffix, index, alias, mappingHash: catalog.mappingHash };
  }
  return {
    generation: suffix, index: catalog.name + '-' + suffix,
    alias: catalog.prefix + '-release-' + suffix, mappingHash: catalog.mappingHash,
  };
}

// All journal producers, workers and backfill batches take SHARE before
// touching source/state. UPDATE fences them for watermark and cutover.
// Ordinary readers use MVCC and can still resolve the last committed release.
export async function release(db: Sql, catalog: Catalog, lock?: 'share' | 'update') {
  const query = db(releases).where({ stream: catalog.stream }).first();
  if (lock === 'share') query.forShare();
  if (lock === 'update') query.forUpdate();
  const row = z.object({
    prefix: z.literal(catalog.prefix), mapping_hash: z.literal(catalog.mappingHash),
    active: tag, previous: tag.nullable(), epoch: z.int32().positive(),
    revision_id: z.uuid(), previous_revision_id: z.uuid().nullable(),
  }).parse(await query);
  return Object.freeze({ ...destination(catalog, row.active), previous: row.previous, epoch: row.epoch,
    revisionId: row.revision_id, previousRevisionId: row.previous_revision_id });
}

export async function writeTargets(trx: Sql, catalog: Catalog) {
  const active = await release(trx, catalog, 'share');
  const rows = await trx(generations).where({ stream: catalog.stream })
    .andWhere(q => q.where({ tag: active.generation }).orWhereRaw('keep_until > clock_timestamp()'))
    .orderBy('tag');
  if (!rows.some(row => row.tag === active.generation)) throw new Error('Missing active generation');
  return rows.map(row => ({
    index: destination(catalog, row.tag).index,
    revisionId: row.tag === active.generation ? active.revisionId : z.uuid().parse(row.revision_id),
    vectors: vectorTarget(catalog.stream, row),
  }));
}
