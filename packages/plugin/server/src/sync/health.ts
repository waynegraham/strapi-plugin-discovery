import type { Core } from '@strapi/strapi';
import { z } from 'zod';
import type { Traffic } from '../api/telemetry';
import { workUid } from '../projection/almadar';
import { fingerprint } from '../search-core/embeddings';
import { tag } from './contract';
import { monitoring } from './monitoring';
import { audit, checkEpoch, history, retryRequest } from './recovery';
import { generations, release, type Catalog } from './release';
import { state } from './state';
import { jobs, vectorTarget } from './vector-index';

const count = z.int().nonnegative();
const bucket = z.object({ doc_count: count }).transform(value => value.doc_count);
const response = z.object({
  timed_out: z.literal(false), _shards: z.object({ failed: z.literal(0) }),
  hits: z.object({ total: z.object({ value: count, relation: z.literal('eq') }) }),
  aggregations: z.object({ ar: bucket, en: bucket, vectorAr: bucket, vectorEn: bucket }),
});
const queue = z.object({ pending: count, quarantined: count, age: count.nullable() });
const scan = z.object({
  drift: count, queued: count, persistent: z.boolean(), quarantined: count,
  completed_at: z.coerce.date().transform(value => value.toISOString()),
});
const build = z.object({ generation: tag, prepared: z.boolean(), replay: z.boolean(), remaining: count, missing: count });

async function coverage(strapi: Core.Strapi, index: string) {
  try {
    const client = strapi.plugin('discovery').service('connection').readClient();
    const { hits, aggregations } = response.parse((await client.search({
      index, allow_partial_search_results: false, body: {
        size: 0, track_total_hits: true, aggs: {
          ar: { filter: { term: { availableLocales: 'ar' } } },
          en: { filter: { term: { availableLocales: 'en' } } },
          vectorAr: { filter: { exists: { field: 'vectorAr' } } },
          vectorEn: { filter: { exists: { field: 'vectorEn' } } },
        },
      },
    })).body);
    return { total: hits.total.value, ...aggregations };
  } catch {
    // Keep recovery available during an engine outage. Unknown is never zero.
    return null;
  }
}

