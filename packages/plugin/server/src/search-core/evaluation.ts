import { z } from 'zod';
import { documentId } from '../projection/document';

const key = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/);
const unique = (values: string[]) => new Set(values).size === values.length;
export const grade = z.strictObject({ documentId, grade: z.int().min(0).max(3) });
const judgments = (max: number) => z.array(grade).max(max).refine(rows => unique(rows.map(row => row.documentId)));
export const grades = judgments(40);
export const versions = z.strictObject({ corpusVersion: key, querySetVersion: key });
const query = z.strictObject({
  id: key, family: key, query: z.string().trim().min(1).max(256), language: z.enum(['ar', 'en', 'mixed']),
  task: key, direction: z.enum(['ar-en', 'en-ar']).optional(), split: z.enum(['dev', 'blind']),
  judgments: judgments(100).default([]),
});
export const development = query.extend({ split: z.literal('dev') });
export type Example = z.infer<typeof development>;
export type Grade = z.infer<typeof grade>;
export type Versions = z.infer<typeof versions>;

function separated({ queries }: { queries: z.infer<typeof query>[] }) {
  const families = new Map<string, string>();
  const texts = new Map<string, string>();
  for (const { family, split, query } of queries) {
    const text = query.normalize('NFKC').replace(/\s+/gu, ' ').toLowerCase();
    if ((families.has(family) && families.get(family) !== split) ||
      (texts.has(text) && texts.get(text) !== split)) return false;
    families.set(family, split);
    texts.set(text, split);
  }
  return unique(queries.map(q => q.id)) && queries.some(q => q.split === 'dev');
}

export const querySet = versions.extend({ queries: z.array(query).min(1).max(240) }).refine(separated)
  .transform(({ queries, ...versions }) => ({
    ...versions, queries: queries.filter((q): q is Example => q.split === 'dev'),
  }));
export type QuerySet = z.infer<typeof querySet>;

const order = z.array(documentId).max(20).refine(unique);
// A reviewer can add to the imported pool across successive drafts.
export const ranked = development.extend({ active: order, draft: order, judgments: judgments(10000).default([]) });
export type Ranked = z.infer<typeof ranked>;
export const offline = versions.extend({
  release: key, activeId: key, draftId: key,
  queries: z.array(ranked).min(1).max(240),
}).refine(separated);

const dcg = (scores: number[]) => scores.slice(0, 10).reduce(
  (sum, score, i) => sum + (2 ** score - 1) / Math.log2(i + 2), 0);
function measure(ids: string[], labels: Map<string, number>) {
  const all = [...labels.values()];
  const ideal = dcg(all.sort((a, b) => b - a));
  const relevant = all.filter(g => g >= 2).length;
  const scores = ids.map(id => labels.get(id) ?? 0);
  const first = scores.findIndex(g => g >= 2);
  return {
    ndcg10: ideal ? dcg(scores) / ideal : 0,
    mrr: first < 0 ? 0 : 1 / (first + 1),
    recall20: relevant ? scores.filter(g => g >= 2).length / relevant : 0,
    zero: Number(ids.length === 0),
  };
}

// Average per-query scores, including empty retrievals. Round only the published aggregates.
function summary(rows: Ranked[]) {
  const scored = rows.map(q => {
    const labels = new Map(q.judgments.map(j => [j.documentId, j.grade]));
    const pool = new Set([...q.active, ...q.draft]);
    const unjudged = [...pool].filter(id => !labels.has(id)).length;
    return { active: measure(q.active, labels), draft: measure(q.draft, labels),
      unjudged, missing: !labels.size };
  });
  const mean = (side: 'active' | 'draft' | 'delta') => {
    const metric = (key: keyof ReturnType<typeof measure>) => Number((scored.reduce((sum, row) =>
      sum + (side === 'delta' ? row.draft[key] - row.active[key] : row[side][key]), 0) / rows.length).toFixed(6));
    return { ndcg10: metric('ndcg10'), mrr: metric('mrr'), recall20: metric('recall20'), zero: metric('zero') };
  };
  return { count: rows.length, unlabeledQueries: scored.filter(q => q.missing).length,
    unjudged: scored.reduce((sum, row) => sum + row.unjudged, 0),
    active: mean('active'), draft: mean('draft'), delta: mean('delta') };
}
export function evaluate(input: unknown) {
  const { queries, ...identity } = offline.parse(input);
  function group(key: 'language' | 'task' | 'direction') {
    return [...new Set(queries.map(q => q[key]).filter((v): v is NonNullable<typeof v> => !!v))].sort()
      .map(value => ({ value, ...summary(queries.filter(q => q[key] === value)) }));
  }
  const combinations = [...new Set(queries.map(q => q.language + ':' + q.task))].sort();
  return {
    schemaVersion: 1, split: 'dev', ...identity, overall: summary(queries),
    byLanguage: group('language'), byTask: group('task'), byDirection: group('direction'),
    byLanguageTask: combinations.map(value => {
      const [language, task] = value.split(':');
      return { language, task, ...summary(queries.filter(q => q.language === language && q.task === task)) };
    }),
  };
}
export type Report = ReturnType<typeof evaluate>;
