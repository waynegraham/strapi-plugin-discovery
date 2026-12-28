import { randomUUID } from 'node:crypto';
import type { Core } from '@strapi/strapi';
import type { Context } from 'koa';
import { z } from 'zod';
import { profileId, type connection } from '../connection';
import { namespace } from '../search-core/work-template';
import type { provisioning as createProvisioning } from '../provision';
import type { publicationSync } from '../sync/publication';

const check = z.strictObject({ id: profileId });
const create = check.extend({ confirm: namespace });

function fail(ctx: Context, status: number, code: string) {
  ctx.status = status;
  ctx.body = { error: { code, requestId: randomUUID() } };
}

export function setup({ strapi }: { strapi: Core.Strapi }) {
  const plugin = () => strapi.plugin('discovery');
  const sync = () => plugin().service<ReturnType<typeof publicationSync>>('publicationSync');
  const client = () => plugin().service<ReturnType<typeof connection>>('connection');
  const provisioning = () => plugin().service<ReturnType<typeof createProvisioning>>('provisioning');
  const quotas = new Map<number, { until: number; count: number }>();

  function options() {
    const snapshot = !!plugin().service('catalogSearch').snapshotRelease();
    const synchronized = sync().enabled();
    const profiles = client().profiles();
    const prefix = !snapshot && !synchronized && !plugin().config('sync')
      ? namespace.nullish().parse(plugin().config('setupPrefix')) ?? null : null;
    return { ...profiles, prefix, snapshot, synchronized };
  }

  async function run(ctx: Context, provision: boolean) {
    ctx.set('Cache-Control', 'no-store');
    const parsed = (provision ? create : check).safeParse(ctx.request.body);
    if (!parsed.success || Object.keys(ctx.query).length) return fail(ctx, 400, 'invalid_configuration');
    const { id } = parsed.data;
    const user = ctx.state.user.id;
    const now = Date.now();
    for (const [key, quota] of quotas) if (quota.until <= now) quotas.delete(key);
    const quota = quotas.get(user) ?? { until: now + 60000, count: 0 };
    if (++quota.count > 12) return fail(ctx, 429, 'rate_limit');
    quotas.set(user, quota);
    try {
      await client().initialize();
      const { prefix, active, ids, synchronized } = options();
      if (!ids.includes(id)) return fail(ctx, 400, 'invalid_configuration');
      const confirmation = 'confirm' in parsed.data ? parsed.data.confirm : null;
      if (provision && (!prefix || confirmation !== prefix || active && active !== id))
        return fail(ctx, 409, 'setup_locked');
      const result = await client().check(id);
      const compatible = result.version === '3.9.0' || result.version === '3.10.1';
      const connected = result.read === 'connected' && result.indexing === 'connected' && compatible;
      const report = { ...result, compatible };
      // Inspect a proposed destination without changing the default clients. Repeat
      // on confirmation, then provision under the database lock with the bound pair.
      if (prefix && !active && connected) {
        const { state } = await provisioning().inspect(prefix, id);
        if (state !== 'empty') {
          if (provision) return fail(ctx, 409, 'setup_blocked');
          ctx.body = { ...report, state: state === 'ready' ? 'conflict' : state };
          return;
        }
      }
      if (provision && prefix) {
        if (!connected) return fail(ctx, 409, 'setup_blocked');
        const actor = 'admin:' + user;
        if (!await client().bind(id, actor)) return fail(ctx, 409, 'setup_locked');
        strapi.log.info(`Discovery initial provisioning requested by ${actor} for ${id} / ${prefix}`);
        const { state } = await provisioning().provision(prefix);
        strapi.log.info(`Discovery initial provisioning for ${id} / ${prefix} by ${actor} returned ${state}`);
        ctx.body = { ...report, state };
      } else if (synchronized && active === id) {
        const { generation, epoch } = await sync().release();
        ctx.body = { ...report, state: 'synchronized', generation, epoch };
      } else {
        const state = !prefix || active && active !== id ? 'locked' : !connected ? 'unavailable'
          : !active ? 'unbound' : (await provisioning().inspect(prefix)).state;
        ctx.body = { ...report, state };
      }
    } catch { fail(ctx, 503, 'setup_unavailable'); }
  }

  return {
    async read(ctx: Context) {
      ctx.set('Cache-Control', 'no-store');
      if (Object.keys(ctx.query).length) return fail(ctx, 400, 'invalid_configuration');
      try {
        await client().initialize();
        ctx.body = options();
      } catch { fail(ctx, 503, 'setup_unavailable'); }
    },
    check: (ctx: Context) => run(ctx, false),
    provision: (ctx: Context) => run(ctx, true),
  };
}
