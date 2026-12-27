import { createRequire } from 'node:module';
import { runSmoke } from '../tests/smoke.mjs';

// Use Strapi's CommonJS export, like its CLI. Its ESM entry imports named Lodash exports.
const { createStrapi } = createRequire(import.meta.url)('@strapi/strapi');

const mode = process.argv[2];
const app = createStrapi();
if (mode === 'start' || mode === 'worker') {
  const { runExample } = await import('./example-worker.mjs');
  try {
    await runExample(app, mode === 'worker');
  } finally {
    if (mode === 'worker') await app.destroy();
  }
} else {
  try {
    await app.load();
    await app.listen();
    const { port } = app.server.httpServer.address();
    const origin = 'http://127.0.0.1:' + port;
    const token = await runSmoke(app, origin);
    if (mode === 'browser') {
      const { verifyOverview } = await import('../tests/browser.mjs');
      await verifyOverview(origin, token, app);
    }
    if (mode === 'editor') {
      const { verifyEditor } = await import('../tests/browser.mjs');
      await verifyEditor(origin, token);
    }
  } finally {
    await app.destroy();
  }
}
