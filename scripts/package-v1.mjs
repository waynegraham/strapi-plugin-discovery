// Local release candidate only. Never publish, upload, or include a host checkout.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const json = path => JSON.parse(readFileSync(path, 'utf8'));
const plugin = json('packages/plugin/package.json');
const worker = json('worker/package.json');
const version = plugin.version;
assert.match(version, /^1\.0\.0-rc\.[1-9][0-9]*$/);
assert.equal(worker.version, version);
assert.equal(worker.private, true);
assert.deepEqual(worker.dependencies, json('package.json').dependencies);
assert.equal(json('examples/strapi/package.json').dependencies[plugin.name], version);
const deps = json('package-lock.json').packages;
const locked = json('worker/package-lock.json').packages;
assert.equal(locked[''].version, version);
assert.deepEqual(locked[''].dependencies, worker.dependencies);
for (const [name, dep] of Object.entries(locked)) {
  if (!name) continue;
  assert.ok(dep.integrity && Object.entries(deps).some(([path, entry]) =>
    (path === name || path.endsWith('/' + name)) && entry.integrity === dep.integrity),
  'Worker dependency differs from tested installation: ' + name);
}

mkdirSync('test-results', { recursive: true });
const root = mkdtempSync('test-results/discovery-' + version + '-');
const [pack] = JSON.parse(execFileSync(process.execPath, [process.env.npm_execpath,
  'pack', '--ignore-scripts', '--json', '--pack-destination', resolve(root)],
{ cwd: 'packages/plugin', encoding: 'utf8' }));
assert.equal(pack.filename, plugin.name + '-' + version + '.tgz');
const paths = pack.files.map(file => file.path);
for (const path of paths)
  assert.match(path, /^(package\.json|dist\/(admin|server|_chunks)\/[\w-]+\.m?js)$/);
for (const entry of ['./strapi-admin', './strapi-server'])
  for (const format of ['require', 'import'])
    assert.ok(paths.includes(plugin.exports[entry][format].slice(2)), 'Missing ' + entry);

mkdirSync(join(root, 'worker'));
const files = [pack.filename];
for (const name of ['package.json', 'package-lock.json', 'index.mts', 'operations.mts', 'queue.mts']) {
  const path = 'worker/' + name;
  copyFileSync(path, join(root, path));
  files.push(path);
}
const sha256 = Object.fromEntries(files.map(name => [
  name, createHash('sha256').update(readFileSync(join(root, name))).digest('hex'),
]));
const manifest = { version, node: worker.engines.node, npm: worker.engines.npm,
  status: 'hold', productionBackend: 'postgresql', discoveryDefault: 'lexical', sha256 };
writeFileSync(join(root, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log('Local candidate', root, 'plugin SHA-256', sha256[pack.filename]);
