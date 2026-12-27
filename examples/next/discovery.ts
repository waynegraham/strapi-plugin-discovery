// Server-side example for an explicitly Works-only Next.js view.
// The caller resolves platform labels to verified document IDs before use.
import type { z } from 'zod';
import { input, output } from '../../packages/plugin/server/src/api/contract';

export async function searchWorks(origin: string, request: z.input<typeof input>) {
  const body = input.parse(request);
  const response = await fetch(new URL('/api/discovery/search', origin), {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body), cache: 'no-store', signal: AbortSignal.timeout(5000),
  });
  if (response.status === 409) throw new Error('Restart search on page one');
  if (!response.ok) throw new Error('Discovery search failed');
  const { items, facets, meta } = output.parse(await response.json());
  return {
    items, facets,
    next: meta.hasMore ? { ...body, page: meta.page + 1, snapshot: meta.snapshot } : null,
    meta: {
      ...meta, query: body.query, locale: body.locale,
      // These are pages within the returned scope. Keep the same profile
      // even if hybrid fell back to keyword results on the first request.
      totalPages: Math.ceil(meta.total / meta.pageSize),
    },
  };
}
