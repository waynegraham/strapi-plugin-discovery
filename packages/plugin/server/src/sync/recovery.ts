import { z } from 'zod';
import { documentId } from '../projection/document';
import { invalidation, tag } from './contract';
import { Conflict } from './revisions';
import type { Sql } from './state';

export const audit = 'discovery_sync.recovery';
export const epoch = z.int32().positive();
const action = z.enum(['publication', 'vector', 'rebuild', 'step', 'reconcile']);
const actor = z.string().regex(/^(admin:[0-9]{1,20}|cli)$/);
const identity = { documentId, version: invalidation.shape.version };
export const retryRequest = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('publication'), epoch, uid: invalidation.shape.uid, ...identity }),
  z.strictObject({ kind: z.literal('vector'), epoch, generation: tag, ...identity }),
]);
export const history = z.object({
  action, actor, epoch, generation: tag, at: z.coerce.date().transform(date => date.toISOString()),
  uid: invalidation.shape.uid.nullable(), documentId: documentId.nullable(),
  version: epoch.nullable(), queuedVersion: epoch.nullable(),
});

export type Operator = { actor: string; epoch?: number };

export function checkEpoch(current: number, expected?: number) {
  if (expected !== undefined && expected !== current) throw new Conflict('Stale release');
}

// Commit the receipt with the change. Never store job payloads or exception text.
export async function record(trx: Sql, stream: string, current: number, generation: string,
  operation: z.infer<typeof action>, operator?: Operator,
  job?: { uid?: string; documentId: string; version: number; queuedVersion: number }) {
  await trx(audit).insert({
    stream, epoch: current, tag: generation, action: operation, actor: actor.parse(operator?.actor ?? 'cli'),
    uid: job?.uid, document_id: job?.documentId, version: job?.version, queued_version: job?.queuedVersion,
  });
}
