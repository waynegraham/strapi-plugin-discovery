import type { Core } from '@strapi/strapi';
import { z } from 'zod';
import { hasGroups, publishedGroups } from '../projection/term-groups';
import { conflict, empty, expand, manualRule, type Vocabulary } from '../search-core/vocabulary';
import { queryGroups } from '../search-core/lexical';
import type { publicationSync } from '../sync/publication';
import { checkParent, Conflict, parent } from '../sync/revisions';
import { hash } from '../sync/state';
import { validTargets } from './authorities';
import type { catalogSearch } from './search';

const input = z.strictObject({
  rules: z.array(manualRule).max(200), importDigest: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  revision: z.uuid().optional(),
});
export const saveTerms = parent.extend(input.shape);
export const previewTerms = input.extend({ release: z.string().min(1).max(64), query: z.string().max(256).trim() });
export class InvalidVocabulary extends Error {}

export function terms(strapi: Core.Strapi) {
  const plugin = strapi.plugin('discovery');
  const sync = plugin.service<ReturnType<typeof publicationSync>>('publicationSync');

  async function inspect(revision?: string) {
    if (!sync.hasReleases()) {
      const release = plugin.service<ReturnType<typeof catalogSearch>>('catalogSearch').snapshotRelease();
      if (!release) return null;
      if (revision) throw new Conflict();
      return { release, vocabulary: empty, canImport: false };
    }
    const current = await sync.release();
    const draft = revision ? await sync.revisions.read(revision) : undefined;
    if (draft && (draft.parent !== current.revisionId || draft.base_epoch !== current.epoch ||
      draft.config.mappingHash !== current.mappingHash || draft.config.codec !== current.config.codec ||
      !draft.config.vocabulary)) throw new Conflict();
    return {
      release: 'r' + current.epoch, parent: current.revisionId, epoch: current.epoch,
      vocabulary: (draft?.config ?? current.config).vocabulary ?? empty, canImport: hasGroups(strapi),
      activeGroups: draft ? current.config.vocabulary?.groups ?? [] : undefined,
      revision, submitted: !!draft?.submitted_at,
    };
  }

  async function compose(current: Vocabulary, value: z.infer<typeof input>, actor: string, release: string) {
    let groups = current.groups;
    if (value.importDigest) {
      if (!sync.hasReleases()) throw new Conflict();
      const source = await publishedGroups(strapi);
      if (!source || source.digest !== value.importDigest) throw new Conflict();
      groups = source.groups;
    }
    const rules = value.rules.map(rule => {
      const prior = current.rules.find(r => r.id === rule.id);
      const unchanged = prior && hash({ ...rule, reviewer: prior.reviewer }) === hash(prior);
      return { ...rule, reviewer: rule.approved ? unchanged ? prior.reviewer : actor : null };
    });
    const result = { groups, rules };
    const problem = conflict(result);
    if (problem) throw new InvalidVocabulary(problem);
    if (!await validTargets(strapi, release, rules)) throw new InvalidVocabulary('authority');
    return result;
  }

  async function preview(value: z.infer<typeof previewTerms>, actor: string) {
    const current = await inspect(value.revision);
    if (!current || current.release !== value.release) throw new Conflict();
    const vocabulary = await compose(current.vocabulary, value, actor, current.release);
    return { query: value.query, additions: expand(queryGroups(value.query), vocabulary) };
  }

  async function save(value: z.infer<typeof saveTerms>, actor: string) {
    if (!sync.hasReleases()) return null;
    const current = await sync.release();
    checkParent(current, value);
    const previous = value.revision ? await inspect(value.revision) : undefined;
    const vocabulary = await compose(previous?.vocabulary ?? current.config.vocabulary ?? empty, value, actor, 'r' + current.epoch);
    const saved = await sync.revisions.saveVocabulary({ parent: value.parent, epoch: value.epoch }, vocabulary, actor);
    return { revision: saved.id };
  }

  return { inspect, preview, save, groups: () => sync.hasReleases() ? publishedGroups(strapi) : null };
}

export type TermInfo = NonNullable<Awaited<ReturnType<ReturnType<typeof terms>['inspect']>>> & {
  canCreateGroups: boolean;
};
