import { randomUUID } from 'node:crypto';
import type { Core } from '@strapi/strapi';
import type { Context } from 'koa';
import { z } from 'zod';
import { epoch, retryRequest } from '../sync/recovery';
import { tag } from '../sync/contract';
import type { publicationSync } from '../sync/publication';
import { publication, reversal } from '../sync/rebuild';
import { Conflict, draft, languageDraft, revisionKey, revisionList } from '../sync/revisions';
import { Drift } from '../projection/fields';

function fail(ctx: Context, status: number, code: string) {
  ctx.status = status;
  ctx.body = { error: { code, requestId: randomUUID() } };
}

export function releases({ strapi }: { strapi: Core.Strapi }) {
  const sync = () => strapi.plugin('discovery').service<ReturnType<typeof publicationSync>>('publicationSync');

  function handler<T>(schema: z.ZodType<T>, run: (service: ReturnType<typeof sync>, body: T, user: string) => Promise<unknown>,
    requiresWorker = false) {
    return async (ctx: Context) => {
      ctx.set('Cache-Control', 'no-store');
      const service = sync();
      if (requiresWorker ? !service.enabled() : !service.hasReleases()) return fail(ctx, 404, 'unavailable');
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
    recovery: handler(z.strictObject({}), service => service.recovery(), true),
    retry: handler(retryRequest, async (service, body, actor) => {
      const operator = { actor, epoch: body.epoch };
      const { documentId, version } = body;
      if (body.kind === 'vector')
        return service.vectors.retry({ tag: body.generation, document_id: documentId, version }, operator);
      return { queuedVersion: await service.retry({
        generation: service.target(), uid: body.uid, documentId, version,
      }, operator) };
    }, true),
    rebuild: handler(z.strictObject({ generation: tag, epoch }), async (service, body, actor) => {
      const start = (await service.release()).modelFingerprint ? service.beginVectors : service.begin;
      const { generation, epoch } = await start(body.generation, undefined, { actor, epoch: body.epoch });
      return { generation, epoch };
    }, true),
    reconcile: handler(z.strictObject({ epoch }), async (service, body, actor) => {
      const result = await service.reconcile({ actor, epoch: body.epoch });
      if (!result) throw new Conflict('Scan in progress');
      return result;
    }, true),
    active: handler(z.strictObject({}), async service => {
      const { epoch, generation, revisionId, previous, previousRevisionId, config } = await service.release();
      return { epoch, generation, revision: revisionId, previous, previousRevision: previousRevisionId, config,
        ...(!service.enabled() && { localReleases: true }) };
    }),
    list: handler(revisionList, (service, body) => service.revisions.list(body)),
    read: handler(revisionKey, (service, body) => service.revisions.read(body.revision)),
    save: handler(draft, (service, body, user) => service.revisions.save(body, user)),
    saveLanguages: handler(languageDraft, (service, body, user) => service.revisions.saveLanguages(body, user)),
    submit: handler(revisionKey, (service, body, user) => service.revisions.submit(body, user)),
    stage: handler(revisionKey.extend({ generation: tag }), (service, body, actor) =>
      service.begin(body.generation, body.revision, { actor })),
    step: handler(z.strictObject({ generation: tag }), (service, body, actor) =>
      service.step(body.generation, undefined, { actor })),
    publish: handler(publication, (service, body, user) => service.publish(body, user)),
    rollback: handler(reversal, (service, body, user) => service.rollback(body, user)),
  };
}
