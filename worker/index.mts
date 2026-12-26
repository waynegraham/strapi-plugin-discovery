import { createRequire } from 'node:module';
const { createStrapi }: typeof import('@strapi/strapi') = createRequire(import.meta.url)('@strapi/strapi');

// D01 probes the same application services without opening a listener.
// Durable queue consumption and version checks are part of D06.
const app = createStrapi();
try {
  await app.load();
  const status = await app.plugin('discovery').service('connection').indexingStatus();
  console.log('Discovery worker connection:', status);
  if (status !== 'connected') process.exitCode = 1;
} finally {
  await app.destroy();
}
