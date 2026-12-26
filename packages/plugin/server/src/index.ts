import { Client } from '@opensearch-project/opensearch';
import type { Core } from '@strapi/strapi';

type Context = { strapi: Core.Strapi };
type Settings = { endpoint?: string };
type Status = 'connected' | 'unavailable' | 'unconfigured';

function validate(settings: Settings) {
  if (settings.endpoint === undefined) return;
  try {
    if (typeof settings.endpoint !== 'string') throw new Error();
    const url = new URL(settings.endpoint);
    const local = url.protocol === 'http:' && url.hostname === '127.0.0.1';
    if ((!local && url.protocol !== 'https:') || url.username || url.password ||
        url.search || url.hash || url.pathname !== '/') throw new Error();
  } catch {
    throw new Error('Discovery requires an HTTPS origin or a loopback test endpoint.');
  }
}

const connection = ({ strapi }: Context) => ({
  async status(): Promise<Status> {
    const endpoint = strapi.plugin('discovery').config('endpoint') as string | undefined;
    if (!endpoint) return 'unconfigured';
    const client = new Client({ node: endpoint, requestTimeout: 2500, maxRetries: 0 });
    try {
      return (await client.ping()).body ? 'connected' : 'unavailable';
    } catch {
      return 'unavailable';
    } finally {
      await client.close();
    }
  },
});

export default {
  config: { default: {}, validator: validate },
  async register({ strapi }: Context) {
    await strapi.admin.services.permission.actionProvider.registerMany([{
      section: 'plugins', displayName: 'View Discovery', uid: 'view', pluginName: 'discovery',
    }]);
  },
  services: { connection },
  controllers: {
    overview: ({ strapi }: Context) => ({
      async read(ctx: { body: unknown }) {
        ctx.body = { status: await strapi.plugin('discovery').service('connection').status() };
      },
    }),
  },
  routes: {
    admin: {
      type: 'admin',
      routes: [{
        method: 'GET', path: '/status', handler: 'overview.read',
        config: {
          policies: [
            'admin::isAuthenticatedAdmin',
            { name: 'admin::hasPermissions', config: { actions: ['plugin::discovery.view'] } },
          ],
        },
      }],
    },
  },
};
