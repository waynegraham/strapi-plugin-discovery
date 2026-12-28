import { facetSources } from './projection/facet-sources';
import { namespace } from './search-core/work-template';
import { createHash, X509Certificate } from 'node:crypto';
import { Client } from '@opensearch-project/opensearch';
import type { Core } from '@strapi/strapi';
import { z } from 'zod';
import { syncTarget } from './sync/contract';
import { deployment as embeddingDeployment, embeddingOptions } from './embedding';

type Status = 'connected' | 'unavailable' | 'unconfigured';

function isOrigin(value: string) {
  // Reject non-canonical input before URL parsing can discard userinfo or normalize paths.
  if (!/^https?:\/\/[^/?#@\\\s]+\/?$/.test(value) || !URL.canParse(value)) return false;
  const url = new URL(value);
  if (url.port === '0' || url.origin !== value.replace(/\/$/, '')) return false;
  return url.protocol === 'https:' || (url.hostname === '127.0.0.1' && !!url.port);
}

export const profileId = z.string().regex(/^[a-z][a-z0-9]{0,30}$/);
const origin = z.string().refine(isOrigin);
const profiles = z.array(z.strictObject({
  id: profileId, endpoint: origin.refine(value => value.startsWith('https://')),
})).min(1).max(12).refine(items => new Set(items.map(item => item.id)).size === items.length);

const rankingSources = z.strictObject({
  origin: z.boolean().optional(),
  creatorRoles: z.array(z.string().min(1).max(100).refine(s => s.trim() === s && !/[*?<>\p{Cc}\p{Cf}]/u.test(s)))
    .max(32).refine(roles => new Set(roles.map(s => s.toLowerCase())).size === roles.length).optional(),
});

const settings = z.strictObject({
  embedding: embeddingOptions.optional(),
  sync: syncTarget.optional(),
  facetSources: facetSources.optional(),
  rankingSources: rankingSources.optional(),
  endpoint: origin.optional(),
  connections: profiles.optional(),
  setupPrefix: namespace.optional(),
  requestTimeoutMs: z.number().int().min(100).max(30_000).default(2500),
}).refine(({ endpoint, connections, setupPrefix, sync }) =>
  !(connections && endpoint) && !(setupPrefix && sync)
  && (!connections || !!(setupPrefix || sync)) && (!setupPrefix || !!(connections || endpoint)));

const identity = z.strictObject({
  username: z.string().min(1).refine(s => s.trim() === s && !/[:\r\n]/.test(s)),
  password: z.string().min(1).refine(s => !!s.trim() && !/[\r\n]/.test(s)),
});

const credentials = z.strictObject({
  read: identity.optional(),
  indexing: identity.optional(),
  ca: z.string().refine(value => {
    try {
      return /^-----BEGIN CERTIFICATE-----[A-Za-z0-9+/=\r\n]+-----END CERTIFICATE-----\s*$/.test(value)
        && new X509Certificate(value).ca;
    } catch { return false; }
  }).optional(),
}).refine(({ read, indexing }) => !read || !indexing || read.username !== indexing.username);

function account(prefix: string) {
  const username = process.env[prefix + '_USERNAME'];
  const password = process.env[prefix + '_PASSWORD'];
  return username === undefined && password === undefined ? undefined : { username, password };
}

function deployment(input: unknown) {
  const config = settings.safeParse(input);
  if (!config.success) throw new Error('Discovery requires a valid origin and timeout policy.');
  const { endpoint, connections } = config.data;
  const targets = new Map((connections ?? (endpoint ? [{ id: 'default', endpoint }] : []))
    .map(({ id, endpoint }) => [id, credentialsFor(endpoint, connections ? 'DISCOVERY_PROFILE_' + id.toUpperCase() : 'DISCOVERY')]));
  return { ...config.data, targets };
}

function credentialsFor(endpoint: string, prefix: string) {
  // A local harness never receives deployment credentials, even when inherited
  // from a developer shell. Keep secrets out of Strapi's config/debug dumps.
  const tls = endpoint?.startsWith('https://');
  const secrets = credentials.safeParse(tls ? {
    read: account(prefix + '_READ'),
    indexing: account(prefix + '_INDEX'),
    ca: process.env[prefix + '_CA_PEM'],
  } : {});
  if (!secrets.success) throw new Error('Discovery requires valid TLS settings and separate identities.');
  return { endpoint, tls, ...secrets.data };
}

export function validate(input: unknown) {
  embeddingDeployment(deployment(input).embedding);
}

export function connection({ strapi }: { strapi: Core.Strapi }) {
  const config = deployment(strapi.plugin('discovery').config([]) ?? {});
  const clients = new Map<string, Client>();
  const prefix = config.setupPrefix ?? config.sync?.prefix;
  let active: string | null = config.endpoint ? 'default' : null;
  const binding = z.strictObject({
    id: profileId, fingerprint: z.hash('sha256'), actor: z.string().regex(/^admin:[0-9]+$/), at: z.iso.datetime(),
  });
  const store = () => strapi.store({ type: 'plugin', name: 'discovery', key: 'connection-' + prefix });
  const fingerprint = (id: string) => createHash('sha256')
    .update(JSON.stringify([prefix, id, config.targets.get(id)?.endpoint])).digest('hex');

  async function initialize() {
    if (!config.connections) return;
    const raw = await store().get({});
    if (raw === null && !config.sync && !active) return;
    const entry = binding.safeParse(raw);
    if (!entry.success || !config.targets.has(entry.data.id) || entry.data.fingerprint !== fingerprint(entry.data.id)
        || (active && active !== entry.data.id))
      throw new Error('Missing or changed Discovery connection binding.');
    active = entry.data.id;
  }

  // Only bind a new namespace. Never repoint an existing stream or reload live clients.
  async function bind(id: string, actor: string) {
    if (!config.setupPrefix || !config.targets.has(id)) return false;
    if (!config.connections) return active === id;
    const saved = await strapi.db.transaction(async ({ trx }) => {
      await trx.raw("select pg_advisory_xact_lock(hashtext('discovery_sync.v1'))");
      const current = await store().get({});
      if (current !== null) {
        const entry = binding.parse(current);
        return entry.id === id && entry.fingerprint === fingerprint(id);
      }
      if (active || (await trx.raw("select to_regclass('discovery_sync.releases') as name")).rows[0].name &&
          await trx('discovery_sync.releases').where({ prefix }).first()) return false;
      const value = binding.parse({ id, actor, at: new Date().toISOString(), fingerprint: fingerprint(id) });
      await store().set({ value });
      return true;
    });
    if (saved) active = id;
    return saved;
  }

  function clientFor(purpose: 'read' | 'indexing', id = active) {
    const target = id && config.targets.get(id);
    if (!target) return null;
    const { endpoint, tls, ca } = target;
    const auth = target[purpose];
    if (tls && !auth) return null;
    const key = id + ':' + purpose;
    let client = clients.get(key);
    if (!client) {
      client = new Client({
        node: endpoint, auth, requestTimeout: config.requestTimeoutMs, maxRetries: 0,
        ssl: tls ? { rejectUnauthorized: true, minVersion: 'TLSv1.2', ca } : undefined,
      });
      clients.set(key, client);
    }
    return client;
  }

  async function probe(purpose: 'read' | 'indexing', id = active): Promise<Status> {
    try {
      const client = clientFor(purpose, id);
      if (!client) return 'unconfigured';
      const { statusCode, body } = await client.ping();
      return statusCode === 200 && body === true ? 'connected' : 'unavailable';
    } catch {
      // Transport exceptions can contain authorization headers and hostnames.
      return 'unavailable';
    }
  }

  return {
    initialize, bind,
    profiles: () => ({ active, ids: [...config.targets.keys()], timeoutMs: config.requestTimeoutMs }),
    async check(id: string) {
      const [read, indexing] = await Promise.all([probe('read', id), probe('indexing', id)]);
      let version: string | null = null;
      if (read === 'connected') {
        try {
          const response = await clientFor('read', id)?.info();
          const info = z.object({ distribution: z.literal('opensearch'), number: z.string().regex(/^\d{1,3}\.\d{1,3}\.\d{1,3}$/) })
            .safeParse(response?.body.version);
          if (info.success) version = info.data.number;
        } catch { /* Some readers can ping but cannot access cluster metadata. */ }
      }
      return { read, indexing, version };
    },
    setupClients: (id: string) => {
      if (!config.setupPrefix || active || !config.targets.has(id)) throw new Error('Setup unavailable');
      return { reader: clientFor('read', id), indexer: clientFor('indexing', id) };
    },
    readClient: () => clientFor('read'),
    indexingClient: () => clientFor('indexing'),
    status: () => probe('read'),
    indexingStatus: () => probe('indexing'),
    async close() {
      await Promise.all([...clients.values()].map(client => client.close()));
      clients.clear();
    },
  };
}
