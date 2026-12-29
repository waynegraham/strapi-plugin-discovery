import { approvalChange, fieldSources, sampleBinding } from './field-sources';
import { randomUUID } from 'node:crypto';
import type { Core } from '@strapi/strapi';
import type { Context } from 'koa';
import { workUid } from '../projection/almadar';
import { telemetry, type Outcome } from './telemetry';
import { paging, Restart } from './paging';
import { configuration, input, output, preview } from './contract';
import { results } from './results';
import { InvalidFilters, profilesFor, type catalogSearch } from './search';
import { visibleFields } from '../search-core/facets';
import { Drift } from '../projection/fields';
import { Conflict, validateFields } from '../sync/revisions';
import { inspect, previewFields, proposed } from './fields';
import { analyze, languages, sample, selection } from './languages';
import { authorities, authorityLookup } from './authorities';
import { terms, InvalidVocabulary, previewTerms, saveTerms } from './vocabulary';
import { canCreateGroups, importGroups, TermAccessDenied } from './vocabulary-import';
import { confirmedFile, InvalidTermFile, termFile } from './term-file';
import { z } from 'zod';
import { profiles, previewProfile, saveProfile } from './profiles';
import { comparison, batch, type laboratory } from './lab';
import { querySet } from '../search-core/evaluation';

function fail(ctx: Context, status: number, code: string) {
  ctx.status = status;
  ctx.body = { error: { code, requestId: randomUUID() } };
}

