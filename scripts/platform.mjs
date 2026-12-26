import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { z } from 'zod';
import { archiveAt, inspectCatalog, platformStack, restore } from './platform-db.mjs';
import { localKeys } from './local-keys.mjs';
import { stopViewer } from './viewer-control.mjs';

const [mode, folder, ...extra] = process.argv.slice(2);
const stateFile = '.local/platform.json';
if (process.env.CI) throw new Error('Use the disposable harness in CI');
if (mode === 'restore' && folder && !extra.length) {
  if (existsSync(stateFile)) throw new Error('A local platform restore already exists. Use platform:check.');
  const { data, hash } = archiveAt(folder);
  const project = 'discovery-platform-' + randomBytes(8).toString('hex');
  console.log('Verified archive. New local project:', project);
  const stack = platformStack(project);
  restore(stack, data);
  console.log(inspectCatalog(stack));
  mkdirSync('.local', { recursive: true, mode: 0o700 });
  writeFileSync(stateFile, JSON.stringify({ project, hash }), { flag: 'wx', mode: 0o600 });
} else if (['check', 'stop', 'reindex', 'start', 'import'].includes(mode) && !folder) {
  if (!existsSync(stateFile)) throw new Error('Run npm run platform:restore -- data/<folder> first');
  const { project, hash } = z.object({
    project: z.string().regex(/^discovery-platform-[a-f0-9]{16}$/), hash: z.string().regex(/^[a-f0-9]{64}$/),
  }).parse(JSON.parse(readFileSync(stateFile, 'utf8')));
  const viewer = mode === 'start' || mode === 'import';
  if (viewer) Object.assign(process.env, localKeys('.local/' + project + '.json'));
  const stack = platformStack(project);
  if (mode === 'stop') {
    await stopViewer('.local/' + project);
    stack.compose('--profile', 'viewer', 'stop');
  } else {
    stack.compose('up', '-d', '--no-recreate', '--wait', 'postgres');
    const report = inspectCatalog(stack);
    console.log(report);
    const { indexCatalog, checkIndex } = await import('./platform-index.mjs');
    if (viewer) {
      const { runViewer } = await import('./platform-viewer.mjs');
      await runViewer(stack, project, hash, report.publishedWorks, mode === 'start');
    } else if (mode === 'reindex') await indexCatalog(stack, report.publishedWorks);
    else await checkIndex(stack, report.publishedWorks);
  }
} else throw new Error('Expected restore data/<folder>, check, import, start, reindex or stop');
