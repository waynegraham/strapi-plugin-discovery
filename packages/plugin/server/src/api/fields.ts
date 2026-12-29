import type { Core } from '@strapi/strapi';
import { z } from 'zod';
import { checkBindings } from '../projection/facet-sources';
import { fieldPolicy } from '../sync/field-approvals';
import { paths } from '../projection/fields';
import { layout, upgrade } from '../search-core/facets';
import type { publicationSync } from '../sync/publication';
import { Conflict, type Editable } from '../sync/revisions';
import { configuration, input } from './contract';
import { buckets } from './results';
import type { catalogSearch } from './search';

export const proposed = z.strictObject({
  release: z.string().min(1).max(64), locale: z.enum(['ar', 'en']), facets: layout,
});
export async function inspect(strapi: Core.Strapi) {
  const plugin = strapi.plugin('discovery');
  const sync = plugin.service<ReturnType<typeof publicationSync>>('publicationSync');
  const active = sync.hasReleases() ? await sync.release() : undefined;
  const snapshot = sync.enabled() ? undefined : plugin.service<ReturnType<typeof catalogSearch>>('catalogSearch').snapshotBoosts();
  const available = paths(strapi, snapshot);
  if (!active) {
    const release = plugin.service<ReturnType<typeof catalogSearch>>('catalogSearch').snapshotRelease();
    if (!release) return null;
    return { sources: [], release, paths: available, facets: upgrade(configuration.facets, available) };
  }
  const config: Editable = active.config.schemaVersion === 2 ? active.config
    : { ...active.config, schemaVersion: 2, facets: upgrade(active.config.facets, available) };
  const { choices } = await fieldPolicy(strapi, sync.fieldStream(), snapshot);
  return { sources: choices, release: 'r' + active.epoch, paths: available, facets: config.facets,
    draft: { parent: active.revisionId, epoch: active.epoch, config } };
}

type Proposal = z.infer<typeof proposed>;
export async function previewFields(strapi: Core.Strapi, proposed: Proposal) {
  const catalog = strapi.plugin('discovery').service<ReturnType<typeof catalogSearch>>('catalogSearch');
  const sync = strapi.plugin('discovery').service<ReturnType<typeof publicationSync>>('publicationSync');
  if (proposed.facets.some(f => f.kind === 'term' && f.visible && f.binding)) {
    const choices = sync.hasReleases() ? (await fieldPolicy(strapi, sync.fieldStream(), catalog.snapshotBoosts())).choices : [];
    checkBindings(proposed.facets, choices);
  }
  const data = await catalog.search(input.parse({ query: '', locale: proposed.locale }), true,
    { release: proposed.release, fields: proposed.facets });
  if (!data) throw new Conflict('Stale release');
  const { matches } = data;
  const groups = proposed.facets.filter(f => f.visible).map(f => {
    if (f.kind === 'term') return { key: f.key, options: buckets(matches, f.key, proposed.locale, f) };
    let from = Infinity;
    let to = -Infinity;
    for (const { source: { dateStart, dateEnd } } of matches) {
      if (dateStart == null || dateEnd == null) continue;
      const start = Math.max(f.min ?? -Infinity, dateStart);
      const end = Math.min(f.max ?? Infinity, dateEnd);
      if (start <= end) {
        from = Math.min(from, start);
        to = Math.max(to, end);
      }
    }
    return { key: f.key, from: Number.isFinite(from) ? from : null, to: Number.isFinite(to) ? to : null };
  });
  return { groups, total: matches.length };
}

export type Inspection = NonNullable<Awaited<ReturnType<typeof inspect>>>;
export type Sample = Awaited<ReturnType<typeof previewFields>>;
