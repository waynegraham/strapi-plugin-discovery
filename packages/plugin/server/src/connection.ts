import { facetSources } from './projection/facet-sources';
import { X509Certificate } from 'node:crypto';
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

const settings = z.strictObject({
  embedding: embeddingOptions.optional(),
  sync: syncTarget.optional(),
  facetSources: facetSources.optional(),
  endpoint: z.string().refine(isOrigin).optional(),
  requestTimeoutMs: z.number().int().min(100).max(30_000).default(2500),
});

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
  const { endpoint, requestTimeoutMs } = config.data;
  // A local harness never receives deployment credentials, even when inherited
  // from a developer shell. Keep secrets out of Strapi's config/debug dumps.
  const tls = endpoint?.startsWith('https://');
  const secrets = credentials.safeParse(tls ? {
    read: account('DISCOVERY_READ'),
    indexing: account('DISCOVERY_INDEX'),
    ca: process.env.DISCOVERY_CA_PEM,
  } : {});
  if (!secrets.success) throw new Error('Discovery requires valid TLS settings and separate identities.');
  return { endpoint, requestTimeoutMs, embedding: config.data.embedding, tls, ...secrets.data };
}

export function validate(input: unknown) {
  embeddingDeployment(deployment(input).embedding);
}

export function connection({ strapi }: { strapi: Core.Strapi }) {
  const config = deployment(strapi.plugin('discovery').config([]) ?? {});
  const clients = new Map<'read' | 'indexing', Client>();

  function clientFor(purpose: 'read' | 'indexing') {
    const { endpoint, requestTimeoutMs, tls, ca } = config;
    const auth = config[purpose];
    if (!endpoint || (tls && !auth)) return null;
    let client = clients.get(purpose);
    if (!client) {
      client = new Client({
        node: endpoint, auth, requestTimeout: requestTimeoutMs, maxRetries: 0,
        ssl: tls ? { rejectUnauthorized: true, minVersion: 'TLSv1.2', ca } : undefined,
      });
      clients.set(purpose, client);
    }
    return client;
  }

  async function probe(purpose: 'read' | 'indexing'): Promise<Status> {
    try {
      const client = clientFor(purpose);
      if (!client) return 'unconfigured';
      const { statusCode, body } = await client.ping();
      return statusCode === 200 && body === true ? 'connected' : 'unavailable';
    } catch {
      // Transport exceptions can contain authorization headers and hostnames.
      return 'unavailable';
    }
  }

  return {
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
