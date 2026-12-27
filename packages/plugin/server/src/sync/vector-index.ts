import { z } from 'zod';
import { workUid } from '../projection/almadar';
import type { PublicDocument } from '../projection/document';
import { workPassage } from '../projection/embedding';
import { cachedResult, fingerprint, model } from '../search-core/embeddings';
import { fields } from '../search-core/retrieval';
import { tag } from './contract';
import { hash, type Sql } from './state';

export const jobs = 'discovery_sync.vector_jobs';
export const cache = 'discovery_sync.vector_cache';
export { fields };
const field = { type: 'knn_vector' as const, dimension: model.dimensions,
  method: { name: 'hnsw' as const, engine: 'lucene' as const, space_type: 'cosinesimil' as const } };
const mapping = {
  _source: { excludes: Object.values(fields) },
  properties: { vectorAr: field, vectorEn: field },
};
export const vectorMapping = {
  ...mapping, metadata: { modelFingerprint: fingerprint, vectorMappingHash: hash(mapping)! },
};

export function vectorTarget(stream: string, value: unknown) {
  const row = z.object({ model_fingerprint: z.literal(fingerprint).nullable(), tag,
    build_id: z.uuid().nullable() }).parse(value);
  if (!row.model_fingerprint) return;
  return { stream, tag: row.tag, buildId: z.uuid().parse(row.build_id) };
}
export type VectorTarget = ReturnType<typeof vectorTarget>;

export function checkModel(meta: Record<string, unknown> | undefined, target: VectorTarget) {
  if (target ? meta?.modelFingerprint !== fingerprint || meta?.buildId !== target.buildId ||
    meta?.vectorMappingHash !== vectorMapping.metadata.vectorMappingHash : meta?.modelFingerprint !== undefined)
    throw new Error('Incompatible vector generation');
}

export function passages(record: PublicDocument) {
  return record._source.availableLocales.map(locale => {
    const input = { source: record._source, locale };
    return { input, digest: workPassage(input).digest };
  });
}

export async function lookup(trx: Sql, stream: string, digests: string[]) {
  const rows = await trx(cache).where({ stream, fingerprint }).whereIn('digest', digests);
  const found = new Map<string, z.infer<typeof cachedResult>>();
  for (const row of rows) {
    const result = typeof row.result === 'string' ? JSON.parse(row.result) : row.result;
    // Corrupt cached results are misses. Never hold up a locale removal.
    const checked = cachedResult.safeParse(result);
    if (checked.success) found.set(row.digest, checked.data);
  }
  return found;
}

// Replace the checkpoint in the lexical transaction. Replacing the entire
// document drops every withdrawn or changed field, even during an outage.
export async function checkpoint(trx: Sql, target: NonNullable<VectorTarget>, id: string,
  version: number, record: PublicDocument | null) {
  const key = { stream: target.stream, tag: target.tag, document_id: id };
  if (!record) {
    await trx(jobs).where(key).delete();
    return;
  }
  if (record._id !== workUid + ':' + id) throw new Error('Unexpected Work identity');
  const inputs = passages(record);
  const found = await lookup(trx, key.stream, inputs.map(item => item.digest));
  const values: Record<string, number[]> = {};
  const row = { ...key, content_hash: hash(record._source), version, missing: 0,
    ar: null as string | null, en: null as string | null, attempts: 0, lease: null, queued_at: trx.fn.now(), due: trx.fn.now() };
  for (const { input: { locale }, digest } of inputs) {
    row[locale] = digest;
    const result = found.get(digest);
    if (result) values[fields[locale]] = result.vector;
    else row.missing++;
  }
  await trx(jobs).insert(row).onConflict(['stream', 'tag', 'document_id']).merge();
  return values;
}
