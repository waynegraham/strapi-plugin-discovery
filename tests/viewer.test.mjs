import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { prepareViewer, seedViewer, viewerRecords } from '../scripts/platform-viewer.mjs';
import { onViewerStop, stopViewer } from '../scripts/viewer-control.mjs';

test('the persistent viewer adds draft term groups without changing the Work publication model', t => {
  const root = mkdtempSync(join(tmpdir(), 'discovery-host-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  prepareViewer(root, false);
  const schema = path => JSON.parse(readFileSync(join(root, 'src', path), 'utf8'));
  const collection = type => schema(`api/${type}/content-types/${type}/schema.json`);
  assert.equal(collection('work').options.draftAndPublish, false);
  const group = collection('search-term-group');
  assert.equal(group.options.draftAndPublish, true);
  assert.equal(group.attributes.terms.component, 'search.term');
  assert.equal(group.attributes.terms.repeatable, true);
  assert.equal(schema('components/search/term.json').attributes.text.maxLength, 160);
});

test('platform stop waits for the viewer to close and tolerates a second stop', async t => {
  const root = mkdtempSync(join(tmpdir(), 'discovery-viewer-'));
  const server = createServer().listen(0, '127.0.0.1');
  t.after(() => {
    if (server.listening) server.close();
    rmSync(root, { recursive: true });
  });
  await once(server, 'listening');
  const { port } = server.address();
  onViewerStop(root, () => server.close());
  await stopViewer(root, port);
  assert.equal(server.listening, false);
  await stopViewer(root, port);
});

test('viewer deduplicates linked documents and preserves paired agent roles and Arabic labels', () => {
  const agent = { kind: 'agent', documentId: 'one', labelEn: 'Artist' };
  const material = { kind: 'material', documentId: 'one', labelEn: 'Ink' };
  const { works, related } = viewerRecords([
    { documentId: 'a', relations: [
      { ...agent, labelAr: 'فنان', roleId: 'role1', roleEn: 'Writer' },
      { ...agent, roleId: 'role2', roleEn: 'Editor' },
      material, material, { kind: 'gallery', documentId: 'two' },
    ] },
    { documentId: 'b', relations: [agent, material] },
  ]);
  assert.equal(related.length, 5);
  assert.equal(related.find(r => r.type === 'api::agent.agent').data.labelAr, 'فنان');
  assert.deepEqual(works[0].agentCredits, [{ agent: 'one', role: 'role1' }, { agent: 'one', role: 'role2' }]);
  assert.deepEqual(works[1].agentCredits, [{ agent: 'one', role: null }]);
  assert.deepEqual(works[0].materials, ['one']);
  assert.equal(works[0].gallery, 'two');
  assert.throws(() => viewerRecords([{ relations: [
    { kind: 'gallery', documentId: '1' }, { kind: 'gallery', documentId: '2' },
  ] }]), /multiple gallery/);
});

test('reopening a viewer preserves local edits and refuses another source', async () => {
  const app = {
    store: () => ({ get: async () => 'original' }),
    db: { query: () => ({ count: async () => 1 }) },
  };
  await seedViewer(app, 'original', assert.fail);
  await assert.rejects(seedViewer(app, 'different', assert.fail), /another restore/);
});
