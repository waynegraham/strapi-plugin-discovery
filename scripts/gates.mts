import { createRequire } from 'node:module';
import { z } from 'zod';
import type { Labels, Row, Study } from './study.mts';
import { identity, pool, row } from './study.mts';

const plugin: typeof import('../packages/plugin/server/src/index').default =
  createRequire(import.meta.url)('strapi-plugin-discovery/strapi-server');
const { measure } = plugin.services.evaluation();
const round = (n: number) => +n.toFixed(6);
const mean = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length;
const metrics = ['ndcg10', 'mrr', 'recall20', 'zero'] as const;
const tasks = ['thematic', 'cross'];
const percentile = (numbers: number[], p: number) => {
  if (!numbers.length) return null;
  return [...numbers].sort((a,b) => a - b)[Math.ceil(numbers.length * p) - 1];
};

type Score = ReturnType<typeof measure>;
type Pair = { query: Row; active: Score; draft: Score };

// Resample whole query families to keep translated variants paired. The same
// draw supplies both systems, so a run is reproducible across machines.
function interval(pairs: Pair[]) {
  const groups = new Map<string, Pair[]>();
  for (const pair of pairs) {
    const key = pair.query.family;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(pair);
  }
  const families = [...groups.values()];
  if (families.length < 2) return null;
  let state = 24;
  const changes = [];
  for (let i = 0; i < 2000; i++) {
    let total = 0, count = 0;
    for (let j = 0; j < families.length; j++) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      const selected = families[Math.floor(state / 4294967296 * families.length)];
      for (const pair of selected) {
        total += pair.draft.ndcg10 - pair.active.ndcg10;
        count++;
      }
    }
    changes.push(round(total / count));
  }
  return [percentile(changes, .025)!, percentile(changes, .975)!];
}

function summary(pairs: Pair[]) {
  if (!pairs.length) return null;
  const scores = (which: 'active' | 'draft' | 'delta') => {
    const metric = (key: typeof metrics[number]) => round(mean(pairs.map(({ draft, active }) =>
      which === 'active' ? active[key] : which === 'draft' ? draft[key] : draft[key] - active[key])));
    return { ndcg10: metric('ndcg10'), mrr: metric('mrr'), recall20: metric('recall20'), zero: metric('zero') };
  };
  const active = scores('active'), draft = scores('draft');
  const baseline = mean(pairs.map(p => p.active.ndcg10));
  const delta = mean(pairs.map(p => p.draft.ndcg10 - p.active.ndcg10));
  return { count: pairs.length, active, draft, delta: scores('delta'),
    relativeGain: baseline > 0 ? round(delta / baseline) : null, delta95: interval(pairs) };
}

export function relevance(input: Study, labels: Labels, split: 'dev' | 'blind') {
  const entries = input.rows.filter(q => q.split === split);
  const scored = entries.map(query => {
    const grades = labels.get(query.id);
    if (!grades || pool(query).some(id => !grades.has(id))) throw new Error('Incomplete judgment pool');
    return { query, active: measure(query.active, grades), draft: measure(query.draft, grades) };
  });
  const pairs = scored.filter(p => !p.query.fallback);
  const group = (key: 'task' | 'language' | 'direction') => {
    const groups = new Map<string, Pair[]>();
    for (const pair of pairs) {
      const value = pair.query[key];
      if (value) groups.set(value, [...(groups.get(value) ?? []), pair]);
    }
    return Object.fromEntries([...groups].map(([value, list]) => [value, summary(list)!]));
  };
  const byLanguage = group('language');
  const discovery = summary(pairs.filter(p => tasks.includes(p.query.task)));
  const missingKnown = scored.filter(({ query: q }) => q.task === 'known' &&
    (q.draft[0] !== q.expected || q.active[0] !== q.expected)).map(p => p.query.id);
  const regressions = pairs.flatMap(({ query, active, draft }) => {
    const losses = metrics.filter(k => k === 'zero' ? draft[k] > active[k] : draft[k] < active[k]);
    if (!losses.length) return [];
    return [{ id: query.id, losses, delta: round(draft.ndcg10 - active.ndcg10) }];
  });
  const sufficient = discovery?.relativeGain != null && discovery.relativeGain >= .05 &&
    !!discovery.delta95 && discovery.delta95[0] > 0 &&
    ['ar','en'].every(lang => byLanguage[lang]?.delta.ndcg10 >= -.02);
  return { split, queries: entries.length, overall: summary(pairs), byLanguage,
    byTask: group('task'), byDirection: group('direction'), discovery, missingKnown, regressions,
    fallback: summary(scored.filter(p => p.query.fallback)),
    meetsRelevanceScreen: sufficient && !missingKnown.length && pairs.length === scored.length };
}

