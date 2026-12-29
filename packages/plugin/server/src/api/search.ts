import type { Core } from '@strapi/strapi';
import type { Client, Types } from '@opensearch-project/opensearch';
import { z } from 'zod';
import { workUid, type workProjection } from '../projection/almadar';
import { source, type PublicDocument } from '../projection/document';
import { plan, request } from '../search-core/lexical';
import { facetReader } from '../projection/facet-values';
import { hasGroups } from '../projection/term-groups';
import { validateLayout } from '../projection/facet-sources';
import { Conflict, validateBoosts } from '../sync/revisions';
import { InferenceUnavailable, semanticCandidates } from '../semantic-search';
import { defaults, fuse, type Ranking, type Signal } from '../search-core/ranking';
import type { Vocabulary } from '../search-core/vocabulary';
import { allowed, type Field } from '../search-core/facets';
import { hash } from '../sync/state';
import type { publicationSync } from '../sync/publication';
import { prepareSnapshot } from './snapshot';
import type { Match } from './results';
import type { Input } from './contract';
import { Restart, type Session } from './paging';

type Release = Awaited<ReturnType<ReturnType<typeof publicationSync>['release']>>;
export function profilesFor(target: Release): Input['profile'][] {
  return ['lexical', ...(target.modelFingerprint ? target.config.rankedProfiles ?? [] : [])];
}

