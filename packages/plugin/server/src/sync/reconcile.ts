import type { Core, UID } from '@strapi/strapi';
import { z } from 'zod';
import { workUid } from '../projection/almadar';
import { documentId } from '../projection/document';
import { indexIds, inventory } from './inventory';
import { release, type Catalog } from './release';
import { checkEpoch, record as receipt, type Operator } from './recovery';
import { revision } from './revisions';
import { hash, invalidate, links, replaceLinks, state, storedLinks, type Reader } from './state';

const scans = 'discovery_sync.scans';
const saved = z.object({
  document_id: documentId, content_hash: z.string().nullable(), dirty: z.boolean(),
  last_error: z.string().nullable(), stalled: z.boolean(), applied: z.int().nonnegative(),
});

export async function publishedIds(strapi: Core.Strapi, uid: string) {
  const documents = strapi.documents(uid as UID.ContentType);
  const result = new Set<string>();
  for (const locale of uid === workUid ? [undefined] : ['ar', 'en']) {
    const query = { status: 'published' as const, ...(locale && { locale }) };
    const count = z.int().nonnegative().parse(await documents.count(query));
    const seen = new Set<string>();
    while (seen.size < count) {
      const rows = await documents.findMany({
        ...query, fields: ['documentId'], sort: 'documentId:asc', start: seen.size, limit: 100,
      });
      if (!rows.length) throw new Error('Incomplete publication scan');
      for (const row of rows) {
        const id = documentId.parse(row.documentId);
        if (seen.has(id)) throw new Error('Duplicate publication');
        seen.add(id);
        result.add(id);
      }
    }
    if (seen.size !== count) throw new Error('Publication count changed');
  }
  return result;
}

export async function reconcile(strapi: Core.Strapi, catalog: Catalog, readers: Map<string, Reader>, nightly: boolean, operator?: Operator) {
  const { stream: generation } = catalog;
  const { db } = strapi;
  if (db.inTransaction()) throw new Error('Reconciliation requires its own transaction');
  return db.transaction(async ({ trx }) => {
    // A partial inventory or concurrent write conflict rolls back every repair.
    await trx.raw('set transaction isolation level repeatable read');
    const { index, revisionId, epoch, generation: tag } = await release(trx, catalog, 'share');
    checkEpoch(epoch, operator?.epoch);
    const { config: { mappingHash } } = await revision(trx, catalog, revisionId);
    const lock = await trx.raw('select pg_try_advisory_xact_lock(hashtext(?)) as held', ['scan:' + generation]);
    if (!lock.rows[0].held) return null;
    const previous = await trx(scans).where({ generation, epoch }).first();
    if (nightly && previous && (await trx(scans).where({ generation, epoch })
      .whereRaw("completed_at >= date_trunc('day', now() - interval '2 hours', 'UTC') + interval '2 hours'")
      .first())) return null;
    const client = strapi.plugin('discovery').service('connection').indexingClient();
    if (!client) throw new Error('Indexing unavailable');
    const indexed = await indexIds(client, index, mappingHash);
    const stats = { scanned: 0, drift: 0, queued: 0, quarantined: 0, pending: 0, edges: 0 };
    for (const [uid, read] of readers) {
      const published = await publishedIds(strapi, uid);
      const rows = await trx(state).where({ generation, uid }).select('*',
        trx.raw("queued = desired and updated_at < now() - interval '24 hours' as stalled"));
      const applied = new Map(z.array(saved).parse(rows).map(row => [row.document_id, row]));
      const ids = new Set([...published, ...applied.keys()]);
      for (const id of indexed) {
        if (id.startsWith(uid + ':')) ids.add(documentId.parse(id.slice(uid.length + 1)));
      }
      const ordered = [...ids].sort();
      const actual = await inventory(client, index, uid, ordered);
      for (const id of ordered) {
        const key = { generation, uid, document_id: id };
        const row = applied.get(id);
        const current = actual.get(id);
        stats.scanned++;
        if (row?.last_error === 'quarantined') {
          stats.quarantined++;
          stats.drift++;
          continue;
        }
        if (row?.dirty && !row.stalled) {
          stats.pending++;
          continue;
        }
        // A poison projection must not block healthy repairs. Re-read all
        // eligible IDs, including apparent removals. The worker checks again.
        const record = await read(id);
        const expected = hash(record?._source);
        const before = await storedLinks(trx, key);
        const after = links(record);
        if (row?.dirty || (row?.content_hash ?? null) !== expected || (current?.hash ?? null) !== expected ||
            (current?.version ?? 0) > (row?.applied ?? 0)) {
          await invalidate(trx, key, 'reconcile', before, after, current?.version);
          stats.drift++;
          stats.queued++;
        } else if (row && uid === workUid) {
          const keys = (items: typeof before) => items.map(a => a.kind + ':' + a.documentId).sort().join(',');
          if (keys(before) !== keys(after)) {
            await trx(state).where(key).forUpdate().first();
            await replaceLinks(trx, key, after);
            stats.edges++;
          }
        }
      }
    }
    const persistent = stats.drift > 0 && previous?.drift > 0;
    if (!nightly) await receipt(trx, generation, epoch, tag, 'reconcile', operator);
    const summary = { generation, epoch, persistent, completed_at: trx.fn.now(), drift: stats.drift, queued: stats.queued,
      quarantined: stats.quarantined };
    await trx(scans).insert(summary).onConflict('generation').merge();
    return { ...stats, persistent };
  });
}
