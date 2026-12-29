import { checkApprovals } from './field-approvals';
import { randomUUID } from 'node:crypto';
import type { Client } from '@opensearch-project/opensearch';
import type { Core } from '@strapi/strapi';
import { z } from 'zod';
import { documentId } from '../projection/document';
import { workTemplate } from '../search-core/work-template';
import { tag } from './contract';
import { checkEpoch, record, type Operator } from './recovery';
import { publishedIds } from './reconcile';
import { destination, generations, release, releases, type Catalog } from './release';
import { state, type Reader, type Sql } from './state';
import { validate } from './validate';
import { fingerprint } from '../search-core/embeddings';
import { checkModel, vectorMapping, vectorTarget, type VectorTarget } from './vector-index';
import { write } from './write';
import { actor, candidate, checkParent, codec, Conflict, parent, reason, revision, validateFields } from './revisions';

const pending = 'discovery_sync.backfill';
const events = 'discovery_sync.events';
const batchSize = 50;
const build = z.object({
  revision_id: z.uuid(), codec,
  build_id: z.uuid().nullable(), base_epoch: z.int32().nonnegative(),
  watermark: z.string().regex(/^[0-9]+$/), prepared: z.boolean(),
});
const decision = z.strictObject({
  operation: z.enum(['activate', 'rollback', 'recover']), generation: tag, epoch: z.int32().positive(),
  actor, reason,
});
export const publication = parent.extend({ revision: z.uuid(), generation: tag.optional(), reason });
export const reversal = parent.extend({ generation: tag, reason });

async function checkCodec(client: Client, index: string, expected: z.infer<typeof codec>) {
  const { body } = await client.indices.getSettings({ index });
  const settings = body[index]?.settings?.index;
  if (!settings || (settings.codec ?? 'default') !== expected) throw new Conflict('Incompatible index codec');
}

async function checkIndex(client: Client, index: string, catalog: Catalog, id: string | null, vectors: VectorTarget) {
  const { body } = await client.indices.getMapping({ index });
  const meta = body[index]?.mappings?._meta;
  if (meta?.mappingHash !== catalog.mappingHash || (id && meta.buildId !== id))
    throw new Error('Incompatible or unowned generation');
  checkModel(meta, vectors);
}

async function ensureAlias(client: Client, index: string, name: string, create: boolean) {
  if (create && !(await client.indices.existsAlias({ name })).body)
    await client.indices.putAlias({ index, name });
  const { body } = await client.indices.getAlias({ name });
  const options = body[index]?.aliases?.[name];
  if (Object.keys(body).length !== 1 || !options || Object.keys(options).length)
    throw new Error('Unexpected generation alias');
}

async function checkLost(trx: Sql, client: Client, catalog: Catalog, active: string) {
  // A database-only restore carries retention leases for indices on the
  // lost cluster. Never retire a live mirror or infer absence on error.
  const mirrors = await trx(generations).where({ stream: catalog.stream })
    .andWhere(q => q.where({ tag: active }).orWhereRaw('keep_until > clock_timestamp()'));
  if (!mirrors.some(m => m.tag === active)) throw new Conflict('Missing active generation');
  for (const mirror of mirrors) {
    const old = destination(catalog, mirror.tag);
    for (const index of [old.index, old.alias]) {
      const check = await client.indices.exists({ index });
      if (check.statusCode !== 404 || check.body !== false)
        throw new Conflict('Recovery requires absent active and retained indices and aliases');
    }
  }
}

// prepareSnapshot has verified g1. A previously activated analyzer copy must
// also match this frozen projection before the viewer advertises readiness.
export async function verifyLocalRelease(strapi: Core.Strapi, readers: Map<string, Reader>, catalog: Catalog) {
  const db = strapi.db.connection;
  const active = await release(db, catalog);
  const { config } = await revision(db, catalog, active.revisionId);
  validateFields(strapi, config, catalog.snapshot?.boostFields);
  if (active.generation === 'g1') return;
  const client: Client = strapi.plugin('discovery').service('connection').indexingClient();
  const key = { stream: catalog.stream, tag: active.generation };
  const row = build.parse(await db(generations).where(key).first());
  if (!row.build_id || !row.prepared) throw new Error('Incomplete local generation');
  const selected = { ...catalog, mappingHash: config.mappingHash };
  await checkIndex(client, active.index, selected, row.build_id, undefined);
  await checkCodec(client, active.index, config.codec);
  await ensureAlias(client, active.index, active.alias, false);
  await validate(strapi, db, readers, client, active.index, selected, undefined);
}

