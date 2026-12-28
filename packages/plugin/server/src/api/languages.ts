import type { Core } from '@strapi/strapi';
import type { Client } from '@opensearch-project/opensearch';
import { z } from 'zod';
import { defaults, languageOptions, type LanguageOptions } from '../search-core/languages';
import type { publicationSync } from '../sync/publication';
import { Conflict } from '../sync/revisions';
import type { catalogSearch } from './search';

export const selection = z.strictObject({ revision: z.uuid().optional() });
export const sample = selection.extend({
  release: z.string().min(1).max(64), language: z.enum(['ar', 'en']),
  text: z.string().max(512).refine(text => !!text.trim()),
});
const token = z.object({
  token: z.string(), start_offset: z.int().nonnegative(), end_offset: z.int().nonnegative(),
  position: z.int().nonnegative(),
});

type Target = { index: string; mappingHash: string; buildId?: string | null };
export type LanguageInfo = {
  release: string; analysis: LanguageOptions; ready: boolean; rebuild: boolean;
  parent?: string; epoch?: number; revision?: string; generation?: string; submitted?: boolean;
};

export async function languages(strapi: Core.Strapi, revision?: string):
Promise<{ info: LanguageInfo; target?: Target } | null> {
  const plugin = strapi.plugin('discovery');
  const sync = plugin.service<ReturnType<typeof publicationSync>>('publicationSync');
  if (!sync.hasReleases()) {
    const snapshot = plugin.service<ReturnType<typeof catalogSearch>>('catalogSearch').snapshotTarget();
    if (!snapshot) return null;
    if (revision) throw new Conflict('No drafts on snapshot');
    return { target: snapshot, info: {
      release: snapshot.release, analysis: languageOptions(defaults), ready: true, rebuild: false,
    } };
  }
  const { target, analysis = defaults, ...info } = await sync.languageTarget(revision);
  return { target, info: { ...info, analysis: languageOptions(analysis), ready: !!target } };
}

export async function verifiedIndex(strapi: Core.Strapi, target: Target) {
  const { index, mappingHash, buildId } = target;
  const client: Client = strapi.plugin('discovery').service('connection').readClient();
  const { body } = await client.indices.getMapping({ index });
  const meta = body[index]?.mappings?._meta;
  if (meta?.mappingHash !== mappingHash || (buildId && meta.buildId !== buildId))
    throw new Conflict('Incompatible generation');
  return client;
}

export async function analyze(strapi: Core.Strapi, request: z.infer<typeof sample>) {
  const { revision, language, release, text } = request;
  const selected = await languages(strapi, revision);
  if (!selected?.target || selected.info.release !== release) throw new Conflict('Preview unavailable');
  const { index } = selected.target;
  const client = await verifiedIndex(strapi, selected.target);

  const title = 'title.' + language;
  const lanes = [
    ['exact', title + '.exact'], ['normalized', title], ['folded', title + '.folded'], ['stemmed', title + '.stemmed'],
  ] as const;
  const groups = await Promise.all(lanes.filter(([kind]) => kind !== 'folded' || language === 'en')
    .map(async ([kind, field]) => {
      const response = await client.indices.analyze({ index, body: { field, text } });
      const tokens = token.array().parse(response.body.tokens).map(t => {
        if (t.start_offset > t.end_offset || t.end_offset > text.length) throw new Error('Invalid token offsets');
        return { ...t, original: text.slice(t.start_offset, t.end_offset) };
      });
      return { kind, field, tokens };
    }));
  return { release, revision, generation: selected.info.generation, language, text, groups };
}
export type Analysis = Awaited<ReturnType<typeof analyze>>;
