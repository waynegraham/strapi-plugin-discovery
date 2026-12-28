import type { Core } from '@strapi/strapi';
import { z } from 'zod';
import type { Outcome } from '../api/telemetry';
import type { Input } from '../api/contract';

// Fixed histogram boundaries in milliseconds. The last counter is overflow.
// Merge the counters before finding the percentile across hosts and minutes.
const bounds = [10, 25, 50, 100, 200, 300, 500, 750, 900, 1500, 3000, 5000, 10000, 30000, 60000];
const width = bounds.length + 1;
const count = z.int().nonnegative();
const dimensions = z.object({ locale: z.enum(['ar', 'en']), mode: z.enum(['browse', 'lexical', 'hybrid', 'semantic']) });
const bucket = dimensions.extend({
  requests: count, errors: count, empty: count, restarts: count, fallbacks: count, latency: z.array(count).length(width),
}).refine(row => row.latency.reduce((total, n) => total + n, 0) === row.requests
  && row.errors + row.restarts + Math.max(row.empty, row.fallbacks) <= row.requests);
const trend = dimensions.extend({ requests: count, empty: count, priorRequests: count, priorEmpty: count })
  .refine(row => row.empty <= row.requests && row.priorEmpty <= row.priorRequests);
const beat = z.object({ kind: z.enum(['publication', 'vector']), age: count });
type Bucket = z.infer<typeof bucket>;
type Kind = z.infer<typeof beat>['kind'];

export const monitoringSchema = `
  create table if not exists discovery_sync.search_metrics (
    stream text references discovery_sync.releases, bucket timestamptz not null,
    locale text not null check (locale in ('ar', 'en')),
    mode text not null check (mode in ('browse', 'lexical', 'hybrid', 'semantic')),
    requests integer not null, errors integer not null, empty integer not null,
    restarts integer not null, fallbacks integer not null,
    latency integer[] not null check (cardinality(latency) = ${width}),
    primary key (stream, bucket, locale, mode)
  );
  create table if not exists discovery_sync.worker_heartbeats (
    stream text references discovery_sync.releases,
    kind text not null check (kind in ('publication', 'vector')), seen timestamptz not null,
    primary key (stream, kind)
  );`;

// Sort keys before locking them so concurrent hosts can safely upsert a batch.
// The database clock assigns the minute, independent of each host's clock.
const append = `insert into discovery_sync.search_metrics as m
  (stream, bucket, locale, mode, requests, errors, empty, restarts, fallbacks, latency)
  select ?, date_trunc('minute', statement_timestamp()), locale, mode, requests, errors, empty, restarts, fallbacks, latency
  from jsonb_to_recordset(?::jsonb) as b(locale text, mode text, requests int, errors int, empty int,
    restarts int, fallbacks int, latency int[]) order by locale, mode
  on conflict (stream, bucket, locale, mode) do update set
    requests = m.requests + excluded.requests, errors = m.errors + excluded.errors,
    empty = m.empty + excluded.empty, restarts = m.restarts + excluded.restarts,
    fallbacks = m.fallbacks + excluded.fallbacks,
    latency = array[${Array.from({ length: width }, (_, i) => `m.latency[${i + 1}] + excluded.latency[${i + 1}]`).join(',')}]`;

function traffic(rows: unknown) {
  const groups = new Map<string, Bucket>();
  for (const row of z.array(bucket).max(120).parse(rows)) {
    const key = row.locale + row.mode;
    const group = groups.get(key);
    if (!group) groups.set(key, row);
    else {
      for (const field of ['requests', 'errors', 'empty', 'restarts', 'fallbacks'] as const) group[field] += row[field];
      row.latency.forEach((n, i) => { group.latency[i] += n; });
    }
  }
  return [...groups.values()].map(({ latency, ...group }) => {
    let rank = Math.ceil(group.requests * 0.95);
    const index = latency.findIndex(n => (rank -= n) <= 0);
    return { ...group, p95: index < bounds.length ? bounds[index] : null };
  });
}