export function rebuilds(strapi: Core.Strapi, readers: Map<string, Reader>, configured: () => Catalog) {
  const { db } = strapi;
  function context(value: unknown) {
    const catalog = configured();
    const target = destination(catalog, tag.parse(value));
    const client: Client = strapi.plugin('discovery').service('connection').indexingClient();
    if (!client) throw new Error('Indexing unavailable');
    return { catalog, target, client, vectors: undefined as VectorTarget, key: { stream: catalog.stream, tag: target.generation } };
  }

  async function reserve(value: unknown, revisionId: string | undefined, vectors: boolean, operator?: Operator) {
    const { catalog, key, target, client } = context(value);
    if (catalog.snapshot && (vectors || !revisionId)) throw new Conflict('Local releases require a lexical draft');
    if (db.inTransaction()) throw new Error('Generation operations require their own transaction');
    if ((await client.indices.exists({ index: target.index })).body ||
        (await client.indices.existsAlias({ name: target.alias })).body)
      throw new Conflict('Generation already exists');
    return db.connection.transaction(async trx => {
      // Sequence allocation order alone says nothing about commit order.
      await trx.raw('set transaction isolation level read committed');
      const current = await release(trx, catalog, 'update');
      checkEpoch(current.epoch, operator?.epoch);
      const selected = revisionId === undefined ? await revision(trx, catalog, current.revisionId)
        : await candidate(trx, catalog, z.uuid().parse(revisionId), current);
      if (await trx(generations).where(key).first()) throw new Conflict('Generation already reserved');
      const last = await trx(events).where({ generation: key.stream }).orderBy('id', 'desc').first('id');
      const watermark = String(last?.id ?? 0);
      await trx(generations).insert({ ...key, watermark, base_epoch: current.epoch, build_id: randomUUID(),
        revision_id: selected.id, codec: selected.config.codec,
        model_fingerprint: vectors || selected.config.rankedProfiles?.length ? fingerprint : null });
      await record(trx, key.stream, current.epoch, key.tag, 'rebuild', operator);
      return { generation: key.tag, watermark, epoch: current.epoch };
    });
  }

  async function copy(trx: Sql, ctx: ReturnType<typeof context>, rows: unknown[]) {
    const { catalog, client, target } = ctx;
    for (const row of rows) {
      const { uid, document_id: id } = z.object({ uid: z.string(), document_id: documentId }).parse(row);
      const read = readers.get(uid);
      if (!read) throw new Error('Unknown rebuild collection');
      const saved = await trx(state).where({ generation: catalog.stream, uid, document_id: id }).first('desired');
      const version = z.int32().positive().parse(saved?.desired ?? 1);
      await write(client, { generation: target.index, uid, documentId: id, version },
        await read(id), catalog.mappingHash, trx, ctx.vectors);
    }
  }

  async function step(value: unknown, limit = batchSize, operator?: Operator) {
    z.int().min(1).max(batchSize).parse(limit);
    const ctx = context(value);
    if (db.inTransaction()) throw new Error('Generation operations require their own transaction');
    const { catalog, target, key, client } = ctx;
    const progress = await db.transaction(async ({ trx }) => {
      await trx.raw('set transaction isolation level repeatable read');
      const current = await release(trx, catalog, 'share');
      const saved = await trx(generations).where(key).forUpdate().first();
      if (!saved) throw new Conflict('Unknown generation');
      const row = build.parse(saved);
      if (!row.build_id || row.base_epoch !== current.epoch) throw new Conflict('Stale rebuild');
      const { config } = await revision(trx, catalog, row.revision_id);
      if (config.codec !== row.codec)
        throw new Conflict('Incompatible revision');
      ctx.catalog = { ...catalog, mappingHash: config.mappingHash };
      ctx.vectors = vectorTarget(key.stream, saved);
      if (!row.prepared && !(await client.indices.exists({ index: target.index })).body) {
        const template = workTemplate(catalog.prefix, config.analysis).body.template;
        await client.indices.create({ index: target.index, body: {
          ...template,
          settings: { ...template.settings, codec: row.codec, ...(ctx.vectors && { 'index.knn': true }) },
          mappings: { ...template.mappings,
            ...(ctx.vectors && { _source: vectorMapping._source,
              properties: { ...template.mappings.properties, ...vectorMapping.properties } }),
            _meta: { ...template.mappings._meta, buildId: row.build_id,
              ...(ctx.vectors && vectorMapping.metadata) } },
        } });
      }
      await checkIndex(client, target.index, ctx.catalog, row.build_id, ctx.vectors);
      await checkCodec(client, target.index, row.codec);
      if (!row.prepared) {
        for (const uid of readers.keys()) {
          const ids = catalog.snapshot ? [...catalog.snapshot.records.keys()] : [...await publishedIds(strapi, uid)];
          for (let i = 0; i < ids.length; i += 500)
            await trx(pending).insert(ids.slice(i, i + 500).map(document_id => ({ ...key, uid, document_id })));
        }
        await trx(generations).where(key).update({ prepared: true });
      }
      const batch: { uid: string; document_id: string }[] = await trx(pending)
        .where(key).orderBy(['uid', 'document_id']).limit(limit);
      await copy(trx, ctx, batch);
      if (batch.length) await trx(pending).where(key).whereIn(['uid', 'document_id'],
        batch.map(item => [item.uid, item.document_id])).delete();
      const ready = !(await trx(pending).where(key).first());
      await record(trx, key.stream, current.epoch, key.tag, 'step', operator);
      return { generation: key.tag, epoch: current.epoch, copied: batch.length, ready, ...(ctx.vectors && { vectors: true }) };
    });
    if (!ctx.vectors || !progress.ready) return progress;
    // Take a short barrier only to checkpoint journal keys. Copy and model
    // calls stay outside it. Advancing the cursor and enqueuing are atomic.
    return db.connection.transaction(async trx => {
      const current = await release(trx, catalog, 'update');
      if (current.epoch !== progress.epoch) throw new Conflict('Stale rebuild');
      const { watermark } = await trx(generations).where(key).first();
      const last = await trx(events).where({ generation: key.stream }).where('id', '>', watermark)
        .orderBy('id', 'desc').first('id');
      if (last) {
        await trx.raw(`insert into discovery_sync.backfill (stream, tag, uid, document_id)
          select distinct ?::text, ?::text, uid, document_id from discovery_sync.events
          where generation = ? and id > ? on conflict do nothing`, [key.stream, key.tag, key.stream, watermark]);
        await trx(generations).where(key).update({ watermark: last.id });
      }
      return { ...progress, ready: !await trx(pending).where(key).first() };
    });
  }

  type Change = z.infer<typeof decision>
    | (z.infer<typeof publication> & { operation: 'publish'; actor: string })
    | (z.infer<typeof reversal> & { operation: 'revert'; actor: string });

  async function commit(change: Change) {
    const { epoch, actor, reason } = change;
    const catalog = configured();
    if (db.inTransaction()) throw new Error('Release operations require their own transaction');
    return db.transaction(async ({ trx }) => {
      // After waiting for writers, replay and validate against fresh snapshots.
      await trx.raw('set transaction isolation level read committed');
      const current = await release(trx, catalog, 'update');
      if (epoch !== current.epoch) throw new Conflict('Stale release');
      const recovering = change.operation === 'recover';
      if ('parent' in change) checkParent(current, change);
      const generation = change.generation ?? current.generation;
      const same = generation === current.generation;
      const rollback = change.operation === 'rollback' || change.operation === 'revert';
      if (rollback && (generation !== current.previous || !current.previousRevisionId))
        throw new Conflict('Rollback unavailable');
      const revisionId = rollback ? current.previousRevisionId!
        : change.operation === 'publish' ? change.revision : current.revisionId;
      // A D08 operator may rebuild the current revision but cannot publish
      // a different configuration through generation commands.
      if (!('parent' in change) && (same || revisionId !== current.revisionId))
        throw new Conflict('A publisher is required');
      const selected = change.operation === 'publish'
        ? await candidate(trx, catalog, revisionId, current) : await revision(trx, catalog, revisionId);
      validateFields(strapi, selected.config, catalog.snapshot?.boostFields);
      if (change.operation === 'publish' && selected.config.schemaVersion === 2)
        await checkApprovals(strapi, catalog, selected.config.facets);
      const ctx = context(generation);
      ctx.catalog = { ...catalog, mappingHash: selected.config.mappingHash };
      if (same && (await revision(trx, catalog, current.revisionId)).config.mappingHash !== ctx.catalog.mappingHash)
        throw new Conflict('Incompatible mapping');
      const { target, key, client } = ctx;
      const saved = await trx(generations).where(key).first();
      if (!saved) throw new Conflict('Unknown generation');
      const row = build.parse(saved);
      if (row.codec !== selected.config.codec) throw new Conflict('Incompatible generation');
      const activating = !same && !rollback;
      if (activating) {
        if (row.revision_id !== revisionId || row.base_epoch !== epoch || !row.prepared ||
          await trx(pending).where(key).first()) throw new Conflict('Rebuild is not ready for this revision');
      } else if (!same && !(await trx(generations).where(key)
        .whereRaw('keep_until > clock_timestamp()').first())) throw new Conflict('Rollback unavailable');

      if (recovering) await checkLost(trx, client, catalog, current.generation);

      ctx.vectors = vectorTarget(key.stream, saved);
      if (selected.config.rankedProfiles?.length && !ctx.vectors) throw new Conflict('Vector generation required');
      await checkIndex(client, target.index, ctx.catalog, row.build_id, ctx.vectors);
      await checkCodec(client, target.index, row.codec);
      let replayed = 0;
      if (activating) {
        // Include keys absent from the published inventory. Their last event
        // can be a delete, withdrawal or a change to a linked authority.
        const changes = await trx(events).where({ generation: key.stream }).where('id', '>', row.watermark)
          .distinct('uid', 'document_id');
        await copy(trx, ctx, changes);
        replayed = changes.length;
      }
      const report = same ? {} : await validate(strapi, trx, readers, client, target.index, ctx.catalog, ctx.vectors);
      await ensureAlias(client, target.index, target.alias, activating);

      const next = { active: generation, previous: current.generation, epoch: epoch + 1,
        revision_id: revisionId, previous_revision_id: current.revisionId };
      if (recovering) {
        await trx(generations).where({ stream: key.stream }).whereRaw('keep_until > clock_timestamp()')
          .update({ keep_until: null });
      } else if (!same) {
        await trx(generations).where({ stream: key.stream, tag: current.generation })
          .update({ keep_until: trx.raw("clock_timestamp() + interval '168 hours'") });
        await trx(generations).where(key).update({ keep_until: null });
      }
      // Keep the historical pair in the audit record, but do not advertise
      // the lost generation as an eligible rollback target.
      const pointer = recovering ? { ...next, previous: null, previous_revision_id: null } : next;
      await trx(releases).where({ stream: key.stream }).update(pointer);
      const operation = rollback ? 'rollback' : change.operation;
      await trx('discovery_sync.activations').insert({ stream: key.stream, ...next, actor, reason, operation });
      return { ...pointer, ...report, replayed };
    });
  }

  async function resolve() {
    const catalog = configured();
    const current = await release(db.connection, catalog);
    // The immutable UUID pins this lookup even if another transaction
    // advances the pointer after the first SELECT.
    const selected = await revision(db.connection, catalog, current.revisionId);
    const generation = await db.connection(generations).where({ stream: catalog.stream, tag: current.generation }).first();
    return Object.freeze({ ...current, ...(vectorTarget(catalog.stream, generation) && { modelFingerprint: fingerprint }),
      mappingHash: selected.config.mappingHash, config: selected.config });
  }

  async function languageTarget(id?: string) {
    const catalog = configured();
    const current = await resolve();
    const draft = id ? await candidate(db.connection, catalog, id, current, false) : undefined;
    const config = draft?.config ?? current.config;
    const rebuild = config.mappingHash !== current.mappingHash || config.codec !== current.config.codec ||
      (!!config.rankedProfiles?.length && !current.modelFingerprint);
    const base = { stream: catalog.stream };
    // A partially copied generation is resumable, never a preview target.
    const rows = await db.connection(generations).where(rebuild
      ? { ...base, revision_id: id, base_epoch: current.epoch } : { ...base, tag: current.generation })
      .orderBy('tag', 'desc');
    let generation: string | undefined;
    let target;
    for (const saved of rows) {
      const row = build.parse(saved);
      const name = tag.parse(saved.tag);
      generation ??= name;
      if (row.codec !== config.codec || !row.prepared || (rebuild && (!draft?.submitted_at || !row.build_id)) ||
        await db.connection(pending).where({ ...base, tag: name }).first()) continue;
      generation = name;
      target = { index: destination(catalog, name).index, mappingHash: config.mappingHash, buildId: row.build_id };
      break;
    }
    return { target, analysis: config.analysis, release: 'r' + current.epoch, rebuild, generation,
      parent: current.revisionId, epoch: current.epoch, revision: id, submitted: !!draft?.submitted_at };
  }

  return {
    begin: (value: unknown, revisionId?: string, operator?: Operator) => reserve(value, revisionId, false, operator),
    beginVectors: (value: unknown, revisionId?: string, operator?: Operator) => reserve(value, revisionId, true, operator),
    step, release: resolve, languageTarget,
    switchRelease: async (input: unknown) => commit(decision.parse(input)),
    publish: (input: unknown, user: string) => commit({ ...publication.parse(input),
      operation: 'publish', actor: actor.parse(user) }),
    rollback: (input: unknown, user: string) => commit({ ...reversal.parse(input),
      operation: 'revert', actor: actor.parse(user) }),
  };
}