// Rehydrate every candidate, including off-page Works counted in facets.
// The paging digest rejects any missing or changed projection before rendering.
async function refresh(rows: NonNullable<Session['rows']>, projection: ReturnType<typeof workProjection>) {
  const matches: Match[] = [];
  for (let start = 0; start < rows.length; start += 100) {
    const batch = rows.slice(start, start + 100);
    const current = await projection.readMany(batch.map(row => row.documentId));
    for (const { documentId, score } of batch) {
      const record = current.get(documentId);
      if (record) matches.push({ source: record._source, score });
    }
  }
  return matches;
}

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

  async function loadSnapshot(prefix: string, rows: unknown, options?: { localReleases: true }) {
    const endpoint = plugin().config('endpoint');
    if (sync().hasReleases() || snapshot || typeof endpoint !== 'string' || !/^http:\/\/127\.0\.0\.1:\d+$/.test(endpoint))
      throw new Error('Local snapshot unavailable');
    const prepared = await prepareSnapshot(plugin().service('connection').indexingClient(), prefix, rows,
      plugin().config('rankingSources'));
    if (options?.localReleases) {
      if (!hasGroups(strapi)) throw new Error('Missing local term group schema');
      await sync().openLocalReleases(prepared);
    }
    snapshot = prepared;
    return snapshot.records.size;
  }

  async function search(input: Input, admin: boolean, options?: { release: string; fields: Field[] } | {
    ranking: Ranking; release: string; lab?: { mode: 'lexical' | 'hybrid' | 'semantic'; index?: string; vocabulary?: Vocabulary; explain: boolean };
  }, saved?: Session) {
    if (options && !admin) throw new Conflict();
    const preview = options && 'ranking' in options ? options : undefined;
    const local = admin ? snapshot : undefined;
    if (!local && !sync().enabled()) return null;
    const target = local && !sync().hasReleases() ? local : await sync().release();
    const release = 'epoch' in target ? 'r' + target.epoch : target.release;
    if (saved && saved.release !== release) throw new Restart();
    const profiles: Input['profile'][] = 'config' in target ? profilesFor(target) : ['lexical'];
    if (!profiles.includes(input.profile)) throw new InvalidFilters();
    if (options && options.release !== release) throw new Conflict();
    const config = 'config' in target ? target.config : undefined;
    // A draft can repair a broken active binding without reading it.
    const layout = options && 'fields' in options ? options.fields : config?.schemaVersion === 2 ? config.facets : undefined;
    if (layout && !allowed(layout, input.filters, input.facets)) throw new InvalidFilters();
    if (!layout && [...Object.keys(input.filters), ...input.facets].some(k => k.startsWith('custom_')))
      throw new InvalidFilters();
    const bindings = layout ? validateLayout(strapi, layout, local?.boostFields) : [];
    const reader = facetReader(strapi, bindings.filter(({ field }) => input.filters[field.key] ||
      input.facets.includes(field.key) || (admin && !preview && !input.facets.length)), input.filters, local);
    const filters = request.shape.filters.unwrap().strip().parse(input.filters);
    const ranking = preview?.ranking ?? config?.ranking ?? defaults;
    validateBoosts(strapi, ranking, local?.boostFields);
    const { fusion, candidateLimit } = ranking;
    const projection = plugin().service<ReturnType<typeof workProjection>>('workProjection');
    const present = async (matches: Match[], branch: Session['branch'], warning?: Session['warning']) => ({
      matches: await reader.attach(matches), branch, warning, release, local: !!local, layout, profiles, candidateLimit,
      snippetLength: config?.snippetLength ?? 200,
    });
    if (saved?.rows) return present(await refresh(saved.rows, projection), saved.branch);

    const client = plugin().service('connection').readClient();
    if (!client) throw new Error('No read connection');
    const lab = preview?.lab;
    const signals: Signal[] | undefined = preview && (!lab || lab.explain) ? [] : undefined;
    const mode = lab?.mode ?? input.profile;
    // Public lexical and browse searches already verify every matching Work.
    // Only bounded retrieval needs an eligible ID set before engine ranking.
    const eligible = input.query && (preview || mode !== 'lexical') ? await reader.eligibleIds() : undefined;
    const { identifier, fallback } = plan({ query: input.query, filters },
      lab ? lab.vocabulary : config?.vocabulary, ranking, signals, eligible);
    const selected = lab?.index ? { index: lab.index, alias: lab.index } : target;
    // Even a staged review must check the frozen projection, never editable
    // Content Manager rows in the viewer database.
    const verified = local ? { ...selected, records: local.records } : selected;
    const run = (query: Types.Common_QueryDsl.QueryContainer, limit = preview?.ranking.candidateLimit) =>
      collect(client, verified, query, projection, signals, limit, !!lab);
    if (identifier) {
      const exact = await present(await run(identifier), 'identifier');
      if (exact.matches.length) return exact;
    }
    if (saved?.branch === 'identifier') throw new Restart();
    if (!input.query || mode === 'lexical' || saved?.warning)
      return present(await run(fallback), 'lexical', saved?.warning);

    // A staged analyzer generation is not an alias for the active vectors.
    if (lab?.index) throw new Conflict();
    let semantic: Match[] = [];
    if (mode === 'semantic' || fusion.semantic > 0) {
      try {
        if (!('config' in target)) throw new InferenceUnavailable();
        const hits = await semanticCandidates(strapi, target, { query: input.query, filters }, candidateLimit, eligible);
        semantic = hits.map(({ source, score }) => ({ source, score }));
      } catch (error) {
        if (mode !== 'hybrid' || !(error instanceof InferenceUnavailable)) throw error;
        return present(await run(fallback), 'lexical', 'semantic_unavailable');
      }
    }
    if (mode === 'semantic') return present(semantic, 'semantic');

    const lexical = fusion.lexical > 0 ? await run(fallback, candidateLimit) : [];
    const records = new Map(lexical.map(item => [item.source.documentId, item]));
    // A Work withdrawn during the keyword search may still be in the earlier
    // semantic results. Reuse the newer keyword projections where possible.
    const semanticOnly = semantic.filter(item => !records.has(item.source.documentId));
    const current = fusion.lexical > 0
      ? await refresh(semanticOnly.map(({ source, score }) => ({ documentId: source.documentId, score })), projection)
      : semanticOnly;
    for (const item of current) records.set(item.source.documentId, item);
    semantic = semantic.filter(({ source }) => hash(records.get(source.documentId)?.source) === hash(source));
    const ids = (items: Match[]) => items.map(item => item.source.documentId);
    const merged = fuse(ids(lexical), ids(semantic), fusion)
      .map(({ documentId, score, contributions }) => ({ ...records.get(documentId)!, score, contributions }));
    return present(merged, 'hybrid');
  }
  return { search, loadSnapshot, snapshotRelease: () => snapshot?.release, snapshotBoosts: () => snapshot?.boostFields,
    snapshotTarget: () => snapshot && { release: snapshot.release, index: snapshot.index, mappingHash: snapshot.mappingHash } };
}
