import { isDeepStrictEqual as equal } from 'node:util';
import type { Client } from '@opensearch-project/opensearch';
import type { Core } from '@strapi/strapi';
import { z } from 'zod';
import type { connection as createConnection } from './connection';
import { workTemplate } from './search-core/work-template';
import { syncTarget } from './sync/contract';
import { destination, releases } from './sync/release';
import type { Sql } from './sync/state';

type State = 'empty' | 'ready' | 'conflict' | 'unavailable';
type Result = { state: State };
class Conflict extends Error {}

function requireMatch(matches: boolean) {
  if (!matches) throw new Conflict();
}

function success<T>({ statusCode, body }: { statusCode: number | null; body: T }) {
  if (statusCode !== 200) throw new Error('Unexpected response');
  return body;
}

function initial(prefix: string) {
  const request = workTemplate(prefix);
  const stream = request.name + '-g1';
  const catalog = { prefix, stream, name: request.name, mappingHash: request.body._meta.mappingHash };
  return { prefix, request, ...destination(catalog, 'g1') };
}
type Target = ReturnType<typeof initial>;

// A database-only restore must follow D25, even if the whole cluster is empty.
// Serialize against the synchronization migration and other first-time setup.
async function checkDatabase(trx: Sql, { prefix, request }: Target) {
  const result = await trx.raw(`
    select pg_try_advisory_xact_lock(hashtext('discovery_sync.v1')) as held,
      to_regclass('discovery_sync.releases') is not null as releases,
      to_regclass('discovery_sync.state') is not null as state,
      to_regclass('discovery_sync.events') is not null as events`);
  const tables = z.object({
    held: z.literal(true), releases: z.boolean(), state: z.boolean(), events: z.boolean(),
  }).parse(result.rows[0]);
  if (tables.releases) requireMatch(!await trx(releases).where({ prefix }).first('stream'));
  // D06/D07 installations can predate the release table.
  for (const table of ['state', 'events'] as const)
    if (tables[table]) requireMatch(!await trx('discovery_sync.' + table)
      .where('generation', 'like', request.name + '-%').first('generation'));
}

const namespace = z.strictObject({
  indices: z.array(z.unknown()), aliases: z.array(z.unknown()), data_streams: z.array(z.unknown()),
});
const templates = z.strictObject({
  index_templates: z.array(z.strictObject({ name: z.string(), index_template: z.record(z.string(), z.unknown()) })),
});
const invalidTemplate = z.object({ error: z.object({ type: z.literal('illegal_argument_exception') }) });

// The only wildcard requests inventory namespace metadata. Never search,
// write, remove, or change an alias using a pattern.
async function inventory(client: Client, { prefix, index, alias, request }: Target) {
  const pattern = prefix + '-*';
  const found = namespace.parse(success(await client.indices.resolveIndex({
    name: [prefix, pattern], expand_wildcards: 'all',
  })));
  const exists = !!(found.indices.length || found.aliases.length || found.data_streams.length);
  if (exists) requireMatch(equal(found, {
    indices: [{ name: index, attributes: ['open'], aliases: [alias] }],
    aliases: [{ name: alias, indices: [index] }], data_streams: [],
  }));

  const response = await client.indices.getIndexTemplate({ name: pattern }, { ignore: [404] });
  const list = templates.parse(response.body).index_templates;
  // An unmatched wildcard returns HTTP 404 with an explicit empty list.
  // Never infer absence from an arbitrary 404, proxy page, or transport error.
  if (response.statusCode !== (list.length ? 200 : 404)) throw new Error('Unknown template state');
  const installed = list.length > 0;
  requireMatch(!exists || installed);
  const { template, ...header } = request.body;
  // OpenSearch wraps settings in "index" and can materialize empty defaults.
  const settings = { index: template.settings };
  if (installed) {
    const [entry] = list;
    requireMatch(list.length === 1 && entry.name === request.name && equal(
      { priority: 0, composed_of: [], ...entry.index_template },
      { priority: 0, composed_of: [], ...header, template: { settings, mappings: template.mappings } },
    ));
  }

  // Read-only simulation detects templates with overlapping patterns under
  // other names and returns the engine's canonical concrete mapping.
  const simulation = await client.indices.simulateIndexTemplate({
    name: index, ...(!installed && { body: request.body }),
  }, { ignore: [400] });
  // Equal-priority overlaps reject the candidate before simulation returns a list.
  if (simulation.statusCode === 400 && invalidTemplate.safeParse(simulation.body).success) throw new Conflict();
  const effective = success(simulation);
  const mappings = effective.template?.mappings;
  requireMatch(equal(effective.overlapping, []) && equal(effective.template?.aliases, {}) &&
    equal(effective.template?.settings, settings) && equal(mappings?._meta, header._meta));
  return { installed, exists, mappings };
}

