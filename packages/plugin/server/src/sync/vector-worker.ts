import { randomUUID } from 'node:crypto';
import type { Client } from '@opensearch-project/opensearch';
import type { Core } from '@strapi/strapi';
import { z } from 'zod';
import type { embedding } from '../embedding';
import { workUid as uid } from '../projection/almadar';
import { documentId, source } from '../projection/document';
import { cachedResult, fingerprint } from '../search-core/embeddings';
import { tag } from './contract';
import { destination, generations, release, type Catalog } from './release';
import { checkEpoch, record, type Operator } from './recovery';
import { Conflict, revision } from './revisions';
import { hash, state, type Reader, type Sql } from './state';
import { cache, jobs, lookup, passages, vectorTarget } from './vector-index';
import { write } from './write';

const key = z.object({ tag, document_id: documentId, version: z.int32().positive() });
const job = key.extend({
  content_hash: z.string().regex(/^[a-f0-9]{64}$/), attempts: z.int().min(0).max(4),
  build_id: z.uuid(), revision_id: z.uuid(),
});
type Claim = z.infer<typeof job> & { stream: string; epoch: number; lease: string };

export function vectorWorker(strapi: Core.Strapi, readers: Map<string, Reader>, configured: () => Catalog) {
  const { db } = strapi;
  const provider = () => strapi.plugin('discovery').service<ReturnType<typeof embedding>>('embedding');

  async function status(value: unknown) {
    const target = { stream: configured().stream, tag: tag.parse(value) };
    const generation = await db.connection(generations).where(target).first();
    if (!vectorTarget(target.stream, generation))
      throw new Error('Expected vector generation');
    const row = await db.connection(jobs).where(target).select(db.connection.raw(`
      count(*)::int as works, (count(ar) + count(en))::int as locales,
      coalesce(sum(missing),0)::int as missing,
      count(*) filter (where attempts = 5)::int as quarantined`)).first();
    const pending = await db.connection('discovery_sync.backfill').where(target).first();
    return { generation: target.tag, fingerprint, ...row, copying: !generation.prepared || !!pending };
  }

  async function quarantine(value: unknown) {
    const rows = await db.connection(jobs).where({ stream: configured().stream, tag: tag.parse(value), attempts: 5 })
      .orderBy('document_id');
    return rows.map(row => key.parse(row));
  }

  async function retry(value: unknown, operator?: Operator) {
    const target = key.strict().parse(value);
    const catalog = configured();
    const { stream } = catalog;
    return db.connection.transaction(async trx => {
      const current = await release(trx, catalog, 'share');
      checkEpoch(current.epoch, operator?.epoch);
      const eligible = await trx(generations).where({ stream, tag: target.tag, prepared: true, model_fingerprint: fingerprint })
        .andWhere(q => q.where('tag', current.generation).orWhere('base_epoch', current.epoch)
          .orWhereRaw('keep_until > clock_timestamp()')).first();
      const changed = eligible && await trx(jobs).where({ ...target, stream, attempts: 5 }).where('missing', '>', 0)
        .update({ attempts: 0, due: trx.fn.now(), queued_at: trx.fn.now() });
      if (!changed) throw new Conflict('Quarantined vector version no longer current');
      const queuedVersion = target.version;
      await record(trx, stream, current.epoch, target.tag, 'vector', operator,
        { documentId: target.document_id, version: target.version, queuedVersion });
      return { queuedVersion };
    });
  }

  // A short lease keeps inference outside both
  // the SQL transaction and the lexical queue. Crashed owners expire.
  async function claim(catalog: Catalog) {
    const { stream } = catalog;
    return db.connection.transaction(async trx => {
      const current = await release(trx, catalog, 'share');
      // Serialize only claim selection, so two workers never lease the
      // same passage while another request is in flight for this stream.
      await trx.raw('select pg_advisory_xact_lock(hashtext(?))', ['embedding:' + stream]);
      const row = await trx(jobs + ' as j').join(generations + ' as g', function () {
        this.on('g.stream', 'j.stream').andOn('g.tag', 'j.tag');
      }).where({ 'j.stream': stream, 'g.model_fingerprint': fingerprint, 'g.prepared': true })
        .where('j.missing', '>', 0).where('j.attempts', '<', 5).whereRaw('j.due <= clock_timestamp()')
        .andWhere(q => q.where('g.tag', current.generation).orWhere('g.base_epoch', current.epoch)
          .orWhereRaw('g.keep_until > clock_timestamp()'))
        .whereNotExists(trx(jobs + ' as busy').select('busy.lease').where({ 'busy.stream': stream })
          .whereNotNull('busy.lease').whereRaw('busy.due > clock_timestamp()')
          .whereRaw('(j.ar in (busy.ar, busy.en) or j.en in (busy.ar, busy.en))'))
        .orderBy('j.due').forUpdate('j').skipLocked().first('j.*', 'g.build_id', 'g.revision_id');
      if (!row) return;
      const result = { ...job.parse(row), stream, epoch: current.epoch, lease: randomUUID() };
      await trx(jobs).where({ stream, ...key.parse(row) }).update({
        lease: result.lease, due: trx.raw("clock_timestamp() + interval '60 seconds'"),
      });
      return result;
    });
  }

  const owned = (trx: Sql, item: Claim) => trx(jobs).where({
    stream: item.stream, ...key.parse(item), lease: item.lease, content_hash: item.content_hash,
  });

  async function process() {
    const catalog = configured();
    if (db.inTransaction()) throw new Error('Inference requires an independent worker');
    const service = provider();
    if (!service.enabled()) return 'idle';
    const item = await claim(catalog);
    if (!item) return 'idle';
    const { stream, document_id: id, version } = item;
    const read = readers.get(uid)!;
    const stateKey = { generation: stream, uid, document_id: id };
    const obsolete = async () => {
      await owned(db.connection, item).update({ lease: null, due: db.connection.raw("now() + interval '30 seconds'") });
      return 'obsolete';
    };
    try {
      const before = await db.connection(state).where(stateKey).first('desired');
      const record = await read(id);
      if ((before?.desired ?? 1) !== version || !record || hash(record._source) !== item.content_hash)
        return await obsolete();
      const entries = passages(record);
      const found = await lookup(db.connection, stream, entries.map(entry => entry.digest));
      const missing = [...new Map(entries.filter(entry => !found.has(entry.digest))
        .map(entry => [entry.digest, entry])).values()];
      const results = missing.length ? await service.passages(missing.map(entry => entry.input)) : [];
      if (results.length !== missing.length) throw new Error('Incomplete inference');
      const rows = results.map(({ digest, fingerprint: model, vector, inputTokens, usedTokens, truncated }, i) => {
        if (digest !== missing[i].digest || model !== fingerprint) throw new Error('Unexpected inference');
        const result = cachedResult.parse({ vector, inputTokens, usedTokens, truncated });
        return { stream, fingerprint, digest, result: JSON.stringify(result) };
      });

      // Recheck ownership, source and version after the network call. An
      // existing state lock serializes with D06. For pre-journal Works take
      // the release barrier instead, fencing even the first publication.
      const commit = (cacheOnly: boolean) => db.transaction(async ({ trx }) => {
        const active = await release(trx, catalog, before ? 'share' : 'update');
        if (active.epoch !== item.epoch) return false;
        const saved = await trx(generations).where({ stream, tag: item.tag, build_id: item.build_id,
          revision_id: item.revision_id, prepared: true, model_fingerprint: fingerprint })
          .whereRaw('(tag = ? or base_epoch = ? or keep_until > clock_timestamp())',
            [active.generation, active.epoch]).forShare().first();
        if (!saved) return false;
        const current = await trx(state).where(stateKey).forUpdate().first('desired');
        if ((current?.desired ?? 1) !== version || !await owned(trx, item).forUpdate().first()) return false;
        const fresh = await read(id);
        if (!fresh || hash(fresh._source) !== item.content_hash) return false;
        if (cacheOnly) {
          await trx(cache).insert(rows).onConflict(['stream', 'fingerprint', 'digest']).merge(['result']);
          return true;
        }
        const { index } = destination(catalog, item.tag);
        const client: Client = strapi.plugin('discovery').service('connection').indexingClient();
        const { body } = await client.get({ index, id: fresh._id, realtime: true });
        if (body._index !== index || body._id !== fresh._id || body._version !== version ||
          hash(source.parse(body._source)) !== item.content_hash) throw new Error('Stale lexical document');
        const { config } = await revision(trx, catalog, item.revision_id);
        await write(client, { generation: index, uid, documentId: id, version },
          fresh, config.mappingHash, trx, vectorTarget(stream, saved));
        return true;
      });
      // Persist validated results separately. Losing the OpenSearch response
      // must not repeat model work. Recheck every guard before attachment.
      if (rows.length && !await commit(true)) return await obsolete();
      return await commit(false) ? 'embedded' : await obsolete();
    } catch {
      const attempts = item.attempts + 1;
      const updated = await owned(db.connection, item).update({ attempts, lease: null,
        due: db.connection.raw("clock_timestamp() + (? + random()) * interval '1 second'", [2 ** item.attempts]) });
      if (!updated) return 'obsolete';
      return attempts === 5 ? 'quarantined' : 'retrying';
    }
  }
  return { process, status, quarantine, retry };
}
