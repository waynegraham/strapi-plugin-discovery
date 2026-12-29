import { randomUUID } from 'node:crypto';
import type { Core } from '@strapi/strapi';
import { z } from 'zod';
import { binding, type Term } from '../search-core/facets';
import { acceptsBinding } from '../../../shared/facet-binding';
import { decision, fieldPolicy, pathOf } from '../sync/field-approvals';
import type { publicationSync } from '../sync/publication';
import { releases } from '../sync/release';
import { Conflict } from '../sync/revisions';
import { hash, type Sql } from '../sync/state';
import type { catalogSearch } from './search';
import { input } from './contract';
import { buckets } from './results';

const meta = { version: z.hash('sha256'), confirm: z.boolean().optional() };
export const approvalChange = z.discriminatedUnion('action', [
  decision.options[0].extend(meta), decision.options[1].extend(meta), decision.options[2].extend(meta),
]);
export const sampleBinding = z.strictObject({ release: z.string().min(1).max(64), binding });

export function fieldSources(strapi: Core.Strapi) {
  const plugin = strapi.plugin('discovery');
  const sync = plugin.service<ReturnType<typeof publicationSync>>('publicationSync');
  const search = plugin.service<ReturnType<typeof catalogSearch>>('catalogSearch');
  const snapshot = () => sync.enabled() ? undefined : search.snapshotBoosts();

  async function inventory(db: Sql) {
    const stream = sync.fieldStream();
    const active = await sync.release();
    const policy = await fieldPolicy(strapi, stream, snapshot());
    const { choices, eligible } = policy;
    const fields = active.config.schemaVersion === 2 ? active.config.facets : [];
    // Count current drafts without loading vocabulary, ranking or other private settings.
    const rows = await db('discovery_sync.revisions as r')
      .crossJoin(db.raw("lateral jsonb_array_elements(r.config->'facets') as f"))
      .where({ 'r.stream': stream, 'r.parent': active.revisionId, 'r.base_epoch': active.epoch })
      .whereRaw("f->'binding' is not null")
      .select(db.raw("f->'binding'->>'path' as path, count(distinct r.id)::int as drafts")).groupByRaw('1');
    const usage = eligible.map(({ path }) => ({
      path, drafts: Number(rows.find(row => row.path === path)?.drafts ?? 0),
      active: fields.flatMap(f => f.kind === 'term' && f.binding?.path === path ? [{ en: f.en, ar: f.ar }] : []),
    }));
    const release = 'r' + active.epoch;
    const info = { release, eligible, choices, usage, local: !sync.enabled(),
      version: hash([active.revisionId, release, policy.id, eligible, usage])! };
    return { info, policy };
  }

  async function read() {
    if (!sync.hasReleases()) return null;
    return (await inventory(strapi.db.connection)).info;
  }

  async function save(change: z.infer<typeof approvalChange>, actor: string) {
    if (!sync.hasReleases()) return null;
    return strapi.db.transaction(async ({ trx }) => {
      // Serialize with other operators and release changes, including draft saves.
      await trx(releases).where({ stream: sync.fieldStream() }).forUpdate().first('stream');
      const { info, policy } = await inventory(trx);
      const { version, confirm, ...rule } = change;
      const path = pathOf(rule);
      const source = info.eligible.find(s => s.path === path);
      const usage = info.usage.find(item => item.path === path);
      if (!source || !usage || info.version !== version ||
          ((usage.active.length || usage.drafts) && !confirm) ||
          (rule.action === 'approve' && !acceptsBinding(source, rule.binding))) throw new Conflict();
      const rules = policy.rules.filter(item => pathOf(item) !== path);
      if (rule.action !== 'default') rules.push(rule);
      await policy.write({ id: randomUUID(), actor, at: new Date().toISOString(), rules });
      return (await inventory(trx)).info;
    });
  }

  async function preview({ release, binding }: z.infer<typeof sampleBinding>) {
    if (!sync.hasReleases()) return null;
    const { eligible } = await fieldPolicy(strapi, sync.fieldStream(), snapshot());
    if (!eligible.some(s => acceptsBinding(s, binding))) throw new Conflict();
    const field: Term = { kind: 'term', key: 'custom_sample', binding, visible: true, en: 'Sample', ar: 'عينة',
      fallback: 'sibling', limit: 8, sort: 'count' };
    const data = await search.search(input.parse({ query: '' }), true, { release, fields: [field] });
    if (!data) throw new Conflict();
    const { matches } = data;
    return { works: matches.filter(m => m.values?.[field.key]?.length).length, total: matches.length,
      en: buckets(matches, field.key, 'en', field), ar: buckets(matches, field.key, 'ar', field) };
  }
  return { read, save, preview };
}

export type SourceInventory = NonNullable<Awaited<ReturnType<ReturnType<typeof fieldSources>['read']>>>;
export type SourceSample = Awaited<ReturnType<ReturnType<typeof fieldSources>['preview']>>;
