import type { Core } from '@strapi/strapi';
import type { Client, Types } from '@opensearch-project/opensearch';
import { z } from 'zod';
import { workUid } from './projection/almadar';
import { documentId } from './projection/document';
import { lexicalProfile, plan, queryGroups, request } from './search-core/lexical';
import { defaults } from './search-core/ranking';
import { expand, vocabulary } from './search-core/vocabulary';
import type { publicationSync } from './sync/publication';

const page = z.object({
  timed_out: z.literal(false), _shards: z.object({ failed: z.literal(0) }),
  hits: z.object({
    total: z.object({ relation: z.literal('eq'), value: z.int().nonnegative() }),
    hits: z.array(z.object({
      _index: z.string(), _id: z.string(), _score: z.number().nonnegative(),
      sort: z.tuple([z.number(), documentId]),
    })).max(500),
  }),
});

// Internal candidate IDs only. The public API must recheck publication before
// returning any content or counts. A failed exact lookup cannot trigger fallback.
export function workSearch({ strapi }: { strapi: Core.Strapi }) {
  async function search(input: unknown) {
    const parsed = request.parse(input);
    const plugin = strapi.plugin('discovery');
    const sync = plugin.service<ReturnType<typeof publicationSync>>('publicationSync');
    const release = await sync.release();
    const ranking = release.config?.ranking ?? defaults;
    const windowSize = ranking.candidateLimit;
    const { profile, script, identifier, fallback } = plan(parsed, release.config?.vocabulary, ranking);
    const client: Client | null = plugin.service('connection').readClient();
    if (!client) throw new Error('Search unavailable');

    const run = async (query: Types.Common_QueryDsl.QueryContainer, branch: 'identifier' | 'lexical' | 'browse') => {
      const response = await client.search({
        index: release.alias, allow_partial_search_results: false,
        body: {
          query, _source: false, size: windowSize, track_total_hits: true,
          sort: [{ _score: 'desc' }, { documentId: 'asc' }],
        },
      }).catch(() => { throw new Error('Search unavailable'); });
      const parsed = page.safeParse(response.body);
      if (!parsed.success) throw new Error('Invalid search response');
      const { hits } = parsed.data;
      const total = hits.total.value;
      if (hits.hits.length !== Math.min(total, windowSize)) throw new Error('Incomplete search results');
      const seen = new Set<string>();
      const items = hits.hits.map(hit => {
        const id = hit.sort[1];
        if (hit._index !== release.index || hit._id !== workUid + ':' + id || seen.has(id))
          throw new Error('Unexpected Work hit');
        seen.add(id);
        return { documentId: id, score: hit._score };
      });
      return { epoch: release.epoch, profile, script, branch, total, items };
    };

    if (identifier) {
      const exact = await run(identifier, 'identifier');
      if (exact.total) return exact;
    }
    return run(fallback, identifier ? 'lexical' : 'browse');
  }
  return { plan, profile: lexicalProfile, search,
    expand: (input: unknown, config: unknown) => expand(queryGroups(request.parse(input).query), vocabulary.parse(config)),
  };
}