export function discovery({ strapi }: { strapi: Core.Strapi }) {
  const plugin = () => strapi.plugin('discovery');
  const lab = () => plugin().service<ReturnType<typeof laboratory>>('laboratory');
  const sessions = paging();
  const metrics = telemetry((...sample) => plugin().service('publicationSync').monitor?.record(...sample));
  const rates = new Map<string, { count: number; expires: number }>();

  function available(ctx: Context, admin: boolean) {
    ctx.set('Cache-Control', 'no-store');
    if (!admin && !plugin().service('publicationSync').enabled()) {
      fail(ctx, 404, 'unavailable');
      return false;
    }
    const now = Date.now();
    const key = admin ? 'admin:' + ctx.state.user.id : ctx.ip;
    let bucket = rates.get(key);
    if (!bucket || bucket.expires <= now) {
      for (const [id, entry] of rates) if (entry.expires <= now) rates.delete(id);
      if (rates.size >= 10000) {
        fail(ctx, 429, 'rate_limit');
        return false;
      }
      bucket = { count: 0, expires: now + 60000 };
      rates.set(key, bucket);
    }
    if (++bucket.count <= 60) return true;
    ctx.set('Retry-After', String(Math.ceil((bucket.expires - now) / 1000)));
    fail(ctx, 429, 'rate_limit');
    return false;
  }

  async function execute(ctx: Context, admin: boolean) {
    if (!available(ctx, admin)) return;
    const started = performance.now();
    const parsed = input.safeParse(ctx.request.body);
    if (!parsed.success || Object.keys(ctx.query).length) return fail(ctx, 400, 'invalid_search');
    const request = parsed.data;
    let outcome: Outcome | undefined = 'error';
    try {
      const catalog = plugin().service<ReturnType<typeof catalogSearch>>('catalogSearch');
      const session = sessions.open(request, admin ? 'admin:' + ctx.state.user.id : 'public');
      const data = await catalog.search(request, admin, undefined, session.saved);
      if (!data) return fail(ctx, 503, 'missing_index');
      const { release, matches, local } = data;
      const { query, pageSize, page } = request;
      if (!data.layout && admin && !request.facets.length) request.facets = ['institutionIds', 'themeIds'];
      if (data.layout) {
        if (admin && !request.facets.length)
          request.facets = data.layout.flatMap(f => f.visible && f.kind === 'term' ? [f.key] : []);
      }
      const snapshot = session.confirm(data);
      const { items, facets, total, hasMore } = results(matches, request, data.snippetLength, data.layout);
      const scope = data.branch === 'hybrid' || data.branch === 'semantic'
        ? { scope: 'candidates', effectiveMode: data.branch, candidateLimit: data.candidateLimit, exhausted: !hasMore }
        : { scope: 'all', effectiveMode: query ? 'lexical' : 'browse', warning: data.warning };
      const meta = { release, ...scope, total, page, pageSize, hasMore, snapshot };
      if (!admin) {
        ctx.body = output.parse({ items: items.map(({ documentId, identifier, title, locale, snippet, year }) =>
          ({ documentId, identifier, title, locale, snippet, year })), facets, meta });
        outcome = { zero: total === 0, fallback: !!data.warning };
        return;
      }
      const checker = strapi.plugin('content-manager').service('permission-checker').create({
        userAbility: ctx.state.userAbility, model: workUid,
      });
      const canOpen = checker.can.read() && !checker.requiresEntity.read();
      ctx.body = preview.parse({
        profiles: data.profiles, layout: data.layout && visibleFields(data.layout),
        items: items.map(item => ({ ...item, canOpen })), facets,
        meta: { ...meta, elapsedMs: Math.round(performance.now() - started), source: local ? 'snapshot' : 'live' },
      });
    } catch (error) {
      if (error instanceof Restart) {
        outcome = 'restart';
        return fail(ctx, 409, 'results_changed');
      }
      if (error instanceof InvalidFilters) {
        outcome = undefined;
        return fail(ctx, 400, 'invalid_search');
      }
      fail(ctx, 503, 'search_unavailable');
    } finally {
      if (!admin && outcome)
        metrics.record(request.locale, request.query ? request.profile : 'browse', performance.now() - started, outcome);
    }
  }

  function editorAction<T>(schema: z.ZodType<T>, run: (input: T, actor: string, ctx: Context) => unknown) {
    return async (ctx: Context) => {
      if (!available(ctx, true)) return;
      const input = schema.safeParse(ctx.method === 'GET' ? ctx.query : ctx.request.body);
      if (!input.success || (ctx.method !== 'GET' && Object.keys(ctx.query).length))
        return fail(ctx, 400, 'invalid_configuration');
      try {
        const data = await run(input.data, 'admin:' + ctx.state.user.id, ctx);
        if (!data) return fail(ctx, 404, 'unavailable');
        ctx.body = data;
      } catch (error) {
        if (error instanceof Conflict) return fail(ctx, 409, 'release_conflict');
        if (error instanceof InvalidFilters) return fail(ctx, 400, 'invalid_search');
        if (error instanceof InvalidVocabulary) return fail(ctx, 400, 'vocabulary_' + error.message);
        if (error instanceof TermAccessDenied) return fail(ctx, 403, 'forbidden');
        if (error instanceof InvalidTermFile) return fail(ctx, 400, 'invalid_term_file');
        fail(ctx, 503, 'search_unavailable');
      }
    };
  }

  return {
    health: editorAction(z.strictObject({}), async () => {
      const sync = plugin().service('publicationSync');
      if (!sync.enabled()) return { enabled: false };
      const traffic = metrics.summary();
      return { enabled: true, ...await sync.health(traffic), traffic };
    }),
    labModes: editorAction(z.strictObject({}), () => profiles(strapi).labModes()),
    importSet: editorAction(querySet, body => body),
    compare: editorAction(comparison, (body, user) => lab().compare(body, user)),
    runLab: editorAction(batch, (body, user) => lab().run(body, user)),
    vocabulary: editorAction(selection, async (body, user, ctx) => {
      const info = await terms(strapi).inspect(body.revision);
      return info && { ...info, canCreateGroups: info.canImport && canCreateGroups(strapi, ctx) };
    }),
    previewTermImport: editorAction(termFile, (body, user, ctx) => importGroups(strapi, ctx, body)),
    createTermDrafts: editorAction(confirmedFile, (body, user, ctx) => importGroups(strapi, ctx, body)),
    termGroups: editorAction(z.strictObject({}), () => terms(strapi).groups()),
    previewVocabulary: editorAction(previewTerms, (body, user) => terms(strapi).preview(body, user)),
    saveVocabulary: editorAction(saveTerms, (body, user) => terms(strapi).save(body, user)),
    profiles: editorAction(selection, body => profiles(strapi).inspect(body.revision)),
    previewProfile: editorAction(previewProfile, body => profiles(strapi).preview(body)),
    saveProfile: editorAction(saveProfile, (body, user) => profiles(strapi).save(body, user)),
    authorities: editorAction(authorityLookup, body => authorities(strapi, body)),
    async languages(ctx: Context) {
      if (!available(ctx, true)) return;
      const parsed = selection.safeParse(ctx.query);
      if (!parsed.success) return fail(ctx, 400, 'invalid_configuration');
      try {
        const result = await languages(strapi, parsed.data.revision);
        if (!result) return fail(ctx, 404, 'unavailable');
        ctx.body = result.info;
      } catch (error) {
        if (error instanceof Conflict) return fail(ctx, 409, 'release_conflict');
        fail(ctx, 503, 'search_unavailable');
      }
    },
    async analyze(ctx: Context) {
      if (!available(ctx, true)) return;
      const parsed = sample.safeParse(ctx.request.body);
      if (!parsed.success || Object.keys(ctx.query).length) return fail(ctx, 400, 'invalid_configuration');
      try {
        ctx.body = await analyze(strapi, parsed.data);
      } catch (error) {
        if (error instanceof Conflict) return fail(ctx, 409, 'release_conflict');
        fail(ctx, 503, 'search_unavailable');
      }
    },
    fieldSources: editorAction(z.strictObject({}), () => fieldSources(strapi).read()),
    changeFieldSources: editorAction(approvalChange, (body, actor) => fieldSources(strapi).save(body, actor)),
    previewFieldSource: editorAction(sampleBinding, body => fieldSources(strapi).preview(body)),
    async fields(ctx: Context) {
      if (!available(ctx, true)) return;
      if (Object.keys(ctx.query).length) return fail(ctx, 400, 'invalid_configuration');
      try {
        const data = await inspect(strapi);
        if (!data) return fail(ctx, 404, 'unavailable');
        ctx.body = data;
      } catch { fail(ctx, 503, 'search_unavailable'); }
    },
    async previewFields(ctx: Context) {
      if (!available(ctx, true)) return;
      const parsed = proposed.safeParse(ctx.request.body);
      if (!parsed.success || Object.keys(ctx.query).length) return fail(ctx, 400, 'invalid_configuration');
      try {
        ctx.body = await previewFields(strapi, parsed.data);
      } catch (error) {
        if (error instanceof Drift) {
          ctx.status = 409;
          ctx.body = { error: { code: 'schema_drift', field: error.path, requestId: randomUUID() } };
        } else if (error instanceof Conflict) fail(ctx, 409, 'release_conflict');
        else fail(ctx, 503, 'search_unavailable');
      }
    },
    async config(ctx: Context) {
      if (!available(ctx, false)) return;
      try {
        const active = await plugin().service('publicationSync').release();
        validateFields(strapi, active.config);
        const facets = active.config.schemaVersion === 2
          ? visibleFields(active.config.facets) : active.config.facets;
        ctx.body = { ...configuration, profiles: profilesFor(active), facets, release: 'r' + active.epoch };
      } catch {
        fail(ctx, 503, 'search_unavailable');
      }
    },
    search: (ctx: Context) => execute(ctx, false),
    preview: (ctx: Context) => execute(ctx, true),
  };
}
