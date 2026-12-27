// Explicit operator action only. The runtime has no download path.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { link, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import manifest from '../inference/model.json' with { type: 'json' };

if (manifest.model !== 'intfloat/multilingual-e5-base' || !/^[0-9a-f]{40}$/.test(manifest.revision))
  throw new Error('Unknown E5 artifact source');
const root = '.tools/e5-' + manifest.revision.slice(0, 8);
await mkdir(root, { recursive: true });
async function verify(path, expected) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  if (hash.digest('hex') !== expected) throw new Error('Artifact hash mismatch. Check the local directory and model pin.');
}
for (const [name, expected] of [['tokenizer.json', manifest.tokenizerSha256], ['model.onnx', manifest.modelSha256]]) {
  const target = join(root, name);
  try { await verify(target, expected); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const dir = await mkdtemp(join(root, 'download-'));
    try {
      const path = join(dir, name);
      execFileSync('curl', ['-q', '--proto', '=https', '--proto-redir', '=https', '--fail', '--location',
        '--silent', '--show-error', '--max-time', '900', '--output', path,
        'https://huggingface.co/' + manifest.model + '/resolve/' + manifest.revision + '/onnx/' + name],
      { stdio: 'inherit' });
      await verify(path, expected);
      await link(path, target); // Atomic publication without overwriting an existing file.
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
  console.log('Verified', target);
}
