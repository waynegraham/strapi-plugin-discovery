import type { Core } from '@strapi/strapi';
import { agentRoleUid, authorityUids, linkedWorks, workUid } from '../projection/almadar';
import { documentId } from '../projection/document';
import { edges, hash, invalidate, links, storedLinks, type Reader, type Sql } from './state';

// Called inside the same transaction as the authority write. The old lookup
// must run before Strapi can drop the published row and its join rows.
export async function captureAuthority<T>(
  strapi: Core.Strapi, trx: Sql, generation: string, uid: string, prior: string | undefined,
  read: Reader, next: () => Promise<T>, identity: (result: T) => string,
) {
  const stored = new Set<string>();
  const before = new Map<string, Awaited<ReturnType<Reader>>>();
  if (prior) {
    if (uid !== agentRoleUid) {
      const keys = await trx(edges).where({ generation, uid: workUid, authority_uid: uid, authority_id: prior })
        .pluck('document_id');
      for (const key of keys) stored.add(documentId.parse(key));
    }
    for (const id of new Set([...stored, ...await linkedWorks(strapi, uid, prior)]))
      before.set(id, await read(id));
  }
  const result = await next();
  const authority = identity(result);
  const candidates = new Set([...before.keys(), ...await linkedWorks(strapi, uid, authority)]);
  for (const id of [...candidates].sort()) {
    const key = { generation, uid: workUid, document_id: id };
    const previous = before.get(id) ?? null;
    const current = await read(id);
    const after = links(current);
    // Roles are conditions, never stored authorities. Republishing a role can
    // restore a link that was missing at the first lookup. Only a newly visible
    // creator can change the projection in this case.
    if (uid === agentRoleUid && !before.has(id)) {
      const priorLinks = await storedLinks(trx, key);
      const creators = new Set(priorLinks.filter(link => link.kind === 'creator').map(link => link.documentId));
      if (after.some(link => link.kind === 'creator' && !creators.has(link.documentId)))
        await invalidate(trx, key, 'authority', priorLinks, after);
      continue;
    }
    // A previously tracked link can disappear outside Document Service.
    // Preserve its removal even if it was already missing at the first lookup.
    const attached = after.some(item => item.documentId === authority &&
      authorityUids[item.kind] === uid);
    if (!before.has(id) && !attached) continue;
    const detached = stored.has(id) && !attached;
    if (!detached && hash(previous?._source) === hash(current?._source)) continue;
    await invalidate(trx, key, 'authority', detached ? await storedLinks(trx, key) : links(previous), after);
  }
  return result;
}
