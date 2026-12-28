import type { Core } from '@strapi/strapi';
import { z } from 'zod';
import type { embedding } from '../embedding';
import { defaults, presets, ranking } from '../search-core/ranking';
import type { publicationSync } from '../sync/publication';
import { checkParent, Conflict, parent } from '../sync/revisions';
import { hash } from '../sync/state';
import { input } from './contract';
import { availableBoosts } from '../projection/fields';
import { results } from './results';
import type { catalogSearch } from './search';

export const saveProfile = parent.extend({ ranking });
export const previewProfile = z.strictObject({
  release: z.string().min(1).max(64), query: z.string().trim().min(1).max(256), locale: z.enum(['en', 'ar']),
  revision: z.uuid().optional(), ranking: ranking.optional(),
}).refine(value => !value.revision || !value.ranking);

export function profiles(strapi: Core.Strapi) {
  const plugin = strapi.plugin('discovery');
  const sync = plugin.service<ReturnType<typeof publicationSync>>('publicationSync');
  const catalog = plugin.service<ReturnType<typeof catalogSearch>>('catalogSearch');

  // Reviewers can test a model before public rollout. Checking the binding
  // here never sends a query to the provider.
  function supportsHybrid(current: Awaited<ReturnType<typeof sync.release>>) {
    const provider = plugin.service<ReturnType<typeof embedding>>('embedding');
    return !!current.modelFingerprint && current.modelFingerprint === provider.fingerprint && provider.enabled();
  }

  async function labModes() {
    return { hybridAvailable: sync.hasReleases() && supportsHybrid(await sync.release()) };
  }

  async function inspect(revision?: string) {
    const boostFields = availableBoosts(strapi, catalog.snapshotBoosts());
    if (!sync.hasReleases()) {
      const release = catalog.snapshotRelease();
      if (revision) throw new Conflict();
      return release ? { release, ranking: defaults, presets, defaults, boostFields, hybridAvailable: false } : null;
    }
    const current = await sync.release();
    const hybridAvailable = supportsHybrid(current);
    const draft = revision ? await sync.revisions.read(revision) : undefined;
    // A submit from this editor must cover only the settings it can preview.
    if (draft && (draft.parent !== current.revisionId || draft.base_epoch !== current.epoch ||
      !draft.config.ranking || hash({ ...draft.config, ranking: undefined }) !==
        hash({ ...current.config, ranking: undefined }))) throw new Conflict();
    return {
      release: 'r' + current.epoch, parent: current.revisionId, epoch: current.epoch, presets, defaults, boostFields, hybridAvailable,
      ranking: (draft?.config ?? current.config).ranking ?? defaults, revision, submitted: !!draft?.submitted_at,
    };
  }

  async function preview(value: z.infer<typeof previewProfile>) {
    const { release, query, locale, revision } = value;
    const info = await inspect(revision);
    if (!info || release !== info.release) throw new Conflict();
    const ranking = value.ranking ?? info.ranking;
    const request = input.parse({ query, locale, pageSize: 10 });
    const data = await catalog.search(request, true, { release, ranking });
    if (!data) throw new Conflict();
    const { items } = results(data.matches, request);
    return {
      release, revision, profileId: hash([release, ranking])!, candidates: data.matches.length,
      items: items.map(({ documentId, identifier, title, locale, score }, i) => ({
        documentId, identifier, title, locale, score: score!, signals: data.matches[i].signals ?? [],
      })),
    };
  }

  async function save(value: z.infer<typeof saveProfile>, actor: string) {
    if (!sync.hasReleases()) return null;
    const current = await sync.release();
    checkParent(current, value);
    const { parent, epoch, ranking } = value;
    const draft = await sync.revisions.save({ parent, epoch, config: { ...current.config, ranking } }, actor);
    return { revision: draft.id };
  }
  return { inspect, preview, save, labModes };
}
export type LabModes = Awaited<ReturnType<ReturnType<typeof profiles>['labModes']>>;
export type ProfileInfo = NonNullable<Awaited<ReturnType<ReturnType<typeof profiles>['inspect']>>>;
export type ProfilePreview = Awaited<ReturnType<ReturnType<typeof profiles>['preview']>>;
