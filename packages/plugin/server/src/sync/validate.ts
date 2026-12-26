import type { Client } from '@opensearch-project/opensearch';
import type { Core } from '@strapi/strapi';
import { z } from 'zod';
import { indexIds, inventory } from './inventory';
import { publishedIds } from './reconcile';
import type { Catalog } from './release';
import { hash, state, type Reader, type Sql } from './state';

const sample = z.object({
  timed_out: z.literal(false), _shards: z.object({ failed: z.literal(0) }),
  hits: z.object({ hits: z.array(z.object({ _index: z.string(), _id: z.string() })).length(1) }),
});

// Run behind the write barrier. Compare the entire allowlisted source,
// including locale sets and related labels, even for a rollback target.
export async function validate(strapi: Core.Strapi, trx: Sql, readers: Map<string, Reader>,
  client: Client, index: string, catalog: Catalog) {
  const refresh = await client.indices.refresh({ index });
  if (refresh.body._shards.failed !== 0) throw new Error('Incomplete generation refresh');
  const remaining = await indexIds(client, index, catalog.mappingHash);
  const documents = remaining.size;
  const sampled = new Set<string>();
  for (const [uid, read] of readers) {
    const ids = [...await publishedIds(strapi, uid)];
    const rows = await trx(state).where({ generation: catalog.stream, uid }).select('document_id', 'desired');
    const versions = new Map(rows.map(row => [row.document_id, row.desired]));
    const actual = await inventory(client, index, uid, ids);
    for (const id of ids) {
      const record = await read(id);
      if (!record) continue;
      const indexed = actual.get(id);
      // A future engine version could block the next publication or deletion.
      if (!remaining.delete(record._id) || !indexed || indexed.hash !== hash(record._source) ||
          indexed.version > (versions.get(id) ?? 1))
        throw new Error('Generation differs from publication');
      for (const locale of record._source.availableLocales) {
        if (sampled.has(locale)) continue;
        const response = await client.search({ index, body: {
          size: 1, _source: false, query: { bool: { filter: [
            { ids: { values: [record._id] } }, { term: { availableLocales: locale } },
            { term: { identifier: record._source.identifier } },
          ] } },
        } });
        const [hit] = sample.parse(response.body).hits.hits;
        if (hit._id !== record._id || hit._index !== index) throw new Error('Invalid generation sample');
        sampled.add(locale);
      }
    }
  }
  if (remaining.size) throw new Error('Unexpected documents in generation');
  return { documents, sampled: [...sampled].sort() };
}
