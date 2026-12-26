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
try {
  await app.load();
  const sync = app.plugin('discovery').service<Sync>('publicationSync');
  const args = process.argv.slice(2);
  if (args.length) {
    console.log(JSON.stringify(await operate(sync, args)));
  } else {
    worker = await openQueue(app);
    app.log.info('Discovery publication worker ready');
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
      if (result === 'quarantined') app.log.error('Discovery publication quarantined');
      if (!sent && result === 'idle') await delay(500);
    } catch {
      app.log.error('Discovery polling failed. Retrying.');
      await delay(2000);
    }
  }
} catch {
  console.error('Discovery worker or operator command failed. Check the target and current quarantine version.');
  process.exitCode = 1;
} finally {
  await scan;
  await worker?.close();
  await app.destroy();
}