const count = z.int().nonnegative();
const base = identity.extend({
  engine: z.string(), node: z.string(), model: z.string().regex(/^[a-f0-9]{64}$/),
  mappingHash: z.string().regex(/^[a-f0-9]{64}$/), generation: z.string().regex(/^g[1-9]\d*$/),
  hardware: z.strictObject({ cpu: z.string(), logical: count, memoryGiB: count }),
  coverage: z.strictObject({ total: count, en: count, ar: count, vectorAr: count, vectorEn: count }),
});
const part = z.strictObject({ rank: z.int().positive().nullable(), weight: z.number(), value: z.number() });
export const capture = base.extend({
  codes: z.strictObject({ total: count, first: count }),
  rows: z.array(row.extend({
    branch: z.enum(['identifier','hybrid','lexical']),
    contribution: z.strictObject({ lexical: part, semantic: part }).optional(),
  })).length(240),
});
export const startup = base.extend({
  probes: z.array(z.strictObject({
    id: row.shape.id, profile: z.enum(['lexical', 'hybrid']), startupMs: count, ms: count,
  })).length(2).refine(probes => probes[0].profile === 'lexical' && probes[1].profile === 'hybrid'),
});
const sample = z.strictObject({
  id: row.shape.id, profile: z.enum(['lexical','hybrid']),
  outcome: z.enum(['ok','fallback','error','limited']), ms: count,
});
export const workload = base.extend({
  elapsedMs: count, clients: count, intervalMs: count,
  samples: z.array(sample), cold: z.array(sample), changes: z.array(count.nullable()),
  scan: z.strictObject({ scanned: count, drift: count, pending: count, queued: count,
    edges: count, quarantined: count, persistent: z.boolean() }),
});

export function performanceReport(value: unknown) {
  const { samples, cold, changes, scan, coverage, clients, intervalMs, elapsedMs } = workload.parse(value);
  const latencies = (rows: typeof samples) => {
    const values = rows.map(row => row.ms);
    return { count: rows.length, p50: percentile(values, .5), p95: percentile(values, .95),
      p99: percentile(values, .99), max: percentile(values, 1) };
  };
  const mode = (profile: 'lexical' | 'hybrid', budget: number) => {
    const rows = samples.filter(r => r.profile === profile);
    const timings = latencies(rows.filter(r => r.outcome === 'ok'));
    return { ...timings, attempts: rows.length, requestP95: latencies(rows).p95,
      errors: rows.filter(r => r.outcome === 'error').length,
      limited: rows.filter(r => r.outcome === 'limited').length,
      fallback: latencies(rows.filter(r => r.outcome === 'fallback')), budget,
      withinBudget: timings.p95 !== null && timings.p95 <= budget,
      allServed: timings.count === 375 && rows.length === timings.count };
  };
  const observed = changes.filter(v => v !== null);
  const timely = observed.filter(v => v <= 60000).length;
  const indexing = { updates: changes.length, timely, unconfirmed: changes.length - observed.length,
    p95: percentile(observed, .95), max: percentile(observed, 1),
    withinBudget: changes.length === 25 && timely / changes.length >= .95 };
  const lexical = mode('lexical', 300), hybrid = mode('hybrid', 900);
  const complete = coverage.total === 1000 && coverage.en === coverage.vectorEn && coverage.ar === coverage.vectorAr &&
    coverage.en > 0 && coverage.ar > 0 && scan.scanned === 1000 &&
    scan.pending + scan.drift + scan.queued + scan.quarantined === 0;
  const paired = samples.length === 750 && samples.every((s, i) => i % 2
    ? s.profile === 'hybrid' && s.id === samples[i - 1].id : s.profile === 'lexical');
  return { clients, intervalMs, elapsedMs, firstRequests: cold, lexical, hybrid, indexing, scan, complete, paired,
    meetsLocalScreen: complete && clients === 10 && intervalMs === 12000 && elapsedMs >= 900000 &&
      paired && lexical.allServed && hybrid.allServed &&
      lexical.withinBudget && hybrid.withinBudget && indexing.withinBudget };
}
