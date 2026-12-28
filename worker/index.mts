import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { openQueue } from './queue.mts';
import { operate, type Sync } from './operations.mts';
const { createStrapi }: typeof import('@strapi/strapi') = createRequire(resolve('package.json'))('@strapi/strapi');

const app = createStrapi({ serveAdminPanel: false });
let stopping = false;
process.once('disconnect', () => { stopping = true; });
let worker;
let scan: Promise<void> | undefined;
let nextCheck = 0;
let inference: Promise<void> | undefined;
try {
  await app.load();
  const sync = app.plugin('discovery').service<Sync>('publicationSync');
  const nextBeat = { publication: 0, vector: 0 };
  async function heartbeat(kind: keyof typeof nextBeat) {
    if (Date.now() < nextBeat[kind]) return;
    nextBeat[kind] = Date.now() + 15000;
    await sync.monitor.heartbeat(kind);
  }
  const args = process.argv.slice(2);
  if (args.length) {
    console.log(JSON.stringify(await operate(sync, args)));
  } else {
    worker = await openQueue(app);
    app.log.info('Discovery publication worker ready');
    if (app.plugin('discovery').service('embedding').enabled()) {
      inference = (async () => {
        while (!stopping) {
          try {
            const result = await sync.vectors.process();
            await heartbeat('vector');
            if (result === 'quarantined') app.log.error('Discovery vector job quarantined');
            if (result === 'idle') await delay(500);
          } catch {
            app.log.error('Discovery vector polling failed. Retrying.');
            await delay(2000);
          }
        }
      })();
    }
  }
  while (worker && !stopping) {
    if (!scan && Date.now() >= nextCheck) {
      nextCheck = Date.now() + 60000;
      // Keep processing publications while the independent snapshot runs.
      scan = (async () => {
        const report = await sync.nightly();
        if (!report) return;
        app.log.info('Discovery reconciliation ' + JSON.stringify(report));
        if (report.persistent || report.quarantined)
          app.log.error('Discovery drift persists or a quarantined publication needs review');
      })().catch(() => { app.log.error('Discovery scan failed. Retrying in one minute.'); })
        .finally(() => { scan = undefined; });
    }
    try {
      const sent = await worker.dispatch();
      const result = await worker.consume();
      await heartbeat('publication');
      if (result === 'quarantined') app.log.error('Discovery publication quarantined');
      if (!sent && result === 'idle') await delay(500);
    } catch {
      app.log.error('Discovery polling failed. Retrying.');
      await delay(2000);
    }
  }
} catch {
  console.error('Discovery worker or operator command failed. Check the target, release epoch and job state.');
  process.exitCode = 1;
} finally {
  stopping = true;
  await inference;
  await scan;
  await worker?.close();
  await app.destroy();
}
