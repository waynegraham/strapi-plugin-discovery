import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve, sep } from 'node:path';

const [checkout, ...extra] = process.argv.slice(2);
if (!checkout || extra.length) throw new Error('Expected npm run prepare:platform -- <platform checkout>');
const source = resolve(checkout, 'apps/strapi');
const json = file => JSON.parse(readFileSync(file, 'utf8'));
const manifest = json(join(source, 'package.json'));
assert.equal(manifest.name, '@almadar-platform/strapi');
const plugin = json('packages/plugin/package.json');
const lock = readFileSync(join(source, 'package-lock.json'));
const { packages } = JSON.parse(lock);
for (const [name, version] of Object.entries(plugin.dependencies))
  assert.equal(packages['node_modules/' + name]?.version, version, name + ' differs in platform lock');

mkdirSync('.tools', { recursive: true });
const root = mkdtempSync('.tools/d02-');
console.log('Isolated host:', root, 'lock SHA-256:', createHash('sha256').update(lock).digest('hex'));
const copy = file => cpSync(join(source, file), join(root, file));
copy('package.json');
copy('package-lock.json');
const npm = (cwd, ...args) => execFileSync(process.execPath, [process.env.npm_execpath, ...args],
  { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
npm(root, 'ci', '--no-audit', '--no-fund', '--ignore-scripts', '--prefer-offline');
assert.ok(readFileSync(join(root, 'package-lock.json')).equals(lock));

// Overlay only the packed distribution. Do not ask npm to resolve a different dependency tree.
const [archive] = JSON.parse(npm('packages/plugin', 'pack', '--ignore-scripts', '--json',
  '--pack-destination', resolve(root)));
const dest = join(root, 'node_modules', plugin.name);
mkdirSync(dest);
execFileSync('tar', ['-xzf', join(root, archive.filename), '--strip-components=1', '-C', dest]);
const hostRequire = createRequire(resolve(root, 'package.json'));
for (const entry of ['@strapi/strapi', plugin.name + '/strapi-server', plugin.name + '/strapi-admin'])
  assert.ok(hostRequire.resolve(entry).startsWith(resolve(root, 'node_modules') + sep));
delete manifest.strapi;
manifest.dependencies[plugin.name] = plugin.version;
writeFileSync(join(root, 'package.json'), JSON.stringify(manifest, null, 2));

// Only schemas and the pilot middleware are selected. Never copy .env, server
// configuration, uploads, boot scripts, migrations or connection settings.
for (const [folder, suffix] of [['api', 'schema.json'], ['components', '.json']]) {
  const dir = join('src', folder);
  const files = readdirSync(join(source, dir), { recursive: true }).filter(f => f.endsWith(suffix));
  for (const file of files) copy(join(dir, file));
  console.log(folder, 'schemas:', files.length);
}
// The map-browser component needs these models, without any Maps endpoints.
for (const type of ['map', 'poi', 'journey'])
  copy('src/plugins/maps/server/src/content-types/' + type + '/schema.json');
const ts = hostRequire('typescript');
mkdirSync(join(root, 'pilot'));
for (const path of ['work/content-types/work/validation', 'shared/authority-validation',
  'shared/public-identifiers', 'shared/revalidate', 'shared/revalidate-transport',
  'work/content-types/work/preview-field', 'iiif-image/content-types/iiif-image/identifier-field',
  'timeline-work/content-types/timeline-work/work-title-field',
  'timeline-work/content-types/timeline-work/work-image-field']) {
  const input = readFileSync(join(source, 'src/api', path + '.ts'), 'utf8');
  const result = ts.transpileModule(input, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  writeFileSync(join(root, 'pilot', path.split('/').at(-1) + '.js'), result.outputText);
}
console.log('Packed plugin:', archive.shasum, 'Next: npm run test:compat -- ' + root);
