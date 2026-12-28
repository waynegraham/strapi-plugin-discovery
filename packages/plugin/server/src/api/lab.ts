import { randomUUID } from 'node:crypto';
import type { Core } from '@strapi/strapi';
import { z } from 'zod';
import { development, evaluate, grade, grades, querySet, versions, type Example, type Ranked, type Versions } from '../search-core/evaluation';
import { defaults, ranking, type Ranking } from '../search-core/ranking';
import { lexicalProfile } from '../search-core/lexical';
import type { Vocabulary } from '../search-core/vocabulary';
import { Conflict } from '../sync/revisions';
import { hash, type Sql } from '../sync/state';
import type { publicationSync } from '../sync/publication';
import { input } from './contract';
import { verifiedIndex } from './languages';
import type { catalogSearch } from './search';

const digest = z.string().regex(/^[a-f0-9]{64}$/);
const selection = z.strictObject({
  revision: z.uuid().optional(), ranking: ranking.optional(), locale: z.enum(['ar', 'en']),
  mode: z.enum(['lexical', 'hybrid', 'semantic']).default('lexical'), filters: input.shape.filters,
  trial: z.literal('description').optional(),
}).refine(s => [s.revision, s.ranking, s.trial].filter(Boolean).length <= 1);
export const comparison = z.strictObject({
  ...versions.shape, selection, example: development,
  save: z.strictObject({ comparisonId: digest, grades: grades.refine(rows => rows.length > 0) }).optional(),
});
export const batch = z.strictObject({ selection, set: querySet, release: z.string().min(1).max(64) });
type Selection = z.infer<typeof selection>;
type Side = { mode: Selection['mode']; id: string; ranking: Ranking; vocabulary?: Vocabulary; index?: string };

const judgments = 'discovery_lab.judgments';
const runs = 'discovery_lab.runs';
// The private viewer has its own Strapi database, without publication synchronization.
// Install these tables on first Lab use in either host, never on the source restore.
async function install(db: Sql) {
  await db.transaction(async trx => {
    await trx.raw("select pg_advisory_xact_lock(hashtext('discovery_lab.v1'))");
    await trx.raw(`
      create schema if not exists discovery_lab;
      create table if not exists discovery_lab.judgments (
        id uuid primary key default gen_random_uuid(), scope text not null, corpus_version text not null,
        query_set_version text not null, query_id text not null, query_hash text not null,
        reviewer text not null, document_id text not null, grade smallint not null check (grade between 0 and 3),
        updated_at timestamptz not null default now(),
        unique (scope, corpus_version, query_set_version, query_id, query_hash, reviewer, document_id)
      );
      create table if not exists discovery_lab.runs (
        id uuid primary key, scope text not null, reviewer text not null,
        report jsonb not null, created_at timestamptz not null default now()
      );
    `);
  });
}
const identity = ['scope', 'corpus_version', 'query_set_version', 'query_id', 'query_hash', 'reviewer', 'document_id'];

