import { z } from 'zod';
import { namespace } from '../search-core/work-template';
import { documentId } from '../projection/document';

const uid = z.string().max(128).regex(/^api::[a-z][a-z0-9-]*\.[a-z][a-z0-9-]*$/);
export const tag = z.string().regex(/^g[1-9][0-9]{0,15}$/);
export const syncTarget = z.strictObject({
  prefix: namespace,
  generation: tag,
  nativeUid: uid.refine(value => value !== 'api::work.work').optional(),
});
export const invalidation = z.strictObject({
  generation: z.string().max(160), uid, documentId, version: z.int32().positive(),
});
export type Invalidation = z.infer<typeof invalidation>;
