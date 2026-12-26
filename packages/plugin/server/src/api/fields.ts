import type { Core } from '@strapi/strapi';
import { z } from 'zod';
import { checkFields, paths } from '../projection/fields';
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
  const active = sync.enabled() ? await sync.release() : undefined;
  const available = paths(strapi, !active);
  if (!active) {
    const release = plugin.service<ReturnType<typeof catalogSearch>>('catalogSearch').snapshotRelease();
    if (!release) return null;
    return { release, paths: available, facets: upgrade(configuration.facets, available) };
  }
  const config: Editable = active.config.schemaVersion === 2 ? active.config
    : { ...active.config, schemaVersion: 2, facets: upgrade(active.config.facets, available) };
  return { release: 'r' + active.epoch, paths: available, facets: config.facets,
    draft: { parent: active.revisionId, epoch: active.epoch, config } };
}

type Proposal = z.infer<typeof proposed>;
export async function previewFields(strapi: Core.Strapi, proposed: Proposal) {
  const info = await inspect(strapi);
  if (!info || info.release !== proposed.release) throw new Conflict('Stale release');
  checkFields(info.paths, proposed.facets);
  const catalog = strapi.plugin('discovery').service<ReturnType<typeof catalogSearch>>('catalogSearch');
  const data = await catalog.search(input.parse({ query: '', locale: proposed.locale }), true);
  if (!data || data.release !== info.release) throw new Conflict('Stale release');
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
