import type { Core, UID } from '@strapi/strapi';
import { z } from 'zod';
import { documentId, publicDocument } from '../projection/document';
import { authorityUids, workUid as work } from '../projection/almadar';
import { publishedReader } from '../projection/reader';
import { workTemplate } from '../search-core/work-template';
import { invalidation, syncTarget } from './contract';
import { migrate } from './migration';
import { vectorWorker } from './vector-worker';
import { write } from './write';
import { captureAuthority } from './authority';
import { hash, invalidate, links, replaceLinks, state, storedLinks, type Reader } from './state';
import { reconcile } from './reconcile';
import { rebuilds } from './rebuild';
import { checkEpoch, record, type Operator } from './recovery';
import { reports } from './health';
import { Conflict, revision, revisions } from './revisions';
import { release, writeTargets, type Catalog } from './release';

const authorities = new Set<string>(Object.values(authorityUids));
const actions = new Set(['create', 'update', 'publish', 'unpublish', 'delete']);

// Opt-in native i18n adapter for a localized, plain string title. Fetch each
// published locale explicitly so a missing translation never falls back.
function nativeReader(strapi: Core.Strapi, uid: UID.ContentType) {
  const model = strapi.contentType(uid);
  const localized = z.object({ i18n: z.object({ localized: z.literal(true) }) });
  if (!localized.safeParse(model?.pluginOptions).success || model.attributes.title?.type !== 'string' ||
      !localized.safeParse(model.attributes.title.pluginOptions).success || !model.options?.draftAndPublish)
    throw new Error('Expected a localized publishable title');
  const title = publishedReader(strapi, uid, { fields: ['title'] }, value => {
    const entry = z.object({
      publishedAt: z.union([z.date(), z.iso.datetime({ offset: true })]), title: z.string().nullish(),
    }).safeParse(value);
    if (!entry.success) throw new Error('Invalid localized publication');
    return entry.data.title?.trim();
  });
  return async (id: string) => publicDocument(uid, {
    documentId: id, identifier: id, description: {}, authorities: [],
    title: { ar: await title(id, 'ar') ?? undefined, en: await title(id, 'en') ?? undefined },
  });
}

export function publicationSync({ strapi }: { strapi: Core.Strapi }) {
  const { db } = strapi;
  const readers = new Map<string, Reader>();
  let catalog: Catalog | undefined;

  function configured() {
    if (!catalog) throw new Error('Discovery sync is disabled');
    return catalog;
  }
  const target = () => configured().stream;

  function parse(value: unknown) {
    const job = invalidation.safeParse(value);
    if (!job.success || job.data.generation !== target() || !readers.has(job.data.uid))
      throw new Error('Invalid Discovery job');
    return job.data;
  }

  async function enable(input: unknown) {
    if (catalog) throw new Error('Discovery sync already configured');
    const config = syncTarget.parse(input);
    if (config.nativeUid && authorities.has(config.nativeUid)) throw new Error('Expected a separate collection');
    const template = workTemplate(config.prefix);
    const { mappingHash } = template.body._meta;
    readers.set(work, strapi.plugin('discovery').service('workProjection').read);
    if (config.nativeUid) readers.set(config.nativeUid, nativeReader(strapi, config.nativeUid as UID.ContentType));
    const stream = template.name + '-' + config.generation;
    await migrate(db, stream, config.prefix, config.generation, mappingHash);
    catalog = { stream, prefix: config.prefix, name: template.name, mappingHash };

    strapi.documents.use(async ({ uid, params, action }, next) => {
      if ((!readers.has(uid) && !authorities.has(uid)) || !actions.has(action)) return next();
      if ((action === 'create' || action === 'update') && (!('status' in params) || params.status !== 'published'))
        return next();
      const prior = 'documentId' in params ? params.documentId : undefined;
      const identity = (result: unknown) => prior ? documentId.parse(prior) : z.object({ documentId }).parse(result).documentId;
      const capture = () => db.transaction(async ({ trx }) => {
        await release(trx, configured(), 'share');
        const read = readers.get(work)!;
        if (authorities.has(uid))
          return captureAuthority<Awaited<ReturnType<typeof next>>>(
            strapi, trx, target(), uid, prior, read, next, identity);
        const before = uid === work && prior ? links(await read(prior)) : [];
        const result = await next();
        const id = identity(result);
        const after = uid === work ? links(await read(id)) : [];
        const key = { generation: target(), uid, document_id: id };
        await invalidate(trx, key, action, before, after);
        return result;
      });
      return db.inTransaction() ? db.savepoint(capture) : capture();
    });
  }

  async function apply(value: unknown) {
    const job = parse(value);
    const key = { generation: job.generation, uid: job.uid, document_id: job.documentId };
    return db.transaction(async ({ trx }) => {
      const indices = await writeTargets(trx, configured());
      // Keep this lock through the external write. A competing worker or edit
      // cannot advance this key between the published read and acknowledgement.
      const row = await trx(state).where(key).forUpdate().first();
      if (!row || row.desired !== job.version || row.applied >= job.version) return 'obsolete';
      if (row.queued < job.version) throw new Error('Unqueued publication');
      const record = await readers.get(job.uid)!(job.documentId);
      const client = strapi.plugin('discovery').service('connection').indexingClient();
      if (!client) throw new Error('Indexing unavailable');
      for (const { index: generation, revisionId, vectors } of indices) {
        const { config } = await revision(trx, configured(), revisionId);
        await write(client, { ...job, generation }, record, config.mappingHash, trx, vectors);
      }
      await replaceLinks(trx, key, links(record));
      await trx(state).where(key).update({
        applied: job.version, last_error: null, updated_at: trx.fn.now(),
        content_hash: hash(record?._source),
      });
      return record ? 'indexed' : 'removed';
    });
  }

  async function failed(value: unknown, final: boolean) {
    const job = parse(value);
    await db.connection(state).where({
      generation: job.generation, uid: job.uid, document_id: job.documentId, desired: job.version, dirty: true,
    }).update({ last_error: final ? 'quarantined' : 'retrying' });
  }

  async function retry(value: unknown, operator?: Operator) {
    const job = parse(value);
    const key = { generation: job.generation, uid: job.uid, document_id: job.documentId };
    return db.connection.transaction(async trx => {
      const current = await release(trx, configured(), 'share');
      checkEpoch(current.epoch, operator?.epoch);
      const row = await trx(state).where({ ...key, dirty: true, desired: job.version, last_error: 'quarantined' })
        .forUpdate().first();
      if (!row) throw new Conflict('Quarantined version no longer current');
      const prior = await storedLinks(trx, key);
      const queuedVersion = await invalidate(trx, key, 'retry', prior, prior);
      await record(trx, job.generation, current.epoch, current.generation, 'publication', operator, { ...job, queuedVersion });
      return queuedVersion;
    });
  }

  async function quarantine() {
    const rows = await db.connection(state).where({ generation: target(), dirty: true, last_error: 'quarantined' })
      .select('generation', 'uid', 'document_id as documentId', 'desired as version').orderBy(['uid', 'document_id']);
    return rows.map(parse);
  }

  return { enable, enabled: () => !!catalog, target, parse, apply, failed, retry, quarantine,
    ...reports(strapi, configured),
    ...rebuilds(strapi, readers, configured),
    vectors: vectorWorker(strapi, readers, configured),
    revisions: revisions(strapi, configured),
    reconcile: (operator?: Operator) => reconcile(strapi, configured(), readers, false, operator),
    nightly: () => reconcile(strapi, configured(), readers, true),
  };
}
