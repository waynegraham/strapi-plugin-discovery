import type { Client } from '@opensearch-project/opensearch';
import type { Core } from '@strapi/strapi';
import { z } from 'zod';
import type { embedding } from './embedding';
import { workUid, type workProjection } from './projection/almadar';
import { source } from './projection/document';
import { fingerprint, vector } from './search-core/embeddings';
import { allowed } from './search-core/facets';
import { request } from './search-core/lexical';
import { defaults } from './search-core/ranking';
import { nearest, rankWorks } from './search-core/retrieval';
import type { publicationSync } from './sync/publication';
import { hash } from './sync/state';
import { vectorMapping } from './sync/vector-index';

const page = z.object({
  timed_out: z.literal(false), _shards: z.object({ failed: z.literal(0) }),
  hits: z.object({ hits: z.array(z.object({
    _index: z.string(), _id: z.string(), _source: source, _score: z.number().nonnegative(),
  })).max(500) }),
});

// Internal branch only. Callers cannot select an index, supply vectors or
// override the generation's limits. Fusion and public response policy are D20.
export function semanticSearch({ strapi }: { strapi: Core.Strapi }) {
  async function search(input: unknown) {
    const { query, filters } = request.parse(input);
    if (!query) throw new Error('Expected semantic query');
    const plugin = strapi.plugin('discovery');
    const target = await plugin.service<ReturnType<typeof publicationSync>>('publicationSync').release();
    if (target.config.schemaVersion === 2 && !allowed(target.config.facets, filters, []))
      throw new Error('Invalid semantic filters');
    const provider = plugin.service<ReturnType<typeof embedding>>('embedding');
    if (!provider.enabled() || target.modelFingerprint !== fingerprint || provider.fingerprint !== fingerprint)
      throw new Error('Semantic search unavailable');
    const k = target.config.ranking?.candidateLimit ?? defaults.candidateLimit;
    try {
      const client: Client = plugin.service('connection').readClient();
      const { body } = await client.indices.getMapping({ index: target.alias });
      const meta = body[target.index]?.mappings?._meta;
      if (Object.keys(body).length !== 1 || meta?.mappingHash !== target.mappingHash ||
        meta.modelFingerprint !== fingerprint || meta.vectorMappingHash !== vectorMapping.metadata.vectorMappingHash)
        throw new Error();
      const encoded = await provider.query(query);
      if (encoded.fingerprint !== fingerprint) throw new Error();
      const values = vector.parse(encoded.vector);
      const branches = await Promise.all((['ar', 'en'] as const).map(async locale => {
        const response = await client.search({ index: target.alias, allow_partial_search_results: false,
          body: nearest(values, filters, k, locale) });
        const hits = page.parse(response.body).hits.hits;
        if (hits.length > k) throw new Error();
        const seen = new Set<string>();
        return hits.map(hit => {
          const documentId = hit._source.documentId;
          if (hit._index !== target.index || hit._id !== workUid + ':' + documentId ||
            !hit._source.availableLocales.includes(locale) || seen.has(documentId)) throw new Error();
          seen.add(documentId);
          return { documentId, locale, score: hit._score, digest: hash(hit._source) };
        });
      }));
      // A withdrawal can land between searches or before lexical delivery.
      // Compare each hit with the current allowlisted projection before merging.
      const candidates = branches.flat();
      const ids = [...new Set(candidates.map(hit => hit.documentId))];
      const projection = plugin.service<ReturnType<typeof workProjection>>('workProjection');
      const current = new Map<string, string | null>();
      for (let i = 0; i < ids.length; i += 100) {
        const records = await projection.readMany(ids.slice(i, i + 100));
        for (const [id, record] of records) current.set(id, hash(record._source));
      }
      const visible = candidates.filter(hit => current.get(hit.documentId) === hit.digest)
        .map(({ documentId, locale, score }) => ({ documentId, locale, score }));
      return { epoch: target.epoch, branch: 'semantic' as const, items: rankWorks(visible, k) };
    } catch {
      throw new Error('Semantic search unavailable');
    }
  }
  return { search };
}
