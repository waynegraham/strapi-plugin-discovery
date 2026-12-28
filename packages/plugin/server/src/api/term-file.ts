import { z } from 'zod';
import { termGroupUid, type TermRow } from '../projection/term-groups';
import { group } from '../search-core/vocabulary';

const behavior = z.enum(['equivalent', 'related', 'ambiguous']);
const term = z.strictObject({ text: z.string().trim() });
const classified = term.extend({ behavior });
const base = z.strictObject({ label: z.string().trim(), terms: z.array(term) });
const proposal = base.extend({ terms: z.array(classified) });
const candidate = group.omit({ id: true });
type Proposal = z.infer<typeof proposal>;
const source = z.string().trim().min(1).max(512);
const sha256 = z.string().regex(/^[a-f0-9]{64}$/i);
const provenance = z.strictObject({
  branch: source, commit: z.string().regex(/^[a-f0-9]{40}$/i), seedPath: source, derivedFrom: source,
  sourceSha256AsRecorded: sha256,
});
const pack = z.strictObject({
  source: z.union([source, provenance]), platformCommit: source, contentType: z.literal(termGroupUid),
  proposals: z.array(z.strictObject({ status: z.literal('draft'), data: base })).min(1).max(1000),
});
const branch = z.strictObject({
  source, sha256, groups: z.array(proposal).min(1).max(1000),
});

function parseJson(content: string): Proposal[] {
  const file = z.union([pack, branch]).parse(JSON.parse(content));
  if ('groups' in file) return file.groups;
  return file.proposals.map(({ data }) => ({
    label: data.label, terms: data.terms.map(({ text }) => ({ text, behavior: 'equivalent' })),
  }));
}

// One physical line per term. Commas and doubled quotes are allowed inside
// quoted cells. A malformed record invalidates the file, never part of a group.
function parseCsv(content: string): Proposal[] {
  const [header, ...lines] = content.trimEnd().split(/\r?\n/);
  if (header !== 'label,text,behavior' || !lines.length) throw new Error();
  const groups = new Map<string, Proposal>();
  for (const line of lines) {
    let rest = line + ',';
    const cells = Array.from({ length: 3 }, () => {
      const cell = /^(?:"((?:[^"]|"")*)"|([^",]*)),/.exec(rest);
      if (!cell) throw new Error();
      rest = rest.slice(cell[0].length);
      return (cell[1]?.replaceAll('""', '"') ?? cell[2]).trim();
    });
    if (rest) throw new Error();
    const [label, text, value] = cells;
    const item = groups.get(label) ?? { label, terms: [] };
    item.terms.push({ text, behavior: behavior.parse(value) });
    groups.set(label, item);
    if (groups.size > 1000) throw new Error();
  }
  return [...groups.values()];
}

export const termFile = z.strictObject({
  format: z.enum(['csv', 'json']),
  content: z.string().min(1).max(524288).refine(value => Buffer.byteLength(value) <= 524288),
});
export const confirmedFile = termFile.extend({ digest: z.string().regex(/^[a-f0-9]{64}$/), confirm: z.literal(true) });
export class InvalidTermFile extends Error {}

export function parseFile({ content, format }: z.infer<typeof termFile>) {
  const text = content.replace(/^\uFEFF/, '');
  try {
    return format === 'csv' ? parseCsv(text) : parseJson(text);
  } catch {
    throw new InvalidTermFile();
  }
}

// Match the D14 trigger rules, preserving Arabic spelling and marks.
const key = (s: string) => s.normalize('NFC').trim().replace(/\s+/gu, ' ').toLowerCase();
const words = (item: Proposal) => item.terms.map(t => key(t.text));
const signature = (label: string, terms: string[]) => JSON.stringify([label, [...terms].sort()]);

export function report(proposals: Proposal[], rows: TermRow[], classified: boolean) {
  const labels = new Set<string>(), terms = new Set<string>(), existing = new Set<string>();
  for (const row of rows) {
    const label = key(row.label ?? '');
    const values = row.terms?.map(t => key(t.text ?? '')) ?? [];
    labels.add(label);
    for (const text of values) terms.add(text);
    if (!classified || row.terms?.every(t => t.behavior === 'equivalent'))
      existing.add(signature(label, values));
  }
  // Count before choosing a winner so file order never decides a conflict.
  const files = new Map<string, number>();
  function keys(item: Proposal) {
    return ['label:' + key(item.label), ...words(item).map(word => 'term:' + word)];
  }
  for (const item of proposals)
    for (const id of keys(item)) files.set(id, (files.get(id) ?? 0) + 1);

  function reason(item: Proposal): 'mixed' | 'invalid' | 'duplicate' | 'existing' | 'conflict' | 'ready' | 'capacity' {
    if (item.terms.some(term => term.behavior !== 'equivalent')) return 'mixed';
    if (!candidate.safeParse({ label: item.label, terms: item.terms.map(t => t.text) }).success)
      return 'invalid';
    if (keys(item).some(id => files.get(id)! > 1)) return 'duplicate';
    const label = key(item.label), values = words(item);
    if (existing.has(signature(label, values))) return 'existing';
    if (labels.has(label) || values.some(word => terms.has(word))) return 'conflict';
    return 'ready';
  }
  const groups = proposals.map(item => ({ ...item, reason: reason(item) }));
  const eligible = groups.filter(item => item.reason === 'ready');
  if (new Set(rows.map(item => item.documentId)).size + eligible.length > 10000) {
    for (const item of eligible) item.reason = 'capacity';
    return { groups, ready: 0 };
  }
  return { groups, ready: eligible.length };
}

export type ImportPreview = ReturnType<typeof report> & { digest: string };
