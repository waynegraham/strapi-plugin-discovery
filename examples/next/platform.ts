import { z } from 'zod';

// D22 client for the platform GET route. Only pass the trusted site origin.
// The backend parameter cannot turn on the server's staging feature flag.
const locale = z.enum(['en', 'ar']);
const request = z.strictObject({
  q: z.string().max(500), locale, type: z.array(z.string().min(1)).min(1)
    .refine(values => values.every(value => !['object', 'story', ''].includes(value.trim()))),
  institution: z.array(z.string()).optional(), pageSize: z.int().min(1).max(100).default(20),
  page: z.int().positive().max(10000).default(1), snapshot: z.uuid().optional(),
});
const payload = z.object({
  results: z.array(z.object({
    id: z.string(), type: z.literal('work'), title: z.string(), href: z.string(),
    contentLocale: locale.optional(), description: z.string().optional(),
    iabCode: z.string().optional(), thumbnailUrl: z.string().optional(),
  })),
  facets: z.array(z.object({
    key: z.string(), label: z.string(),
    terms: z.array(z.object({ value: z.string(), label: z.string(), count: z.int().nonnegative() })),
  })),
  meta: z.object({
    page: z.int().positive(), total: z.int().nonnegative(), totalPages: z.int().nonnegative(),
    scope: z.enum(['all', 'candidates']).optional(), snapshot: z.uuid().optional(),
    warning: z.literal('semantic_unavailable').optional(), candidateLimit: z.int().positive().optional(),
    effectiveMode: z.enum(['browse', 'lexical', 'hybrid', 'semantic']).optional(),
    exhausted: z.boolean().optional(),
  }),
});

export async function searchPlatform(origin: string, input: z.input<typeof request>) {
  const params = request.parse(input);
  const url = new URL('/api/v1/search', origin);
  url.searchParams.set('backend', 'discovery');
  for (const [key, values] of Object.entries(params)) {
    if (values === undefined) continue;
    for (const value of [values].flat()) url.searchParams.append(key, String(value));
  }
  const res = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(12000) });
  if (res.status === 409) return { restart: true, first: { ...params, page: 1, snapshot: undefined } } as const;
  if (!res.ok) throw new Error('Platform search failed');
  const { results, facets, meta } = payload.parse(await res.json());
  return {
    restart: false, facets, meta,
    items: results.map(item => ({ ...item, language: item.contentLocale ?? params.locale })),
    scope: meta.scope ?? 'platform',
    next: meta.page < meta.totalPages ? { ...params, page: meta.page + 1, snapshot: meta.snapshot } : null,
  } as const;
}
