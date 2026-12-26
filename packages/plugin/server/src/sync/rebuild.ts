import { randomUUID } from 'node:crypto';
import type { Client } from '@opensearch-project/opensearch';
import type { Core } from '@strapi/strapi';
import { z } from 'zod';
import { documentId } from '../projection/document';
import { workTemplate } from '../search-core/work-template';
import { tag } from './contract';
import { publishedIds } from './reconcile';
import { destination, generations, release, releases, type Catalog } from './release';
import { state, type Reader, type Sql } from './state';
import { validate } from './validate';
import { write } from './write';

const pending = 'discovery_sync.backfill';
const events = 'discovery_sync.events';
const batchSize = 50;
const build = z.object({
  build_id: z.uuid().nullable(), base_epoch: z.int32().nonnegative(),
  watermark: z.string().regex(/^[0-9]+$/), prepared: z.boolean(),
});
const decision = z.strictObject({
  operation: z.enum(['activate', 'rollback']), generation: tag, epoch: z.int32().positive(),
  actor: z.string().trim().min(1).max(128), reason: z.string().trim().min(1).max(512),
});

async function checkIndex(client: Client, index: string, catalog: Catalog, id: string | null) {
  const { body } = await client.indices.getMapping({ index });
  const meta = body[index]?.mappings?._meta;
  if (meta?.mappingHash !== catalog.mappingHash || (id && meta.buildId !== id))
    throw new Error('Incompatible or unowned generation');
}

async function ensureAlias(client: Client, index: string, name: string, create: boolean) {
  if (create && !(await client.indices.existsAlias({ name })).body)
    await client.indices.putAlias({ index, name });
  const { body } = await client.indices.getAlias({ name });
  const options = body[index]?.aliases?.[name];
  if (Object.keys(body).length !== 1 || !options || Object.keys(options).length)
    throw new Error('Unexpected generation alias');
}

export function rebuilds(strapi: Core.Strapi, readers: Map<string, Reader>, configured: () => Catalog) {
  const { db } = strapi;
  function context(value: unknown) {
    const catalog = configured();
    const target = destination(catalog, tag.parse(value));
    if (db.inTransaction()) throw new Error('Generation operations require their own transaction');
    const client: Client = strapi.plugin('discovery').service('connection').indexingClient();
    if (!client) throw new Error('Indexing unavailable');
    return { catalog, target, client, key: { stream: catalog.stream, tag: target.generation } };
  }

  async function begin(value: unknown) {
    const { catalog, key, target, client } = context(value);
    if ((await client.indices.exists({ index: target.index })).body ||
        (await client.indices.existsAlias({ name: target.alias })).body)
      throw new Error('Generation already exists');
    return db.connection.transaction(async trx => {
      // Sequence allocation order alone says nothing about commit order.
      await trx.raw('set transaction isolation level read committed');
      const current = await release(trx, catalog, 'update');
      const last = await trx(events).where({ generation: key.stream }).orderBy('id', 'desc').first('id');
      const watermark = String(last?.id ?? 0);
      await trx(generations).insert({ ...key, watermark, base_epoch: current.epoch, build_id: randomUUID() });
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
        await read(id), catalog.mappingHash);
    }
  }

  async function step(value: unknown, limit = batchSize) {
    z.int().min(1).max(batchSize).parse(limit);
    const ctx = context(value);
    const { catalog, target, key, client } = ctx;
    return db.transaction(async ({ trx }) => {
      await trx.raw('set transaction isolation level repeatable read');
      const current = await release(trx, catalog, 'share');
      const row = build.parse(await trx(generations).where(key).forUpdate().first());
      if (!row.build_id || row.base_epoch !== current.epoch) throw new Error('Stale rebuild');
      if (!row.prepared && !(await client.indices.exists({ index: target.index })).body) {
        const template = workTemplate(catalog.prefix).body.template;
        await client.indices.create({ index: target.index, body: {
          ...template,
          mappings: { ...template.mappings, _meta: { ...template.mappings._meta, buildId: row.build_id } },
        } });
      }
      await checkIndex(client, target.index, catalog, row.build_id);
      if (!row.prepared) {
        for (const uid of readers.keys()) {
          const ids = [...await publishedIds(strapi, uid)];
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
      return { generation: key.tag, epoch: current.epoch, copied: batch.length, ready };
    });
  }

  async function switchRelease(input: unknown) {
    const { operation, generation, epoch, actor, reason } = decision.parse(input);
    const ctx = context(generation);
    const { catalog, target, key, client } = ctx;
    return db.transaction(async ({ trx }) => {
      // After waiting for writers, replay and validate against fresh snapshots.
      await trx.raw('set transaction isolation level read committed');
      const current = await release(trx, catalog, 'update');
      if (epoch !== current.epoch) throw new Error('Stale release');
      const row = build.parse(await trx(generations).where(key).first());
      const activating = operation === 'activate';
      if (activating) {
        if (row.base_epoch !== epoch || !row.prepared || await trx(pending).where(key).first())
          throw new Error('Rebuild is not ready');
      } else if (current.previous !== generation || !(await trx(generations).where(key)
        .whereRaw('keep_until > clock_timestamp()').first())) throw new Error('Rollback unavailable');

      await checkIndex(client, target.index, catalog, row.build_id);
      let replayed = 0;
      if (activating) {
        // Include keys absent from the published inventory. Their last event
        // can be a delete, withdrawal or a change to a linked authority.
        const changes = await trx(events).where({ generation: key.stream }).where('id', '>', row.watermark)
          .distinct('uid', 'document_id');
        await copy(trx, ctx, changes);
        replayed = changes.length;
      }
      const report = await validate(strapi, trx, readers, client, target.index, catalog);
      await ensureAlias(client, target.index, target.alias, activating);

      const next = { active: generation, previous: current.generation, epoch: epoch + 1 };
      await trx(generations).where({ stream: key.stream, tag: current.generation })
        .update({ keep_until: trx.raw("clock_timestamp() + interval '168 hours'") });
      await trx(generations).where(key).update({ keep_until: null });
      await trx(releases).where({ stream: key.stream }).update(next);
      await trx('discovery_sync.activations').insert({ stream: key.stream, ...next, actor, reason, operation });
      return { ...next, ...report, replayed };
    });
  }

  return { begin, step, switchRelease, release: () => release(db.connection, configured()) };
}