export function monitoring(strapi: Core.Strapi, target: () => string) {
  const pending = new Map<string, Bucket>();
  let writing: Promise<void> | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  let maintenance: Promise<void> | undefined;
  let nextPrune = 0;
  let incompleteUntil = 0;

  function record(locale: Input['locale'], mode: Input['profile'] | 'browse', ms: number, outcome: Outcome) {
    if (!dimensions.shape.locale.options.includes(locale) || !dimensions.shape.mode.options.includes(mode)) return;
    const key = locale + mode;
    let row = pending.get(key);
    if (!row) {
      row = { locale, mode, requests: 0, errors: 0, empty: 0, restarts: 0, fallbacks: 0, latency: Array(width).fill(0) };
      pending.set(key, row);
    }
    row.requests++;
    const index = bounds.findIndex(limit => ms <= limit);
    row.latency[index < 0 ? bounds.length : index]++;
    if (outcome === 'error') row.errors++;
    else if (outcome === 'restart') row.restarts++;
    else {
      if (outcome.zero) row.empty++;
      if (outcome.fallback) row.fallbacks++;
    }
  }

  async function flush() {
    while (writing) await writing;
    if (!pending.size) return;
    const payload = JSON.stringify([...pending.values()]);
    pending.clear();
    writing = (async () => {
      try {
        await strapi.db.connection.raw(append, [target(), payload]);
      } catch {
        // A lost acknowledgement may mean the batch committed. Never replay it.
        incompleteUntil = Date.now() + 900000;
        strapi.log.warn('Discovery search metrics write failed. Recent totals may be incomplete.');
      }
    })().finally(() => { writing = undefined; });
    await writing;
  }

  async function prune() {
    try {
      await strapi.db.connection.raw(`delete from discovery_sync.search_metrics
        where stream = ? and bucket <= statement_timestamp() - interval '48 hours'`, [target()]);
    } catch {
      strapi.log.warn('Discovery search metrics cleanup failed. Check retention.');
    }
  }

  function start() {
    if (timer) return;
    timer = setInterval(() => {
      if (!writing) void flush();
      if (!maintenance && Date.now() >= nextPrune) {
        nextPrune = Date.now() + 3600000;
        maintenance = prune().finally(() => { maintenance = undefined; });
      }
    }, 10000);
    timer.unref();
  }

  async function close() {
    clearInterval(timer);
    timer = undefined;
    await Promise.all([flush(), maintenance]);
  }

  async function heartbeat(kind: Kind) {
    try {
      await strapi.db.connection.raw(`insert into discovery_sync.worker_heartbeats as w (stream, kind, seen)
        values (?, ?, statement_timestamp()) on conflict (stream, kind) do update
        set seen = greatest(w.seen, excluded.seen)`, [target(), kind]);
    } catch {
      strapi.log.warn('Discovery worker heartbeat failed. Check monitoring access.');
    }
  }

  async function read() {
    try {
      await flush();
      const stream = target();
      // Keep the same cutoff and snapshot if another replica flushes between reads.
      const { recent, history, pulses } = await strapi.db.connection.transaction(async db => {
        const recent = await db.raw(`select locale, mode, requests, errors, empty, restarts, fallbacks, latency
          from discovery_sync.search_metrics where stream = ?
            and bucket > now() - interval '15 minutes' and bucket <= now()
          order by locale, mode`, [stream]);
        const history = await db.raw(`select locale, mode,
            coalesce(sum(requests) filter (where current_day), 0)::float8 as requests,
            coalesce(sum(empty) filter (where current_day), 0)::float8 as empty,
            coalesce(sum(requests) filter (where not current_day), 0)::float8 as "priorRequests",
            coalesce(sum(empty) filter (where not current_day), 0)::float8 as "priorEmpty"
          from (select *, bucket > now() - interval '24 hours' as current_day
            from discovery_sync.search_metrics where stream = ?
            and bucket > now() - interval '48 hours' and bucket <= now()) b
          group by locale, mode order by locale, mode`, [stream]);
        const pulses = await db.raw(`select kind, greatest(0, floor(extract(epoch from now() - seen)))::int as age
          from discovery_sync.worker_heartbeats where stream = ?`, [stream]);
        return { recent, history, pulses };
      }, { isolationLevel: 'repeatable read', readOnly: true });
      const workers: Record<Kind, number | null> = { publication: null, vector: null };
      for (const row of z.array(beat).max(2).parse(pulses.rows)) workers[row.kind] = row.age;
      return { traffic: traffic(recent.rows), trends: z.array(trend).max(8).parse(history.rows), workers,
        incomplete: Date.now() < incompleteUntil };
    } catch {
      // Never make recovery or the exact local window depend on analytics.
      return null;
    }
  }

  return { record, start, close, flush, prune, heartbeat, read };
}
