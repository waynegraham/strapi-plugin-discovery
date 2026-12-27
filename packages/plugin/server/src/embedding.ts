import { X509Certificate } from 'node:crypto';
import { request } from 'node:https';
import { isIP, isIPv4 } from 'node:net';
import type { Core } from '@strapi/strapi';
import { z } from 'zod';
import { workPassage, type LocalizedWork } from './projection/embedding';
import { batchLimit, byteLimit, decode, fingerprint, model, queryText, type Prepared } from './search-core/embeddings';

function privateAddress(ip: string) {
  return isIPv4(ip) && (ip === '127.0.0.1' || /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(ip));
}
export const embeddingOptions = z.strictObject({
  origin: z.string().max(300).refine(value => {
    if (!URL.canParse(value)) return false;
    const url = new URL(value);
    return url.origin === value && url.protocol === 'https:' && url.port !== '0' &&
      /^[a-z0-9.-]+$/.test(url.hostname);
  }),
  timeoutMs: z.int().min(100).max(10000).default(2500),
});

const binding = z.strictObject({
  ip: z.string().refine(privateAddress),
  token: z.string().regex(/^[A-Za-z0-9_-]{32,128}$/),
  ca: z.string().refine(pem => {
    try {
      return /^-----BEGIN CERTIFICATE-----[A-Za-z0-9+/=\r\n]+-----END CERTIFICATE-----\s*$/.test(pem)
        && new X509Certificate(pem).ca;
    } catch { return false; }
  }).optional(),
});

export function deployment(value: unknown) {
  if (value === undefined) return null;
  const config = embeddingOptions.safeParse(value);
  const secrets = binding.safeParse({
    ip: process.env.DISCOVERY_EMBEDDING_IP, token: process.env.DISCOVERY_EMBEDDING_TOKEN,
    ca: process.env.DISCOVERY_EMBEDDING_CA_PEM,
  });
  if (config.success && secrets.success && config.data.origin === process.env.DISCOVERY_EMBEDDING_ALLOWED_ORIGIN) {
    const url = new URL(config.data.origin);
    if (!isIP(url.hostname) || url.hostname === secrets.data.ip)
      return { url, timeout: config.data.timeoutMs, ...secrets.data };
  }
  throw new Error('Discovery requires an approved private embedding binding.');
}

// Dial the pinned address directly. TLS verifies the approved name. No DNS,
// redirects, proxy discovery, shared agent, retry or alternate destination.
function send(config: NonNullable<ReturnType<typeof deployment>>, body: string) {
  const { url, ip, token, ca, timeout } = config;
  return new Promise<unknown>((resolve, reject) => {
    const fail = () => reject(new Error('Embedding unavailable'));
    const req = request({
      method: 'POST', hostname: ip, port: url.port || 443, path: '/v1/embed', agent: false,
      servername: isIP(url.hostname) ? '' : url.hostname, ca, rejectUnauthorized: true, minVersion: 'TLSv1.2',
      headers: { host: url.host, authorization: 'Bearer ' + token,
        'content-type': 'application/json', 'content-length': Buffer.byteLength(body) },
    }, res => {
      res.on('error', fail);
      if (res.statusCode !== 200 || res.headers['content-encoding'] ||
        res.headers['content-type']?.split(';')[0] !== 'application/json') {
        res.destroy();
        return fail();
      }
      const chunks: Buffer[] = [];
      let size = 0;
      res.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > byteLimit) { res.destroy(); return fail(); }
        chunks.push(chunk);
      });
      res.on('end', () => {
        if (!res.complete) return fail();
        try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
        catch { fail(); }
      });
    });
    const timer = setTimeout(() => { req.destroy(); fail(); }, timeout);
    req.on('close', () => clearTimeout(timer));
    req.on('error', fail);
    req.end(body);
  });
}

export function embedding({ strapi }: { strapi: Core.Strapi }) {
  const config = deployment(strapi.plugin('discovery').config('embedding'));
  let pending = 0;
  async function embed(inputs: Prepared[]) {
    if (!config || pending >= 2) throw new Error('Embedding unavailable');
    const body = JSON.stringify({ fingerprint, items: inputs.map(({ kind, text }) => ({ kind, text })) });
    if (Buffer.byteLength(body) > byteLimit) throw new Error('Embedding batch too large');
    pending++;
    try {
      return decode(await send(config, body), inputs);
    } catch {
      throw new Error('Embedding unavailable');
    } finally { pending--; }
  }
  return {
    model, fingerprint, enabled: () => !!config, queryText, workPassage,
    async query(text: string) { return (await embed([queryText(text)]))[0]; },
    async passages(works: LocalizedWork[]) {
      if (!Array.isArray(works) || !works.length || works.length > batchLimit) throw new Error('Invalid embedding batch');
      return embed(works.map(workPassage));
    },
  };
}
