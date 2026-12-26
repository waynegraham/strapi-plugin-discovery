import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { openQueue } from './queue.mts';
const { createStrapi }: typeof import('@strapi/strapi') = createRequire(resolve('package.json'))('@strapi/strapi');

const app = createStrapi({ serveAdminPanel: false });
let stopping = false;
process.once('disconnect', () => { stopping = true; });
let worker;
try {
  await app.load();
  worker = await openQueue(app);
  app.log.info('Discovery publication worker ready');
  while (!stopping) {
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
  console.error('Discovery worker startup failed');
  process.exitCode = 1;
} finally {
  await worker?.close();
  await app.destroy();
}