const indexSettings = z.object({ settings: z.object({ index: z.looseObject({
  number_of_shards: z.string().regex(/^[1-9][0-9]*$/).transform(Number), uuid: z.string().min(1),
}) }) });
const stats = z.object({
  _shards: z.object({ failed: z.literal(0) }),
  indices: z.record(z.string(), z.object({
    uuid: z.string(), shards: z.record(z.string(), z.array(z.object({
      routing: z.object({ primary: z.boolean() }), seq_no: z.object({ max_seq_no: z.number() }),
    }))),
  })),
});
const count = z.object({
  count: z.int().nonnegative(),
  _shards: z.object({ total: z.int().positive(), successful: z.int(), failed: z.literal(0) }),
});

async function verify(indexer: Client, reader: Client, target: Target, mappings: unknown) {
  const { index, alias, request } = target;
  const indices = success(await indexer.indices.get({ index }));
  const current = indices[index];
  requireMatch(equal(Object.keys(indices), [index]) && equal(current.aliases, { [alias]: {} }) &&
    equal(current.mappings, mappings));
  const settings = indexSettings.parse(current).settings.index;
  requireMatch(equal(settings.analysis, request.body.template.settings.analysis) &&
    (settings.codec ?? 'default') === 'default' && !settings.blocks && !settings.default_pipeline &&
    !settings.final_pipeline && (settings.knn ?? 'false') === 'false');
  const visible = success(await reader.indices.getMapping({ index: alias }));
  requireMatch(equal(visible, { [index]: { mappings } }));
  for (const [client, name] of [[reader, alias], [indexer, index]] as const) {
    const result = count.parse(success(await client.count({ index: name })));
    if (result._shards.successful !== result._shards.total || result._shards.total !== settings.number_of_shards)
      throw new Error('Incomplete count');
    requireMatch(result.count === 0);
  }
  // A zero search count can hide unrefreshed writes and prior deletions.
  // Accept a retry only if every primary still has its initial sequence number.
  const result = stats.parse(success(await indexer.indices.stats({ index, metric: 'docs', level: 'shards',
    filter_path: ['_shards.failed', 'indices.*.uuid', 'indices.*.shards.*.routing.primary',
      'indices.*.shards.*.seq_no.max_seq_no'],
  })));
  const generation = result.indices[index];
  requireMatch(equal(Object.keys(result.indices), [index]) && generation.uuid === settings.uuid);
  const shards = Object.values(generation.shards);
  if (shards.length !== settings.number_of_shards) throw new Error('Incomplete inventory');
  for (const copies of shards) {
    const primary = copies.filter(copy => copy.routing.primary);
    if (primary.length !== 1) throw new Error('Missing primary');
    requireMatch(primary[0].seq_no.max_seq_no === -1);
  }
}

async function run(strapi: Core.Strapi, prefix: string, create: boolean, profile?: string): Promise<Result> {
  if (!syncTarget.safeParse({ prefix, generation: 'g1' }).success) return { state: 'conflict' };
  try {
    const connection = strapi.plugin('discovery').service<ReturnType<typeof createConnection>>('connection');
    const { reader, indexer } = !create && profile ? connection.setupClients(profile)
      : { reader: connection.readClient(), indexer: connection.indexingClient() };
    const db = strapi.db.connection;
    if (!reader || !indexer || db.client.dialect !== 'postgresql') return { state: 'unavailable' };
    const target = initial(prefix);
    const { request, index, alias } = target;
    return await db.transaction(async (trx): Promise<Result> => {
      await checkDatabase(trx, target);
      let current = await inventory(indexer, target);
      if (!current.exists && !create) return { state: 'empty' };
      if (!current.installed) {
        const installed = success(await indexer.indices.putIndexTemplate(request));
        if (installed.acknowledged !== true) return { state: 'unavailable' };
        current = await inventory(indexer, target);
        if (!current.installed) return { state: 'unavailable' };
      }
      if (!current.exists) {
        // Attach the alias atomically. Never repair a missing alias in place.
        const created = success(await indexer.indices.create({ index, body: { aliases: { [alias]: {} } } }));
        if (created.index !== index || created.acknowledged !== true || created.shards_acknowledged !== true)
          return { state: 'unavailable' };
        current = await inventory(indexer, target);
        if (!current.exists) return { state: 'unavailable' };
      }
      await verify(indexer, reader, target, current.mappings);
      return { state: 'ready' };
    });
  } catch (error) {
    // Engine errors can carry credentials, hostnames, or private diagnostics.
    return { state: error instanceof Conflict ? 'conflict' : 'unavailable' };
  }
}

export async function inspectNamespace(strapi: Core.Strapi, prefix: string, profile?: string) {
  return run(strapi, prefix, false, profile);
}

export async function provisionNamespace(strapi: Core.Strapi, prefix: string) {
  return run(strapi, prefix, true);
}

export function provisioning({ strapi }: { strapi: Core.Strapi }) {
  return {
    inspect: (prefix: string, profile?: string) => inspectNamespace(strapi, prefix, profile),
    provision: (prefix: string) => provisionNamespace(strapi, prefix),
  };
}
