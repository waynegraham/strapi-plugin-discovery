import { fork, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { createWorkIndex } from '../tests/work-index.mjs';

// Used only by the ephemeral example. Deployed workers consume a generation
// provisioned by the operator and never install templates or create indices.
export async function runExample(app, probe) {
  await app.load();
  const plugin = app.plugin('discovery');
  const client = plugin.service('connection').indexingClient();
  const { index, alias } = await createWorkIndex(app, client, process.env.DISCOVERY_TEST_INDEX);
  assert.equal(plugin.service('publicationSync').target(), index);
  const worker = fork(new URL('../worker/index.mts', import.meta.url));
  if (!probe) {
    worker.once('exit', () => app.log.error('Discovery worker stopped. Publication changes remain queued.'));
    app.log.info('Disposable Discovery release ' + alias + ' on ' + process.env.DISCOVERY_TEST_ENDPOINT);
    await app.start();
    return;
  }

  const exit = once(worker, 'exit');
  try {
    const works = app.documents('api::work.work');
    const { documentId } = await works.create({
      data: { iabCode: 'D06-PROBE', titleEn: 'Book', titleAr: 'كتاب' }, status: 'published',
    });
    const id = 'api::work.work:' + documentId;
    async function waitFor(locales, target = alias) {
      const deadline = Date.now() + 45000;
      while (Date.now() < deadline && worker.exitCode === null) {
        const { body } = await client.get({ index: target, id }, { ignore: [404] });
        if (body.found === false && !locales) return;
        if (body.found && body._source?.availableLocales?.join() === locales) return;
        await delay(250);
      }
      throw new Error('Worker did not converge');
    }
    await waitFor('ar,en');
    // Each CLI invocation boots a fresh host. The already-running publisher
    // and worker must both observe the new release without a restart.
    const operator = async (...args) => {
      const entry = fileURLToPath(new URL('../worker/index.mts', import.meta.url));
      const child = spawn(process.execPath, [entry, ...args], { stdio: 'inherit' });
      const [code] = await once(child, 'exit');
      assert.equal(code, 0);
    };
    const vectors = Boolean(process.env.DISCOVERY_TEST_EMBEDDING_ENDPOINT);
    await operator(vectors ? 'vector-rebuild' : 'rebuild', 'g2');
    if (vectors) {
      const sync = plugin.service('publicationSync');
      const deadline = Date.now() + 45000;
      while ((await sync.vectors.status('g2')).missing && Date.now() < deadline) await delay(250);
      const status = await sync.vectors.status('g2');
      assert.equal(status.locales, 2);
      assert.equal(status.missing, 0);
    }
    await operator('activate', 'g2', '1', 'worker-test', 'Verify cross-process release');
    await operator('release');
    const current = await plugin.service('publicationSync').release();
    assert.equal(current.generation, 'g2');
    await waitFor('ar,en', current.alias);
    const semantic = plugin.service('semanticSearch');
    if (vectors) {
      const result = await semantic.search({ query: 'كتاب' });
      assert.equal(result.epoch, current.epoch);
      assert.deepEqual(result.items.map(hit => [hit.documentId, hit.rank]), [[documentId, 1]]);
    }
    await works.update({ documentId, data: { titleAr: null }, status: 'published' });
    await waitFor('en', current.alias);
    await waitFor('en');
    if (vectors) {
      await client.indices.refresh({ index: current.index });
      const result = await semantic.search({ query: 'Book' });
      assert.deepEqual(result.items.map(hit => [hit.documentId, hit.locale]), [[documentId, 'en']]);
      assert.doesNotMatch(JSON.stringify(result), /vector|كتاب|_source|_index/);
      const excluded = await semantic.search({ query: 'Book', filters: { year: [1000, 1800] } });
      assert.deepEqual(excluded.items, []);
      const hybrid = await plugin.service('laboratory').compare({
        selection: { locale: 'ar', mode: 'hybrid', filters: {} },
        corpusVersion: 'worker-v1', querySetVersion: 'd20-probe',
        example: { query: 'Book', id: 'book', family: 'book', language: 'en', task: 'known', split: 'dev', judgments: [] },
      }, 'worker-test');
      assert.deepEqual(hybrid.draft.items.map(i => [i.documentId, i.locale, i.score]), [[documentId, 'en', .6 / 61 + .4 / 61]]);
      assert.doesNotMatch(JSON.stringify(hybrid), /vector|كتاب|_source|_index/);
      console.log('D20 real E5 fused a single surviving English Work after Arabic withdrawal');
      console.log('D19 real E5 one Work rank, English-only result and unknown-year exclusion passed');
      const ar = await client.count({ index: current.alias, body: { query: { exists: { field: 'vectorAr' } } } });
      assert.equal(ar.body.count, 0);
      console.log('D18 separate worker indexed real E5 vectors and preserved only English after withdrawal');
    }
    await works.unpublish({ documentId });
    await waitFor(null, current.alias);
    await waitFor(null);
    console.log('Separate worker applied publication, cross-process cutover, Arabic withdrawal and mirrored removal');
  } finally {
    if (worker.connected) worker.disconnect();
    const [code] = await exit;
    assert.equal(code, 0);
  }
}
