import type { Core } from '@strapi/strapi';
import { connection, validate } from './connection';
import { workProjection } from './projection/almadar';
import { workTemplate } from './search-core/work-template';
import { publicationSync } from './sync/publication';
import { workSearch } from './work-search';

type Context = { strapi: Core.Strapi };
const actions = {
  view: 'View Discovery',
  judge: 'Judge search results',
  edit: 'Edit search drafts',
  publish: 'Publish and roll back search releases',
  operate: 'Operate search indexing',
};

function adminRoute(action: keyof typeof actions, path: string, handler: string) {
  return {
    method: 'GET', path, handler,
    config: {
      policies: [
        'admin::isAuthenticatedAdmin',
        { name: 'admin::hasPermissions', config: { actions: ['plugin::discovery.' + action] } },
      ],
    },
  };
}

export default {
  config: { default: {}, validator: validate },
  async register({ strapi }: Context) {
    await strapi.admin.services.permission.actionProvider.registerMany(
      Object.entries(actions).map(([uid, displayName]) => ({
        section: 'plugins' as const, displayName, uid, pluginName: 'discovery',
      }))
    );
  },
  async bootstrap({ strapi }: Context) {
    const plugin = strapi.plugin('discovery');
    const target = plugin.config('sync');
    if (target) await plugin.service('publicationSync').enable(target);
  },
  async destroy({ strapi }: Context) {
    await strapi.plugin('discovery').service('connection').close();
  },
  services: { connection, workProjection, publicationSync, workSearch, workMapping: () => ({ template: workTemplate }) },
  controllers: {
    overview: ({ strapi }: Context) => ({
      async read(ctx: { body: unknown }) {
        ctx.body = { status: await strapi.plugin('discovery').service('connection').status() };
      },
      async indexing(ctx: { body: unknown }) {
        ctx.body = { status: await strapi.plugin('discovery').service('connection').indexingStatus() };
      },
      access(ctx: { status: number }) {
        ctx.status = 204;
      },
    }),
  },
  routes: {
    admin: {
      type: 'admin',
      routes: [
        adminRoute('view', '/status', 'overview.read'),
        adminRoute('operate', '/operations/status', 'overview.indexing'),
        // Capability checks only. Future writes must enforce the same policy independently.
        adminRoute('judge', '/access/judge', 'overview.access'),
        adminRoute('edit', '/access/edit', 'overview.access'),
        adminRoute('publish', '/access/publish', 'overview.access'),
      ],
    },
  },
};
