import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { runWithCanaries } from './canaries.mjs';

const check = runWithCanaries([process.env.npm_execpath, 'run', 'build']);
for (const root of ['packages/plugin/dist/admin', 'packages/plugin/dist/_chunks', 'examples/strapi/build']) {
  const files = readdirSync(root, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile());
  assert.ok(files.some(file => file.name.endsWith('.js')), 'Missing compiled admin JavaScript');
  for (const file of files) {
    const bytes = readFileSync(join(file.parentPath, file.name));
    check(bytes);
    assert.ok(!/DISCOVERY_(READ|INDEX)_(USERNAME|PASSWORD)|DISCOVERY_CA_PEM|DISCOVERY_PROFILE_|DISCOVERY_EMBEDDING_/.test(bytes.toString('utf8')),
      'Server settings were bundled into the admin');
  }
  console.log('Verified build logs and', files.length, 'admin files under', root);
}
