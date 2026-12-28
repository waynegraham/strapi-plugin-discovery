import { randomUUID } from 'node:crypto';
import { hash } from '../sync/state';
import type { Input } from './contract';
import type { Match } from './results';

export class Restart extends Error {}

type Ranking = { documentId: string; score: number };
type Result = {
  release: string;
  matches: Match[];
  branch: 'identifier' | 'lexical' | 'semantic' | 'hybrid';
  warning?: 'semantic_unavailable';
};
export type Session = Pick<Result, 'release' | 'branch' | 'warning'> & {
  key: string;
  digest: string;
  expires: number;
  rows?: Ranking[];
};

// Keep only the order and scores for bounded windows. Never cache titles,
// snippets, facet labels, query text or embedding vectors between requests.
export function paging() {
  const sessions = new Map<string, Session>();
  let rows = 0;
  function remove(token: string) {
    rows -= sessions.get(token)?.rows?.length ?? 0;
    sessions.delete(token);
  }

  function open(input: Input, owner: string) {
    const { snapshot, profile, query, filters, locale, pageSize, facets } = input;
    const key = hash([owner, profile, query, filters, locale, pageSize, facets])!;
    const now = Date.now();
    for (const [id, entry] of sessions) {
      if (entry.expires > now) break;
      remove(id);
    }
    const saved = snapshot ? sessions.get(snapshot) : undefined;
    if ((snapshot && saved?.key !== key) || (!snapshot && input.page > 1 && profile !== 'lexical' && query))
      throw new Restart();

    function confirm({ release, matches, branch, warning }: Result) {
      const digest = hash([release, branch, warning, matches.map(m => [hash(m.source), m.score, m.values])])!;
      if (snapshot) {
        if (!saved || saved.expires <= Date.now() || saved.digest !== digest || !sessions.has(snapshot)) {
          remove(snapshot);
          throw new Restart();
        }
        return snapshot;
      }
      const token = randomUUID();
      const order = branch === 'semantic' || branch === 'hybrid'
        ? matches.map(({ source, score }) => ({ documentId: source.documentId, score })) : undefined;
      if (order && order.length > 1000) throw new Error('Invalid candidate window');
      while (sessions.size >= 2000 || rows + (order?.length ?? 0) > 50000) remove(sessions.keys().next().value!);
      sessions.set(token, { key, release, branch, warning, digest, expires: Date.now() + 120000, rows: order });
      rows += order?.length ?? 0;
      return token;
    }
    return { saved, confirm };
  }
  return { open };
}
