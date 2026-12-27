import { randomUUID } from 'node:crypto';
import type { Core } from '@strapi/strapi';
import type { Context } from 'koa';
import { z } from 'zod';
import { tag } from '../sync/contract';
import type { publicationSync } from '../sync/publication';
import { publication, reversal } from '../sync/rebuild';
import { Conflict, draft, languageDraft, revisionKey } from '../sync/revisions';
import { Drift } from '../projection/fields';

function fail(ctx: Context, status: number, code: string) {
  ctx.status = status;
  ctx.body = { error: { code, requestId: randomUUID() } };
}

export function releases({ strapi }: { strapi: Core.Strapi }) {
  const sync = () => strapi.plugin('discovery').service<ReturnType<typeof publicationSync>>('publicationSync');

  function handler<T>(schema: z.ZodType<T>, run: (service: ReturnType<typeof sync>, body: T, user: string) => Promise<unknown>) {
    return async (ctx: Context) => {
      ctx.set('Cache-Control', 'no-store');
      const service = sync();
      if (!service.enabled()) return fail(ctx, 404, 'unavailable');
      const input = schema.safeParse(ctx.method === 'GET' ? ctx.query : ctx.request.body);
      if (!input.success || (ctx.method !== 'GET' && Object.keys(ctx.query).length))
        return fail(ctx, 400, 'invalid_configuration');
      try {
        ctx.body = await run(service, input.data, 'admin:' + ctx.state.user.id);
      } catch (error) {
        if (error instanceof Drift) {
          ctx.status = 409;
          ctx.body = { error: { code: 'schema_drift', field: error.path, requestId: randomUUID() } };
          return;
        }
        if (error instanceof Conflict) return fail(ctx, 409, 'release_conflict');
        fail(ctx, 503, 'release_unavailable');
      }
    };
  }

  return {
    active: handler(z.strictObject({}), async service => {
      const { epoch, generation, revisionId, previous, previousRevisionId, config } = await service.release();
      return { epoch, generation, revision: revisionId, previous, previousRevision: previousRevisionId, config };
    }),
    read: handler(revisionKey, (service, body) => service.revisions.read(body.revision)),
    save: handler(draft, (service, body, user) => service.revisions.save(body, user)),
    saveLanguages: handler(languageDraft, (service, body, user) => service.revisions.saveLanguages(body, user)),
    submit: handler(revisionKey, (service, body, user) => service.revisions.submit(body, user)),
    stage: handler(revisionKey.extend({ generation: tag }), (service, body) => service.begin(body.generation, body.revision)),
    step: handler(z.strictObject({ generation: tag }), (service, body) => service.step(body.generation)),
    publish: handler(publication, (service, body, user) => service.publish(body, user)),
    rollback: handler(reversal, (service, body, user) => service.rollback(body, user)),
  };
}
