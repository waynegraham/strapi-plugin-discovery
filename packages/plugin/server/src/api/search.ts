import type { Core } from '@strapi/strapi';
import type { Client, Types } from '@opensearch-project/opensearch';
import { z } from 'zod';
import { workUid, type workProjection } from '../projection/almadar';
import { source, type PublicDocument } from '../projection/document';
import { plan } from '../search-core/lexical';
import { Conflict } from '../sync/revisions';
import type { Ranking, Signal } from '../search-core/ranking';
import type { Vocabulary } from '../search-core/vocabulary';
import { allowed } from '../search-core/facets';
import { hash } from '../sync/state';
import type { publicationSync } from '../sync/publication';
import { prepareSnapshot } from './snapshot';
import type { Match } from './results';
import type { Input } from './contract';

const response = z.object({
  _scroll_id: z.string().min(1), timed_out: z.literal(false), _shards: z.object({ failed: z.literal(0) }),
  hits: z.object({
    total: z.object({ relation: z.literal('eq'), value: z.int().nonnegative() }),
    hits: z.array(z.object({ _id: z.string(), _index: z.string(), _score: z.number().nonnegative(), _source: source,
      matched_queries: z.array(z.string()).optional() })),
  }),
});
type Target = { index: string; alias: string; records?: Map<string, PublicDocument> };
export class InvalidFilters extends Error {}

// D09's candidate window is deliberately bounded. For exact lexical totals we
// instead traverse one ordered engine snapshot and validate every matched ID.
async function collect(client: Client, target: Target, query: Types.Common_QueryDsl.QueryContainer,
  projection: ReturnType<typeof workProjection>, signals?: Signal[], limit = Infinity, detailed = false) {
  const seen = new Set<string>();
  const matches: Match[] = [];
  let cursor;
  try {
    let page = response.parse((await client.search({
      index: target.alias, scroll: '1m', allow_partial_search_results: false,
      body: { size: Math.min(100, limit), track_total_hits: true, query, sort: [{ _score: 'desc' }, { documentId: 'asc' }] },
    })).body);
    const total = page.hits.total.value;
    for (;;) {
      cursor = page._scroll_id;
      const hits = page.hits.hits;
      if (!hits.length && total) throw new Error('Incomplete matches');
      const ids = hits.map(hit => {
        const id = hit._source.documentId;
        if (hit._index !== target.index || hit._id !== workUid + ':' + id || seen.has(id))
          throw new Error('Unexpected Work hit');
        seen.add(id);
        return id;
      });
      if (ids.length) {
        const current = target.records ?? await projection.readMany(ids);
        for (const hit of hits) {
          const record = current.get(hit._source.documentId);
          // A stale title, translation or label may have produced this hit.
          // Suppress it from every output until the worker catches up.
          if (!record || hash(record._source) !== hash(hit._source)) continue;
          const reasons = new Map<string, Signal>();
          if (signals) {
            for (const id of hit.matched_queries ?? []) {
              const signal = signals[Number(id)];
              if (!signal) throw new Error('Unexpected ranking signal');
              const { field, language, boost } = signal;
              const key = JSON.stringify([field, language, detailed && signal.term, detailed && signal.ruleId]);
              if ((reasons.get(key)?.boost ?? 0) < boost)
                reasons.set(key, detailed ? signal : { field, language, boost });
            }
          }
          matches.push({ source: record._source, score: hit._score, ...(signals && { signals: [...reasons.values()] }) });
          if (matches.length === limit) return matches;
        }
      }
      if (seen.size === total) return matches;
      if (seen.size > total) throw new Error('Invalid match count');
      page = response.parse((await client.scroll({ scroll_id: cursor, scroll: '1m' })).body);
    }
  } finally {
    if (cursor) await client.clearScroll({ body: { scroll_id: [cursor] } });
  }
}

export function catalogSearch({ strapi }: { strapi: Core.Strapi }) {
  const plugin = () => strapi.plugin('discovery');
  const sync = () => plugin().service<ReturnType<typeof publicationSync>>('publicationSync');
  let snapshot: Awaited<ReturnType<typeof prepareSnapshot>> | undefined;

  async function loadSnapshot(prefix: string, rows: unknown) {
    const endpoint = plugin().config('endpoint');
    if (sync().enabled() || snapshot || typeof endpoint !== 'string' || !/^http:\/\/127\.0\.0\.1:\d+$/.test(endpoint))
      throw new Error('Local snapshot unavailable');
    snapshot = await prepareSnapshot(plugin().service('connection').indexingClient(), prefix, rows);
    return snapshot.records.size;
  }

  async function search(input: Input, admin: boolean, preview?: {
    ranking: Ranking; release: string; lab?: { index?: string; vocabulary?: Vocabulary; explain: boolean };
  }) {
    if (preview && !admin) throw new Conflict();
    const local = admin ? snapshot : undefined;
    if (!local && !sync().enabled()) return null;
    const target = local ?? await sync().release();
    const layout = 'config' in target && target.config.schemaVersion === 2 ? target.config.facets : undefined;
    if (layout && !allowed(layout, input.filters, input.facets)) throw new InvalidFilters();
    const release = 'epoch' in target ? 'r' + target.epoch : target.release;
    if (preview && preview.release !== release) throw new Conflict();
    const client = plugin().service('connection').readClient();
    if (!client) throw new Error('No read connection');
    const config = 'config' in target ? target.config : undefined;
    const lab = preview?.lab;
    const signals: Signal[] | undefined = preview && (!lab || lab.explain) ? [] : undefined;
    const { identifier, fallback } = plan({ query: input.query, filters: input.filters },
      lab ? lab.vocabulary : config?.vocabulary, preview?.ranking ?? config?.ranking, signals);
    const projection = plugin().service<ReturnType<typeof workProjection>>('workProjection');
    const selected = lab?.index ? { index: lab.index, alias: lab.index } : target;
    const run = (query: Types.Common_QueryDsl.QueryContainer) =>
      collect(client, selected, query, projection, signals, preview?.ranking.candidateLimit, !!lab);
    const exact = identifier ? await run(identifier) : [];
    return { matches: exact.length ? exact : await run(fallback), release, local: !!local,
      snippetLength: 'config' in target ? target.config.snippetLength : 200,
      branch: exact.length ? 'identifier' as const : 'lexical' as const, layout };
  }
  return { search, loadSnapshot, snapshotRelease: () => snapshot?.release,
    snapshotTarget: () => snapshot && { release: snapshot.release, index: snapshot.index, mappingHash: snapshot.mappingHash } };
}
