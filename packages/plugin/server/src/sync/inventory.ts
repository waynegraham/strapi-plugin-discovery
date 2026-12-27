import type { Client } from '@opensearch-project/opensearch';
import { z } from 'zod';
import { documentId, source } from '../projection/document';
import { hash } from './state';

const pageSize = 200;
const page = z.object({
  _scroll_id: z.string().min(1), timed_out: z.literal(false), _shards: z.object({ failed: z.literal(0) }),
  hits: z.object({
    total: z.object({ relation: z.literal('eq'), value: z.int().nonnegative() }),
    hits: z.array(z.object({ _index: z.string(), _id: z.string() })),
  }),
});
const entry = z.discriminatedUnion('found', [
  z.object({ _index: z.string(), _id: z.string(), found: z.literal(false) }),
  z.object({
    _index: z.string(), _id: z.string(), found: z.literal(true),
    _source: z.record(z.string(), z.unknown()), _version: z.int32().positive(),
  }),
]);

// Include index-only orphans (e.g. after a database restore). Scope the
// scroll to the verified physical generation, and release only our own cursor.
export async function indexIds(client: Client, index: string, mappingHash: string) {
  const mapping = await client.indices.getMapping({ index });
  if (mapping.body[index]?.mappings?._meta?.mappingHash !== mappingHash)
    throw new Error('Incompatible generation');
  const ids = new Set<string>();
  let cursor;
  try {
    let result = page.parse((await client.search({ index, scroll: '1m', body: {
      size: pageSize, track_total_hits: true, sort: ['_doc'], _source: false,
    } })).body);
    const total = result.hits.total.value;
    for (;;) {
      cursor = result._scroll_id;
      for (const hit of result.hits.hits) {
        if (hit._index !== index || ids.has(hit._id)) throw new Error('Invalid index inventory');
        ids.add(hit._id);
      }
      if (ids.size === total) return ids;
      if (ids.size > total || !result.hits.hits.length) throw new Error('Incomplete index inventory');
      result = page.parse((await client.scroll({ scroll_id: cursor, scroll: '1m' })).body);
    }
  } finally {
    if (cursor) await client.clearScroll({ body: { scroll_id: [cursor] } });
  }
}

// Refresh lag must not create spurious repairs. Fetch the current version of
// each known ID, including state rows and publications absent from the scroll.
export async function inventory(client: Client, index: string, uid: string, ids: string[]) {
  const result = new Map<string, { hash: string | null; version: number }>();
  for (let i = 0; i < ids.length; i += pageSize) {
    const batch = ids.slice(i, i + pageSize);
    const keys = batch.map(id => uid + ':' + documentId.parse(id));
    const response = await client.mget({ index, realtime: true, body: { ids: keys } });
    const docs = z.array(entry).length(keys.length).parse(response.body.docs);
    docs.forEach((doc, n) => {
      if (doc._index !== index || doc._id !== keys[n]) throw new Error('Unexpected index response');
      if (doc.found) {
        // OpenSearch may reorder keys while applying vector _source exclusions.
        // Restore projection order, retaining drift detection for extra fields.
        const parsed = source.safeParse(doc._source);
        result.set(batch[n], { hash: hash(parsed.success ? parsed.data : doc._source), version: doc._version });
      }
    });
  }
  return result;
}
