import { fork } from 'node:child_process';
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
    async function waitFor(locales) {
      const deadline = Date.now() + 45000;
      while (Date.now() < deadline && worker.exitCode === null) {
        const { body } = await client.get({ index: alias, id }, { ignore: [404] });
        if (body.found === false && !locales) return;
        if (body.found && body._source?.availableLocales?.join() === locales) return;
        await delay(250);
      }
      throw new Error('Worker did not converge');
    }
    await waitFor('ar,en');
    await works.update({ documentId, data: { titleAr: null }, status: 'published' });
    await waitFor('en');
    await works.unpublish({ documentId });
    await waitFor(null);
    console.log('Separate worker applied publication, Arabic withdrawal and removal');
  } finally {
    if (worker.connected) worker.disconnect();
    const [code] = await exit;
    assert.equal(code, 0);
  }
}
