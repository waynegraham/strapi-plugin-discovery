import { z } from 'zod';
import { documentId } from '../projection/document';

const plain = z.string().trim().max(512).regex(/^[^<>\p{Cc}\p{Cf}]*$/u);
const term = plain.max(160).regex(/[\p{L}\p{N}]/u);
export const group = z.strictObject({
  id: documentId, label: plain.min(1).max(160), terms: z.array(term).min(2).max(30),
});
const scopes = ['work', 'title', 'description', 'institution', 'gallery', 'edition', 'material', 'theme', 'workType'] as const;
export const manualRule = z.strictObject({
  id: z.uuid(), from: term, to: plain.min(1).max(255),
  language: z.enum(['ar', 'en', 'mixed']), scope: z.enum(scopes),
  type: z.enum(['equivalent', 'related', 'alias', 'historical']),
  direction: z.enum(['forward', 'both']), weight: z.number().min(0.01).max(1),
  note: plain, approved: z.boolean(),
});
const reviewed = manualRule.extend({ reviewer: z.string().regex(/^admin:\d+$/).max(128).nullable() });
const snapshot = z.strictObject({ rules: z.array(reviewed).max(200), groups: z.array(group).max(10000) });
export type Rule = z.infer<typeof manualRule>;
export type Vocabulary = z.infer<typeof snapshot>;
export type Group = z.infer<typeof group>;
export const empty: Vocabulary = { rules: [], groups: [] };
export const groupWeight = 0.7;

export function scriptOf(text: string) {
  const arabic = /(?=\p{Letter})\p{Script=Arabic}/u.test(text);
  const latin = /(?=\p{Letter})\p{Script=Latin}/u.test(text);
  return arabic ? (latin ? 'mixed' : 'ar') : (latin ? 'en' : 'neutral');
}

// Keep Arabic distinctions and transliteration marks. Matching is deliberately
// narrower than engine folding so على never authorizes a rule for علي.
const key = (s: string) => s.normalize('NFC').trim().replace(/\s+/gu, ' ').toLowerCase();
const authority = (r: Rule) => r.type === 'alias' || r.type === 'historical';

export function conflict({ rules, groups }: Vocabulary) {
  if (new Set(rules.map(r => r.id)).size !== rules.length ||
      new Set(groups.map(g => g.id)).size !== groups.length) return 'duplicate';
  const membership = new Map<string, string>();
  for (const g of groups) {
    const terms = new Set(g.terms.map(key));
    if (terms.size < 2) return 'duplicate';
    for (const word of terms) {
      if (membership.has(word)) return 'duplicate';
      membership.set(word, key(g.terms[0]));
    }
  }
  const aliases = new Set<string>();
  for (const r of rules) {
    if (r.approved !== !!r.reviewer || scriptOf(r.from) !== r.language) return 'language';
    if (r.type !== 'equivalent' && r.direction !== 'forward') return 'scope';
    if ((r.type === 'historical' || r.type === 'related') && !r.note) return 'scope';
    if (authority(r)) {
      if (['work', 'title', 'description'].includes(r.scope) || !documentId.safeParse(r.to).success) return 'scope';
      const id = r.scope + ':' + key(r.from);
      if (aliases.has(id)) return 'duplicate';
      aliases.add(id);
    } else if (!['work', 'title', 'description'].includes(r.scope) || !term.safeParse(r.to).success ||
      (r.type === 'related' && r.scope === 'work')) return 'scope';
  }

  // Collapse deliberate equivalences before checking directed edges. A Work
  // rule overlaps either text field, but disjoint field rules can coexist.
  for (const scope of ['title', 'description']) {
    const applicable = rules.filter(r => r.scope === 'work' || r.scope === scope);
    const pairs = new Map<string, string>();
    const root = (value: string) => {
      let word = membership.get(key(value)) ?? key(value);
      while (pairs.has(word)) word = pairs.get(word)!;
      return word;
    };
    for (const r of applicable.filter(r => r.direction === 'both')) {
      const a = root(r.from), b = root(r.to);
      if (a === b) return 'duplicate';
      pairs.set(b, a);
    }
    const edges = new Map<string, Set<string>>();
    function reaches(a: string, b: string, seen = new Set<string>()): boolean {
      if (a === b) return true;
      if (seen.has(a)) return false;
      seen.add(a);
      return [...(edges.get(a) ?? [])].some(next => reaches(next, b, seen));
    }
    for (const r of applicable.filter(r => r.direction === 'forward')) {
      const a = root(r.from), b = root(r.to);
      const next = edges.get(a) ?? new Set<string>();
      if (a === b || next.has(b)) return 'duplicate';
      if (reaches(b, a)) return 'cycle';
      next.add(b);
      edges.set(a, next);
    }
  }
}
export const vocabulary = snapshot.refine(value => !conflict(value));

export type Addition = Pick<Rule, 'scope' | 'weight' | 'from' | 'to'> & {
  id: string; type: Rule['type'] | 'group'; start: number; length: number;
};

export function expand(words: string[], config: Vocabulary): Addition[] {
  if (!words.length) return [];
  const candidates: Addition[] = [];
  const original = words.map(key);
  const positions = new Map<string, { start: number; length: number }[]>();
  for (let start = 0; start < original.length; start++) {
    for (let end = start + 1; end <= original.length; end++) {
      const phrase = original.slice(start, end).join(' ');
      const offsets = positions.get(phrase) ?? [];
      offsets.push({ start, length: end - start });
      positions.set(phrase, offsets);
    }
  }
  function add(rule: Omit<Addition, 'start' | 'length'>) {
    const source = key(rule.from);
    const starts = positions.get(source);
    if (!starts) return;
    if (rule.type !== 'alias' && rule.type !== 'historical' && positions.has(key(rule.to))) return;
    for (const span of starts) candidates.push({ ...rule, ...span });
  }
  for (const { approved, id, type, scope, weight, from, to, direction } of config.rules) {
    if (!approved) continue;
    add({ id, type, scope, weight, from, to });
    if (direction === 'both') add({ id, type, scope, weight, from: to, to: from });
  }
  for (const g of config.groups) {
    for (const from of g.terms) {
      if (!positions.has(key(from))) continue;
      for (const to of g.terms) add({ id: g.id, type: 'group', scope: 'work', from, to, weight: groupWeight });
    }
  }
  // Longest source wins overlapping spans. Stable snapshots break weight ties.
  const chosen: Addition[] = [];
  const seen = new Set<string>();
  for (const item of candidates.sort((a, b) => b.length - a.length || b.weight - a.weight || a.start - b.start)) {
    const id = item.scope + ':' + (item.type === 'alias' || item.type === 'historical' ? item.to : key(item.to));
    if (seen.has(id) || chosen.some(other => (item.start !== other.start || item.length !== other.length) &&
      item.start < other.start + other.length && other.start < item.start + item.length)) continue;
    chosen.push(item);
    seen.add(id);
    if (chosen.length === 8) break;
  }
  return chosen;
}
