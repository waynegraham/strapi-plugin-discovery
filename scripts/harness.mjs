import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { prepareTermGroups } from './term-groups.mjs';
import { resolve } from 'node:path';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';

const mode = process.argv[2];
if (!['test', 'viewer', 'recovery', 'acceptance', 'browser', 'fusion', 'editor', 'start', 'worker', 'compat', 'pilot', 'benchmark'].includes(mode)) throw new Error('Unknown harness mode');
const pilot = mode === 'pilot';
const compat = mode === 'compat' || pilot;
if (pilot && !process.argv[3]) throw new Error('Expected a prepared platform host');
let cwd = 'examples/strapi';
if (mode === 'viewer') {
  const { prepareViewer } = await import('./platform-viewer.mjs');
  mkdirSync('.tmp', { recursive: true });
  cwd = mkdtempSync('.tmp/viewer-');
  prepareViewer(cwd, process.argv[3] === '--browser');
} else if (mode === 'benchmark') {
  cwd = '.';
} else if (compat) {
  const { compatibilityHost } = await import('../tests/compat/host.mjs');
  cwd = compatibilityHost(...process.argv.slice(3));
} else {
  // Give the disposable example real term relations without migrating the
  // persistent D01a database, which also uses examples/strapi.
  mkdirSync('.tmp', { recursive: true });
  const root = mkdtempSync('.tmp/example-');
  for (const path of ['src', 'config', 'package.json', 'favicon.png', ...(['start', 'browser', 'fusion', 'editor'].includes(mode) ? ['build'] : [])])
    cpSync(resolve(cwd, path), resolve(root, path), { recursive: true });
  mkdirSync(resolve(root, 'public/uploads'), { recursive: true });
  const file = resolve(root, 'src/api/work/content-types/work/schema.json');
  const work = JSON.parse(readFileSync(file, 'utf8'));
  // Deliberately stress both directions. The real platform requires titleEn.
  // Only this disposable fixture permits Arabic-only titles.
  if (mode === 'acceptance') work.attributes.titleEn.required = false;
  for (const [kind, link, label] of [['institution', 'institution', 'name'], ['theme', 'themes', 'label']]) {
    const directory = resolve(root, 'src/api', kind, 'content-types', kind);
    mkdirSync(directory, { recursive: true });
    writeFileSync(resolve(directory, 'schema.json'), JSON.stringify({
      kind: 'collectionType', collectionName: kind + 's', options: { draftAndPublish: true },
      info: { singularName: kind, pluralName: kind + 's', displayName: kind === 'theme' ? 'Theme' : 'Institution' },
      attributes: { [label + 'En']: { type: 'string' }, [label + 'Ar']: { type: 'string' } },
    }));
    work.attributes[link] = { type: 'relation', relation: kind === 'theme' ? 'manyToMany' : 'manyToOne',
      target: 'api::' + kind + '.' + kind };
  }
  // Model the platform's paired origin and per-credit role for the builder.
  for (const [kind, label] of [['agent', 'name'], ['agent-role', 'label']]) {
    const directory = resolve(root, 'src/api', kind, 'content-types', kind);
    mkdirSync(directory, { recursive: true });
    writeFileSync(resolve(directory, 'schema.json'), JSON.stringify({
      kind: 'collectionType', collectionName: kind.replace('-', '_') + 's', options: { draftAndPublish: true },
      info: { singularName: kind, pluralName: kind + 's', displayName: kind },
      attributes: { [label + 'En']: { type: 'string' }, [label + 'Ar']: { type: 'string' } },
    }));
  }
  mkdirSync(resolve(root, 'src/components/shared'), { recursive: true });
  writeFileSync(resolve(root, 'src/components/shared/agent-credit.json'), JSON.stringify({
    collectionName: 'components_shared_agent_credits', info: { displayName: 'Agent Credit' },
    attributes: { agent: { type: 'relation', relation: 'oneToOne', target: 'api::agent.agent' },
      agent_role: { type: 'relation', relation: 'oneToOne', target: 'api::agent-role.agent-role' } },
  }));
  Object.assign(work.attributes, { originEn: { type: 'text' }, originAr: { type: 'text' },
    agentCredits: { type: 'component', component: 'shared.agent-credit', repeatable: true } });
  writeFileSync(file, JSON.stringify(work));
  prepareTermGroups(root);
  cwd = root;
}
if (mode === 'start') console.log('This example starts empty. Use npm run platform:start for the restored catalog on port 1339.');
const secret = () => randomBytes(32).toString('hex');
const projectName = () => 'discovery-' + secret().slice(0, 16);
const source = projectName();
const version = process.env.DISCOVERY_ENGINE_VERSION ?? '3.9.0';
if (!['3.9.0', '3.10.1'].includes(version)) throw new Error('Unsupported test engine');