export function laboratory({ strapi }: { strapi: Core.Strapi }) {
  let ready: Promise<void> | undefined;
  let running = false;
  async function prepare(choice: Selection, reviewer: string, versions: Versions) {
    const plugin = strapi.plugin('discovery');
    const sync = plugin.service<ReturnType<typeof publicationSync>>('publicationSync');
    const catalog = plugin.service<ReturnType<typeof catalogSearch>>('catalogSearch');
    const current = sync.hasReleases() ? await sync.release() : undefined;
    const snapshot = catalog.snapshotTarget();
    const release = current ? 'r' + current.epoch : snapshot?.release ?? '';
    if (!release) throw new Conflict();
    // Keep existing D01b judgments tied to the frozen corpus across releases.
    const scope = hash(snapshot?.release ?? sync.target())!;
    const revision = choice.revision;
    const activeConfig = current?.config;
    const saved = revision && current ? await sync.revisions.read(revision) : undefined;
    let index: string | undefined;
    if (revision) {
      if (!current || !saved) throw new Conflict();
      const selected = await sync.languageTarget(revision);
      if (!selected.target || selected.release !== release) throw new Conflict();
      if (selected.rebuild) {
        await verifiedIndex(strapi, selected.target);
        index = selected.target.index;
      }
    }
    const side = (settings: Ranking, mode: Selection['mode'], config = activeConfig, index?: string): Side => ({
      mode, id: hash([lexicalProfile, config?.mappingHash ?? snapshot?.mappingHash, config?.vocabulary, settings,
        ...(mode === 'lexical' ? [] : [mode, 'rrf60-v1', current?.modelFingerprint])])!,
      ranking: settings, vocabulary: config?.vocabulary, index,
    });
    const active = side(activeConfig?.ranking ?? defaults, 'lexical');
    const trial = { ...defaults, boosts: { ...defaults.boosts, title: 1, description: 18 } };
    const draft = side(choice.trial ? trial : choice.ranking ?? saved?.config.ranking ?? defaults, choice.mode, saved?.config, index);
    const meta = { release, revision, mode: choice.mode, activeRevision: current?.revisionId, activeId: active.id, draftId: draft.id };
    const db = strapi.db.connection;
    await (ready ??= install(db).catch(error => { ready = undefined; throw error; }));

    async function retrieve(example: Example, side: Side, explain: boolean) {
      const start = performance.now();
      const request = input.parse({ query: example.query, locale: choice.locale, filters: choice.filters });
      const data = await catalog.search(request, true, {
        release, ranking: side.mode === 'lexical'
          ? { ...side.ranking, candidateLimit: Math.min(side.ranking.candidateLimit, 20) } : side.ranking,
        lab: { mode: side.mode, index: side.index, vocabulary: side.vocabulary, explain },
      });
      if (!data) throw new Conflict();
      const items = data.matches.slice(0, 20).map(({ source, score, signals, contributions }, i) => {
        const { documentId, identifier, title } = source;
        const locale = title[choice.locale] ? choice.locale : title.en ? 'en' : 'ar';
        return { documentId, identifier, title: title[locale]!, locale, score, contributions, rank: i + 1, signals: signals ?? [] };
      });
      return { elapsedMs: Math.round(performance.now() - start), branch: data.branch, warning: data.warning, items,
        fingerprint: hash([data.branch, data.warning, data.matches.slice(0, 20).map(m => [m.source, m.contributions])]) };
    }
    async function collect(example: Example, explain: boolean, save?: z.infer<typeof comparison>['save']) {
      const [a, b] = await Promise.all([retrieve(example, active, explain), retrieve(example, draft, explain)]);
      const ids = (side: typeof a) => side.items.map(item => item.documentId);
      const pool = new Set([...ids(a), ...ids(b)]);
      const key = { scope, reviewer, corpus_version: versions.corpusVersion, query_set_version: versions.querySetVersion,
        query_id: example.id, query_hash: hash([example.family, example.language, example.task, example.direction, example.query, ...(Object.keys(choice.filters).length ? [choice.filters] : [])])! };
      const comparisonId = hash([key, meta, choice.locale, a.fingerprint, b.fingerprint])!;
      if (save) {
        if (save.comparisonId !== comparisonId || save.grades.some(row => !pool.has(row.documentId))) throw new Conflict();
        await db(judgments).insert(save.grades.map(row => ({
          ...key, document_id: row.documentId, grade: row.grade,
        }))).onConflict(identity).merge({ grade: db.raw('excluded.grade'), updated_at: db.fn.now() });
      }
      const saved = grade.array().parse(await db(judgments).where(key).select('document_id as documentId', 'grade'));
      const labels = new Map([...example.judgments, ...saved].map(j => [j.documentId, j.grade]));
      const merged = Array.from(labels, ([documentId, grade]) => ({ documentId, grade }))
        .sort((a, b) => a.documentId < b.documentId ? -1 : 1);
      const ranked = { ...example, judgments: merged, active: ids(a), draft: ids(b) };
      const present = (side: typeof a) => ({ elapsedMs: side.elapsedMs, branch: side.branch, warning: side.warning, items: side.items });
      return { ranked, result: { ...meta, comparisonId, grades: merged.filter(row => pool.has(row.documentId)),
        active: present(a), draft: present(b) } };
    }
    async function corpus() {
      if (snapshot) return hash(snapshot.release);
      const data = await catalog.search(input.parse({ query: '' }), true);
      if (!data || data.release !== release) throw new Conflict();
      return hash(data.matches.map(m => m.source));
    }
    return { meta, collect, corpus, scope };
  }

  async function compare(value: z.infer<typeof comparison>, actor: string) {
    const lab = await prepare(value.selection, actor, value);
    return (await lab.collect(value.example, true, value.save)).result;
  }
  async function run({ selection, set, release: expected }: z.infer<typeof batch>, reviewer: string) {
    if (running) throw new Conflict();
    running = true;
    try {
      const { corpusVersion, querySetVersion } = set;
      const lab = await prepare(selection, reviewer, set);
      const { release, activeId, draftId, revision, activeRevision } = lab.meta;
      if (release !== expected) throw new Conflict();
      const corpusId = await lab.corpus();
      const queries: Ranked[] = [];
      const degraded: Ranked[] = [];
      const branches = { lexical: 0, identifier: 0, semantic: 0, hybrid: 0 };
      for (const q of set.queries) {
        const { ranked, result } = await lab.collect(q, false);
        queries.push(ranked);
        branches[result.draft.branch]++;
        if (result.draft.warning) degraded.push(ranked);
      }
      if (corpusId !== await lab.corpus()) throw new Conflict();
      const score = (rows: Ranked[]) => evaluate({ release, activeId, draftId, corpusVersion, querySetVersion, queries: rows });
      const healthy = queries.filter(q => !degraded.includes(q));
      const report = {
        ...score(queries), mode: selection.mode, branches,
        fallback: degraded.length ? score(degraded) : undefined,
        withoutFallback: degraded.length && healthy.length ? score(healthy) : undefined,
        runId: randomUUID(), createdAt: new Date().toISOString(), profile: lexicalProfile.id,
        corpusId, activeRevision, revision, querySetId: hash(Object.keys(selection.filters).length ? [set, selection.filters] : set), judgmentsId: hash(queries.map(q => q.judgments)),
      };
      await strapi.db.connection(runs).insert({
        id: report.runId, reviewer, scope: lab.scope, report: JSON.stringify(report),
      });
      return report;
    } finally { running = false; }
  }
  return { compare, run };
}
export type Comparison = Awaited<ReturnType<ReturnType<typeof laboratory>['compare']>>;
export type Baseline = Awaited<ReturnType<ReturnType<typeof laboratory>['run']>>;
