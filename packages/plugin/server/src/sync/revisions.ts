import { checkApprovals } from './field-approvals';
import { validateLayout } from '../projection/facet-sources';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Core } from '@strapi/strapi';
import { label, layout } from '../search-core/facets';
import { configuration, rankedProfile } from '../api/contract';
import { facets, lexicalProfile } from '../search-core/lexical';
import { hash, type Sql } from './state';
import { vectorTarget } from './vector-index';
import { generations, release, type Catalog } from './release';
import { languageSettings } from '../search-core/languages';
import { vocabulary, type Vocabulary } from '../search-core/vocabulary';
import { ranking, type Ranking, type BoostField } from '../search-core/ranking';
import { availableBoosts } from '../projection/fields';
import { workTemplate } from '../search-core/work-template';

const table = 'discovery_sync.revisions';
const facet = z.strictObject({ key: z.enum(facets), ar: label, en: label });
export const codec = z.enum(['default', 'best_compression']);

// The lexical profile stays the default. Ranked modes require explicit publication.
// Query-only changes keep the installed D05 mapping.
const legacy = z.strictObject({
  schemaVersion: z.literal(1),
  provider: z.literal('opensearch'),
  profile: z.literal(lexicalProfile.id),
  mappingHash: z.string().regex(/^[a-f0-9]{64}$/),
  codec,
  analysis: languageSettings.optional(),
  vocabulary: vocabulary.optional(),
  ranking: ranking.optional(),
  rankedProfiles: z.array(rankedProfile).max(2).refine(list => new Set(list).size === list.length).optional(),
  snippetLength: z.int().min(40).max(500),
  facets: z.array(facet).length(facets.length).refine(list => new Set(list.map(f => f.key)).size === facets.length),
});

const editable = legacy.extend({ schemaVersion: z.literal(2), facets: layout });
export const settings = z.discriminatedUnion('schemaVersion', [legacy, editable]);
export type Editable = z.infer<typeof editable>;

export function validateBoosts(strapi: Core.Strapi, profile?: Ranking, snapshot?: BoostField[]) {
  if (!profile?.overrides) return;
  const allowed = new Set<string>(availableBoosts(strapi, snapshot));
  if (Object.keys(profile.overrides).some(key => !allowed.has(key))) throw new Conflict('Unavailable ranking field');
}

export function validateFields(strapi: Core.Strapi, config: z.infer<typeof settings>, snapshot?: BoostField[]) {
  if (config.schemaVersion === 2) validateLayout(strapi, config.facets, snapshot);
  validateBoosts(strapi, config.ranking, snapshot);
  if (snapshot && config.rankedProfiles?.length) throw new Conflict('Local releases require lexical search');
}

export function baseline(mappingHash: string) {
  return legacy.parse({
    schemaVersion: 1, mappingHash, provider: 'opensearch', profile: lexicalProfile.id,
    codec: 'default', snippetLength: 200, facets: configuration.facets,
  });
}

export class Conflict extends Error {}
export const parent = z.strictObject({ parent: z.uuid(), epoch: z.int32().positive() });
export const draft = parent.extend({ config: settings });
export const languageDraft = parent.extend({ analysis: languageSettings });
export const revisionKey = z.strictObject({ revision: z.uuid() });
export const reason = z.string().trim().min(1).max(512);
export const actor = z.string().trim().min(1).max(128);
const stored = z.object({
  id: z.uuid(), parent: z.uuid().nullable(), base_epoch: z.int32().nonnegative(),
  author: actor, created_at: z.date(), submitted_at: z.date().nullable(),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
  // Strapi configures pg to return JSONB as text. Other Knex hosts decode it.
  config: z.preprocess(value => typeof value === 'string' ? JSON.parse(value) : value, settings),
});

const pageSize = 12;
export const revisionList = z.strictObject({
  state: z.enum(['submitted', 'saved', 'history']).default('submitted'),
  page: z.string().regex(/^[1-9][0-9]{0,4}$/).transform(Number).default(1),
});
const summary = stored.pick({ id: true, base_epoch: true, author: true }).extend({
  created_at: z.date().transform(date => date.toISOString()),
  submitted_at: z.date().transform(date => date.toISOString()).nullable(),
  areas: z.array(legacy.keyof()),
});
export type RevisionList = {
  epoch: number; reversible: boolean; items: z.infer<typeof summary>[]; more: boolean;
};

export async function revision(db: Sql, catalog: Catalog, id: string, submitted = true) {
  const row = await db(table).where({ stream: catalog.stream, id }).first();
  if (!row) throw new Conflict('Unknown revision');
  const value = stored.parse(row);
  if (hash(value.config) !== value.digest ||
      value.config.mappingHash !== workTemplate(catalog.prefix, value.config.analysis).body._meta.mappingHash)
    throw new Error('Invalid stored configuration');
  if (submitted && !value.submitted_at) throw new Conflict('Draft is not submitted');
  return value;
}

export function checkParent(current: { revisionId: string; epoch: number }, expected: z.infer<typeof parent>) {
  if (current.revisionId !== expected.parent || current.epoch !== expected.epoch)
    throw new Conflict('Stale release');
}

