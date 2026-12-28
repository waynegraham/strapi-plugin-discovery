import type { Client } from '@opensearch-project/opensearch';
import type { Core } from '@strapi/strapi';
import { z } from 'zod';
import { workUid } from '../projection/almadar';
import { fields, jobs, passages, type VectorTarget } from './vector-index';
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
  client: Client, index: string, catalog: Catalog, vectors: VectorTarget) {
  const refresh = await client.indices.refresh({ index });
  if (refresh.body._shards.failed !== 0) throw new Error('Incomplete generation refresh');
  const remaining = await indexIds(client, index, catalog.mappingHash);
  const documents = remaining.size;
  const expected = { ar: [] as string[], en: [] as string[] };
  const sampled = new Set<string>();
  for (const [uid, read] of readers) {
    const ids = catalog.snapshot ? [...catalog.snapshot.records.keys()] : [...await publishedIds(strapi, uid)];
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
      if (vectors && uid === workUid) {
        const row = await trx(jobs).where({ stream: vectors.stream, tag: vectors.tag, document_id: id }).first();
        if (!row || row.missing || row.content_hash !== indexed.hash || row.version !== indexed.version ||
          passages(record).some(({ input, digest }) => row[input.locale] !== digest))
          throw new Error('Incomplete vector checkpoint');
        for (const locale of record._source.availableLocales) expected[locale].push(record._id);
      }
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
  if (vectors) {
    for (const locale of ['ar', 'en'] as const) {
      // Check actual indexed fields, including the absence of withdrawn
      // siblings. Native test collections are not part of Work coverage.
      const exists = { exists: { field: fields[locale] } };
      const ids = expected[locale];
      const total = await client.count({ index, body: { query: exists } });
      if (total.body._shards.failed || total.body.count !== ids.length) throw new Error('Incomplete vector coverage');
      for (let i = 0; i < ids.length; i += 200) {
        const values = ids.slice(i, i + 200);
        const filter = [exists, { ids: { values } }];
        const { body } = await client.count({ index, body: { query: { bool: { filter } } } });
        if (body._shards.failed || body.count !== values.length) throw new Error('Incomplete vector coverage');
      }
    }
  }
  return { documents, sampled: [...sampled].sort() };
}