async function run(project, archive) {
  const base = ['compose', '--project-name', project, '--file', 'compose.yaml'];
  const compose = (...args) => execFileSync('docker', [...base, ...args],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
  // Keep the synthetic custom-format archive binary and in memory. Never
  // accept a database name, target, or backup file from the environment.
  const postgres = (args, input) => execFileSync('docker', [
    ...base, 'exec', '-T', 'postgres', ...args, '-U', 'discovery', '-d', 'discovery',
  ], { input, maxBuffer: 32 * 1024 * 1024 });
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
    if (archive) {
      postgres(['pg_restore', '--exit-on-error', '--single-transaction', '--no-owner', '--no-acl'], archive);
      console.log('D25 restored the archive in a new project');
    }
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
      DISCOVERY_TEST_INDEX: source + '-smoke',
      DISCOVERY_TEST_RANKING: ['test', 'fusion', 'editor', 'start', 'viewer', 'browser'].includes(mode) ||
        (mode === 'compat' && process.argv[3]) ? '1' : '0',
      DISCOVERY_TEST_SETUP: ['test', 'browser', 'editor'].includes(mode) ? '1' : '0',
      DISCOVERY_TEST_SYNC: ['worker', 'recovery', 'acceptance', 'start'].includes(mode) ? '1' : '0',
      DISCOVERY_ENGINE_VERSION: version,
      DISCOVERY_TEST_EMBEDDING_ENDPOINT: (mode === 'worker' || mode === 'acceptance') && process.argv[3] === '--vectors'
        ? process.env.DISCOVERY_TEST_EMBEDDING_ENDPOINT : undefined,
    };
    async function runChild(entry, ...args) {
      const child = spawn(process.execPath, [resolve(entry), ...args], { env, cwd, stdio: 'inherit' });
      const stop = signal => child.kill(signal);
      for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, stop);
      try {
        const [code] = await once(child, 'exit');
        return code ?? 1;
      } finally {
        for (const signal of ['SIGINT', 'SIGTERM']) process.off(signal, stop);
      }
    }
    if (mode === 'viewer') {
      for (const phase of ['legacy', 'first', 'restart', 'restore-legacy', 'analyzer']) {
        const code = await runChild('tests/viewer-editor.mjs', phase, ...process.argv.slice(3));
        if (code !== 0) throw new Error('Local editor failed during ' + phase);
      }
      return;
    }
    const entry = mode === 'recovery' ? 'tests/recovery.mjs' : pilot ? 'tests/compat/pilot.mjs' : mode === 'benchmark' ? 'scripts/benchmark.mjs' : compat ? 'tests/compat/run.mjs' : 'scripts/host.mjs';
    const code = await runChild(entry, archive ? 'restore' : mode);
    process.exitCode = code;
    if (code === 0 && mode === 'recovery' && !archive) {
      const dump = postgres(['pg_dump', '--format=custom']);
      if (dump.subarray(0, 5).toString() !== 'PGDMP') throw new Error('Invalid backup');
      console.log('D25 backed up', dump.length, 'bytes');
      return dump;
    }
  } finally {
    // Only the new, randomly named project's disposable volumes belong to this run.
    compose('down', '--volumes');
  }
}

const archive = await run(source);
if (archive) await run(projectName(), archive);