export async function candidate(db: Sql, catalog: Catalog, id: string,
  current: { revisionId: string; epoch: number }, submitted = true) {
  const next = await revision(db, catalog, id, submitted);
  if (next.parent !== current.revisionId || next.base_epoch !== current.epoch)
    throw new Conflict('Stale release');
  return next;
}

export function revisions(strapi: Core.Strapi, configured: () => Catalog) {
  const db = strapi.db?.connection;
  async function read(id: string) {
    return revision(db, configured(), z.uuid().parse(id), false);
  }

  async function list({ state, page }: z.infer<typeof revisionList>): Promise<RevisionList> {
    const catalog = configured();
    const { stream } = catalog;
    const current = await release(db, catalog);
    const { epoch, previous, previousRevisionId } = current;
    const reversible = !!previousRevisionId && !!previous && (previous === current.generation ||
      !!await db(generations).where({ stream, tag: previous }).whereRaw('keep_until > clock_timestamp()').first('tag'));
    // Compare with the original parent, including for historical drafts. Never return
    // full snapshots (which can contain thousands of term groups) in the queue.
    const query = db(table + ' as v').join(table + ' as p', function () {
      this.on('p.stream', 'v.stream').andOn('p.id', 'v.parent');
    }).where('v.stream', stream);
    if (state === 'history') query.where('v.base_epoch', '<', epoch);
    else {
      query.where({ 'v.parent': current.revisionId, 'v.base_epoch': epoch });
      if (state === 'submitted') query.whereNotNull('v.submitted_at');
      else query.whereNull('v.submitted_at');
    }
    const rows = await query.orderBy(state === 'submitted' ? 'v.submitted_at' : 'v.created_at', 'desc')
      .orderBy('v.id', 'desc').limit(pageSize + 1).offset((page - 1) * pageSize)
      .select('v.id', 'v.author', 'v.base_epoch', 'v.created_at', 'v.submitted_at', db.raw(`
        array(select k from jsonb_object_keys(v.config || p.config) as keys(k)
          where v.config -> k is distinct from p.config -> k order by k) as areas`));
    return { epoch, reversible, items: summary.array().parse(rows.slice(0, pageSize)), more: rows.length > pageSize };
  }

  async function persist(value: unknown, user: string, reviewed = false) {
    const request = draft.parse(value);
    const catalog = configured();
    if (request.config.mappingHash !== workTemplate(catalog.prefix, request.config.analysis).body._meta.mappingHash)
      throw new Conflict('Unsupported mapping');
    return db.transaction(async trx => {
      const current = await release(trx, catalog, 'share');
      checkParent(current, request);
      const active = await revision(trx, catalog, current.revisionId);
      if (request.config.schemaVersion < active.config.schemaVersion) throw new Conflict('Legacy layout');
      if (!reviewed && hash(request.config.vocabulary) !== hash(active.config.vocabulary))
        throw new Conflict('Use the vocabulary editor');
      validateFields(strapi, request.config, catalog.snapshot?.boostFields);
      if (request.config.schemaVersion === 2) await checkApprovals(strapi, catalog, request.config.facets);
      const id = randomUUID();
      await trx(table).insert({
        stream: catalog.stream, id, author: actor.parse(user), parent: current.revisionId,
        base_epoch: current.epoch, config: request.config, digest: hash(request.config),
      });
      return revision(trx, catalog, id, false);
    });
  }

  const save = (value: unknown, user: string) => persist(value, user);

  async function saveVocabulary(base: z.infer<typeof parent>, vocabulary: Vocabulary, user: string) {
    const active = await revision(db, configured(), base.parent);
    return persist({ ...base, config: { ...active.config, vocabulary } }, user, true);
  }

  async function submit(value: unknown, user: string) {
    const { revision: id } = revisionKey.parse(value);
    const catalog = configured();
    return db.transaction(async trx => {
      const current = await release(trx, catalog, 'share');
      const next = await candidate(trx, catalog, id, current, false);
      if (next.author !== user || next.submitted_at) throw new Conflict('Draft unavailable');
      validateFields(strapi, next.config, catalog.snapshot?.boostFields);
      if (next.config.schemaVersion === 2) await checkApprovals(strapi, catalog, next.config.facets);
      const changed = await trx(table).where({ stream: catalog.stream, id }).whereNull('submitted_at')
        .update({ submitted_at: trx.fn.now() });
      if (!changed) throw new Conflict('Draft already submitted');
      const active = await revision(trx, catalog, current.revisionId);
      const compatible = active.config.codec === next.config.codec && active.config.mappingHash === next.config.mappingHash &&
        (!next.config.rankedProfiles?.length || !!vectorTarget(catalog.stream,
          await trx(generations).where({ stream: catalog.stream, tag: current.generation }).first()));
      return { revision: id, impact: compatible ? 'query' : 'rebuild' };
    });
  }

  async function saveLanguages(input: z.infer<typeof languageDraft>, user: string) {
    const { analysis, parent, epoch } = input;
    const catalog = configured();
    const active = await revision(db, catalog, parent);
    const { mappingHash } = workTemplate(catalog.prefix, analysis).body._meta;
    const saved = await save({ parent, epoch, config: { ...active.config, analysis, mappingHash } }, user);
    return { revision: saved.id };
  }

  return { list, read, save, saveLanguages, saveVocabulary, submit };
}
