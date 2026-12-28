import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';

// Capture both streams before forwarding anything to CI. Only synthetic
// credentials enter the child, even on a configured developer machine.
export function runWithCanaries(args) {
  const env = { ...process.env };
  delete env.DISCOVERY_CA_PEM;
  for (const key of Object.keys(env)) if (/^DISCOVERY_(EMBEDDING|PROFILE)_/.test(key)) delete env[key];
  env.DISCOVERY_EMBEDDING_TOKEN = randomUUID();
  const markers = [];
  markers.push(env.DISCOVERY_EMBEDDING_TOKEN);
  for (const purpose of ['READ', 'INDEX']) {
    const username = randomUUID();
    const password = randomUUID();
    env['DISCOVERY_' + purpose + '_USERNAME'] = username;
    env['DISCOVERY_' + purpose + '_PASSWORD'] = password;
    env['DISCOVERY_PROFILE_SANDBOX_' + purpose + '_USERNAME'] = username;
    env['DISCOVERY_PROFILE_SANDBOX_' + purpose + '_PASSWORD'] = password;
    markers.push(username, password, Buffer.from(username + ':' + password).toString('base64'));
  }
  const check = data => {
    for (const marker of markers)
      assert.ok(!data.includes(marker), 'Discovery credential appeared in output');
  };
  const result = spawnSync(process.execPath, args, { env, maxBuffer: 16 * 1024 * 1024, timeout: 240_000 });
  if (result.error) throw result.error;
  check(result.stdout);
  check(result.stderr);
  if (result.status !== 0) {
    process.stderr.write(result.stdout);
    process.stderr.write(result.stderr);
    throw new Error('Credential isolation check failed');
  }
  return check;
}