export function reports(strapi: Core.Strapi, configured: () => Catalog) {
  const monitor = monitoring(strapi, () => configured().stream);
  async function snapshot() {
    const db = strapi.db.connection;
    const catalog = configured();
    const { stream } = catalog;
    const { generation, epoch, index } = await release(db, catalog);
    const verify = async () => checkEpoch((await release(db, catalog)).epoch, epoch);
    // Match vector-worker eligibility, including live rollback and staging targets.
    const vectors = db(jobs + ' as j').join(generations + ' as g', function () {
      this.on('g.stream', 'j.stream').andOn('g.tag', 'j.tag');
    }).where({ 'j.stream': stream, 'g.model_fingerprint': fingerprint, 'g.prepared': true })
      .where('j.missing', '>', 0)
      .andWhere(q => q.where('g.tag', generation).orWhere('g.base_epoch', epoch)
        .orWhereRaw('g.keep_until > clock_timestamp()'));
    const publications = db(state + ' as s').where({ 's.generation': stream, 's.dirty': true });
    return { db, stream, generation, epoch, index, verify, vectors, publications };
  }

  async function health(local: Traffic = []) {
    const { db, stream, generation, epoch, index, verify, vectors, publications } = await snapshot();
    const [published, indexed, target, latest, publication, vector, builds, shared] = await Promise.all([
      strapi.documents(workUid).count({ status: 'published' }),
      coverage(strapi, index),
      db(generations).where({ stream, tag: generation }).first(),
      db('discovery_sync.scans').where({ generation: stream, epoch }).first(),
      publications.leftJoin('discovery_sync.events as e', function () {
        this.on('e.generation', 's.generation').andOn('e.uid', 's.uid')
          .andOn('e.document_id', 's.document_id').andOn('e.version', 's.desired');
      }).select(db.raw(`
        count(*) filter (where last_error is distinct from 'quarantined')::int as pending,
        count(*) filter (where last_error = 'quarantined')::int as quarantined,
        floor(extract(epoch from now() - min(e.created_at)
          filter (where last_error is distinct from 'quarantined')))::int as age`)).first(),
      vectors.select(db.raw(`
        count(*) filter (where attempts < 5)::int as pending,
        count(*) filter (where attempts = 5)::int as quarantined,
        floor(extract(epoch from now() - min(queued_at) filter (where attempts < 5)))::int as age`)).first(),
      db(generations + ' as g').where({ stream, base_epoch: epoch }).whereNotNull('build_id')
        .whereNot('tag', generation).orderBy('tag').select('tag as generation', 'prepared', db.raw(`
          (g.model_fingerprint is not null and exists (select 1 from discovery_sync.events e
            where e.generation=g.stream and e.id>g.watermark)) as replay,
          (select count(*)::int from discovery_sync.backfill b where b.stream=g.stream and b.tag=g.tag) as remaining,
          (select coalesce(sum(missing),0)::int from discovery_sync.vector_jobs j
            where j.stream=g.stream and j.tag=g.tag) as missing`)),
      monitor.read(),
    ]);
    await verify();
    const report = { epoch, generation, published: count.parse(published), indexed, embeddings: !!vectorTarget(stream, target),
      scan: latest ? scan.parse(latest) : null, publication: queue.parse(publication), vector: queue.parse(vector),
      builds: z.array(build).parse(builds) };
    const traffic = shared?.traffic ?? local;
    const alerts = {
      Read: !indexed,
      PublicationWorker: shared && (shared.workers.publication === null || shared.workers.publication >= 90),
      VectorWorker: shared && (report.embeddings || report.vector.pending || report.vector.quarantined)
        && (shared.workers.vector === null || shared.workers.vector >= 90),
      PublicationLag: report.publication.pending && (report.publication.age === null || report.publication.age >= 60),
      VectorLag: report.vector.pending && (report.vector.age === null || report.vector.age >= 300),
      Quarantine: report.publication.quarantined || report.vector.quarantined,
      PersistentDrift: report.scan?.persistent,
      Drift: report.scan?.drift && !report.scan.persistent,
      Errors: traffic.some(row => row.errors),
      Fallback: traffic.some(row => row.fallbacks),
      Unavailable: !shared,
      Incomplete: shared?.incomplete,
    };
    const warnings = (Object.keys(alerts) as (keyof typeof alerts)[]).filter(key => alerts[key]);
    return { ...report, monitoring: shared, warnings };
  }

  async function recovery() {
    const { db, stream, epoch, verify, vectors, publications } = await snapshot();
    const [failed, missing, receipts] = await Promise.all([
      publications.where('last_error', 'quarantined').orderBy(['uid', 'document_id']).limit(50)
        .select('uid', 'document_id as documentId', 'desired as version'),
      vectors.where('attempts', 5).orderBy(['j.tag', 'j.document_id']).limit(50)
        .select('j.tag as generation', 'j.document_id as documentId', 'j.version'),
      db(audit).where({ stream }).orderBy('id', 'desc').limit(10)
        .select('actor', 'action', 'epoch', 'tag as generation', 'created_at as at',
          'uid', 'document_id as documentId', 'version', 'queued_version as queuedVersion'),
    ]);
    await verify();
    return { epoch, history: z.array(history).parse(receipts), failures: [
      ...failed.map(row => retryRequest.parse({ kind: 'publication', epoch, ...row })),
      ...missing.map(row => retryRequest.parse({ kind: 'vector', epoch, ...row })),
    ] };
  }

  return { health, recovery, monitor };
}

export type HealthReport = Awaited<ReturnType<ReturnType<typeof reports>['health']>>;
export type RecoveryReport = Awaited<ReturnType<ReturnType<typeof reports>['recovery']>>;
