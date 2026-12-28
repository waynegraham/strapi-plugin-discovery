import { createHash } from 'node:crypto';
import type { Core } from '@strapi/strapi';
import { authorityUids, workUid } from '../projection/almadar';
import { documentId, type PublicDocument } from '../projection/document';

export type Sql = Core.Strapi['db']['connection'];
export type Reader = (id: string) => Promise<PublicDocument | null>;
export type Key = { generation: string; uid: string; document_id: string };
type Edge = { kind: keyof typeof authorityUids; documentId: string };
export const state = 'discovery_sync.state';
export const edges = 'discovery_sync.edges';

export function hash(source: unknown) {
  return source == null ? null : createHash('sha256').update(JSON.stringify(source)).digest('hex');
}

export function links(record: PublicDocument | null): Edge[] {
  return (record?._source.authorities ?? []).flatMap(({ kind, documentId }) =>
    kind === 'origin' ? [] : [{ kind, documentId }]);
}

export async function storedLinks(trx: Sql, key: Key): Promise<Edge[]> {
  const rows = await trx(edges).where(key).select('authority_uid', 'authority_id');
  const kinds = Object.keys(authorityUids) as Edge['kind'][];
  return rows.map(row => {
    const kind = kinds.find(k => authorityUids[k] === row.authority_uid);
    if (!kind) throw new Error('Unknown Discovery authority');
    return { kind, documentId: documentId.parse(row.authority_id) };
  });
}

// The caller holds the state row lock, including on an outbox upsert.
export async function replaceLinks(trx: Sql, key: Key, after: Edge[]) {
  if (key.uid !== workUid) return;
  await trx(edges).where(key).delete();
  if (after.length) await trx(edges).insert(after.map(item => ({
    ...key, authority_uid: authorityUids[item.kind], authority_id: item.documentId,
  })));
}

export async function invalidate(trx: Sql, key: Key, action: string, before: Edge[], after: Edge[], floor = 0) {
  const [row] = await trx(state).insert({ ...key, desired: floor + 1 })
    .onConflict(['generation', 'uid', 'document_id']).merge({
      desired: trx.raw('greatest(state.desired, ?) + 1', [floor]), updated_at: trx.fn.now(), last_error: null,
    }).returning('desired');
  await replaceLinks(trx, key, after);
  await trx('discovery_sync.events').insert({
    ...key, version: row.desired, action, dependencies: JSON.stringify({ before, after }),
  });
  return row.desired;
}
