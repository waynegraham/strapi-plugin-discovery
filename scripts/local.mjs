import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { z } from 'zod';
import { readSnapshot } from './snapshot.mts';
import { importWorks } from './library.mjs';

const [mode, ...args] = process.argv.slice(2);
if (!['import', 'start', 'stop', 'reindex'].includes(mode) ||
    (args.length && !(mode === 'import' && args.length === 1 && args[0] === '--dry-run')))
  throw new Error('Only import:snapshot accepts --dry-run');

if (process.env.CI) throw new Error('The private library is only available for local development');
const works = mode === 'import' ? readSnapshot(resolve('data')) : null;
if (works) console.log('Verified published Works:', works.length, 'with Arabic:', works.filter(w => w.titleAr).length);
if (args.includes('--dry-run')) process.exit(0);

const dockerHost = process.env.DOCKER_HOST || execFileSync('docker', [
  'context', 'inspect', '--format', '{{.Endpoints.docker.Host}}',
], { encoding: 'utf8' }).trim();
if (!/^(unix|npipe):\/\//.test(dockerHost) || (process.env.DOCKER_HOST && process.env.DOCKER_CONTEXT))
  throw new Error('Select a local Docker socket or named pipe for the private library');

// Generate once per checkout. The database and engine live in dedicated named volumes.
const stateFile = '.local/library.json';
const secret = () => randomBytes(32).toString('hex');
const key = z.string().regex(/^[a-f0-9]{64}$/);
const schema = z.strictObject({
  DISCOVERY_TEST_PASSWORD: key, ADMIN_JWT_SECRET: key, API_TOKEN_SALT: key,
  TRANSFER_TOKEN_SALT: key, ENCRYPTION_KEY: key, APP_KEYS: z.string().regex(/^[a-f0-9]{64},[a-f0-9]{64}$/),
});
if (!existsSync(stateFile)) {
  if (mode !== 'import') throw new Error('Run npm run import:snapshot first');
  mkdirSync('.local', { recursive: true, mode: 0o700 });
  const keys = Object.fromEntries(Object.keys(schema.shape).map(k => [k, secret()]));
  keys.APP_KEYS += ',' + secret();
  writeFileSync(stateFile, JSON.stringify(keys), { mode: 0o600, flag: 'wx' });
}
const settings = schema.safeParse(JSON.parse(readFileSync(stateFile, 'utf8')));
if (!settings.success) throw new Error('Invalid local library settings');
Object.assign(process.env, settings.data, { DISCOVERY_ENGINE_VERSION: '3.9.0' });
const project = 'discovery-library-' + createHash('sha256').update(settings.data.API_TOKEN_SALT).digest('hex').slice(0, 12);
const compose = (...params) => execFileSync('docker', [
  'compose', '-p', project, '-f', 'compose.yaml', '-f', 'compose.local.yaml', ...params,
], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
if (mode === 'stop') {
  compose('stop');
  process.exit(0);
}
compose('up', '-d', '--wait', '--wait-timeout', '200');
function localPort(service, port) {
  const address = compose('port', service, port).trim();
  const match = /^127\.0\.0\.1:(\d+)$/.exec(address);
  if (!match) throw new Error('Expected a loopback port from Compose');
  return match[1];
}
Object.assign(process.env, {
  NODE_ENV: 'production', STRAPI_TELEMETRY_DISABLED: 'true',
  DISCOVERY_PORT: '1338', DISCOVERY_PG_PORT: localPort('postgres', '5432'),
  DISCOVERY_TEST_ENDPOINT: 'http://127.0.0.1:' + localPort('opensearch', '9200'),
});
process.chdir('examples/strapi');
const { createStrapi } = createRequire(import.meta.url)('@strapi/strapi');
const app = createStrapi();
if (mode === 'start') {
  await app.start();
} else {
  try {
    await app.load();
    if (works) {
      const created = await importWorks(app, works);
      console.log('Created:', created, 'unchanged:', works.length - created);
    } else {
      const { reindex } = await import('./reindex.mjs');
      const result = await reindex(app, process.env.DISCOVERY_TEST_ENDPOINT, 'discovery-library-works');
      console.log('Indexed and verified published Works:', result.count);
    }
  } finally {
    await app.destroy();
  }
}
