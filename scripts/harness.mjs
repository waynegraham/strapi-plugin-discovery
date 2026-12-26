import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { resolve } from 'node:path';

const mode = process.argv[2];
if (!['test', 'browser', 'start', 'worker', 'compat'].includes(mode)) throw new Error('Unknown harness mode');
const compat = mode === 'compat';
let cwd = 'examples/strapi';
if (compat) {
  const { compatibilityHost } = await import('../tests/compat/host.mjs');
  cwd = compatibilityHost(...process.argv.slice(3));
}
if (mode === 'start') console.log('This example starts empty. Use npm run platform:start for the restored catalog on port 1339.');
const secret = () => randomBytes(32).toString('hex');
const project = 'discovery-' + secret().slice(0, 16);
const version = process.env.DISCOVERY_ENGINE_VERSION ?? '3.9.0';
if (!['3.9.0', '3.10.1'].includes(version)) throw new Error('Unsupported test engine');

const compose = (...args) => execFileSync('docker', [
  'compose', '--project-name', project, '--file', 'compose.yaml', ...args,
], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
const port = (service, internal) => {
  const address = compose('port', service, internal).trim();
  const match = /^127\.0\.0\.1:(\d+)$/.exec(address);
  if (!match) throw new Error('Expected a loopback port from Compose');
  return match[1];
};

process.env.DISCOVERY_TEST_PASSWORD = secret();
console.log('Starting disposable Compose project', project, 'with OpenSearch', version);
try {
  compose('up', '-d', '--wait', '--wait-timeout', '200');
  const env = {
    ...process.env,
    NODE_ENV: 'production',
    STRAPI_TELEMETRY_DISABLED: 'true',
    APP_KEYS: [secret(), secret()].join(','),
    ADMIN_JWT_SECRET: secret(),
    API_TOKEN_SALT: secret(),
    TRANSFER_TOKEN_SALT: secret(),
    ENCRYPTION_KEY: secret(),
    DISCOVERY_PG_PORT: port('postgres', '5432'),
    DISCOVERY_PORT: mode === 'start' ? '1337' : '0',
    DISCOVERY_TEST_ENDPOINT: 'http://127.0.0.1:' + port('opensearch', '9200'),
    DISCOVERY_TEST_INDEX: project + '-smoke',
    DISCOVERY_TEST_SYNC: mode === 'worker' || mode === 'start' ? '1' : '0',
    DISCOVERY_ENGINE_VERSION: version,
  };
  const entry = compat ? 'tests/compat/run.mjs' : 'scripts/host.mjs';
  const child = spawn(process.execPath, [resolve(entry), mode], {
    env, cwd, stdio: 'inherit',
  });
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => child.kill(signal));
  const [code] = await once(child, 'exit');
  process.exitCode = code ?? 1;
} finally {
  // Only the new, randomly named project's disposable volumes belong to this run.
  compose('down', '--volumes');
}
