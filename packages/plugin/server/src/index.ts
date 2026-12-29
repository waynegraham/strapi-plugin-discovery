import type { Core } from '@strapi/strapi';
import { connection, validate } from './connection';
import { setup } from './api/setup';
import { provisioning } from './provision';
import { embedding } from './embedding';
import { workProjection } from './projection/almadar';
import { workTemplate } from './search-core/work-template';
import { publicationSync } from './sync/publication';
import { semanticSearch } from './semantic-search';
import { workSearch } from './work-search';
import { catalogSearch } from './api/search';
import { discovery } from './api/controller';
import { releases } from './api/releases';
import { laboratory } from './api/lab';
import { fuse } from './search-core/ranking';
import { nearest, rankWorks } from './search-core/retrieval';
import { measure } from './search-core/metrics';
import { evaluate, querySet } from './search-core/evaluation';

type Context = { strapi: Core.Strapi };
const actions = {
  view: 'View Discovery',
  judge: 'Judge search results',
  edit: 'Edit search drafts',
  publish: 'Publish and roll back search releases',
  operate: 'Operate search indexing',
};

function adminRoute(action: keyof typeof actions, path: string, handler: string, method = 'GET', needsView = false, needsEdit = false) {
  return {
    method, path, handler,
    config: {
      policies: [
        'admin::isAuthenticatedAdmin',
        { name: 'admin::hasPermissions', config: { actions: ['plugin::discovery.' + action] } },
        ...(needsEdit ? [{ name: 'admin::hasPermissions', config: { actions: ['plugin::discovery.edit'] } }] : []),
        ...(needsView ? [{ name: 'admin::hasPermissions', config: { actions: ['plugin::discovery.view'] } }] : []),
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
    if (plugin.config('connections')) await plugin.service('connection').initialize();
    const target = plugin.config('sync');
    if (target) {
      const sync = plugin.service('publicationSync');
      await sync.enable(target);
      sync.monitor.start();
    }
  },
  async destroy({ strapi }: Context) {
    const plugin = strapi.plugin('discovery');
    if (plugin.config('sync')) await plugin.service('publicationSync').monitor.close();
    await plugin.service('connection').close();
  },
  services: { connection, provisioning, embedding, workProjection, publicationSync, workSearch, semanticSearch, catalogSearch, laboratory,
    evaluation: () => ({ evaluate, measure, fuse, nearest, rankWorks, importSet: (value: unknown) => querySet.parse(value) }),
    workMapping: () => ({ template: workTemplate }) },
  controllers: {
    setup,
    discovery,
    releases,
    overview: ({ strapi }: Context) => ({
      async read(ctx: { body: unknown }) {
        const plugin = strapi.plugin('discovery');
        const sync = plugin.service('publicationSync');
        ctx.body = { status: await plugin.service('connection').status(),
          ...(!sync.enabled() && sync.hasReleases() && { localReleases: true }) };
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
    'content-api': {
      type: 'content-api',
      routes: [
        { method: 'GET', path: '/config', handler: 'discovery.config', config: { auth: false } },
        { method: 'POST', path: '/search', handler: 'discovery.search', config: { auth: false } },
      ],
    },
    admin: {
      type: 'admin',
      routes: [
        adminRoute('view', '/health', 'discovery.health'),
        adminRoute('operate', '/operations/recovery', 'releases.recovery'),
        adminRoute('operate', '/operations/retry', 'releases.retry', 'POST'),
        adminRoute('operate', '/operations/rebuild', 'releases.rebuild', 'POST'),
        adminRoute('operate', '/operations/reconcile', 'releases.reconcile', 'POST'),
        adminRoute('operate', '/setup', 'setup.read', 'GET', true),
        adminRoute('operate', '/setup/check', 'setup.check', 'POST', true),
        adminRoute('operate', '/setup/provision', 'setup.provision', 'POST', true),
        adminRoute('view', '/status', 'overview.read'),
        adminRoute('view', '/preview', 'discovery.preview', 'POST'),
        adminRoute('judge', '/lab/modes', 'discovery.labModes', 'GET', true),
        adminRoute('judge', '/lab/import', 'discovery.importSet', 'POST', true),
        adminRoute('judge', '/lab/compare', 'discovery.compare', 'POST', true),
        adminRoute('judge', '/lab/run', 'discovery.runLab', 'POST', true),
        adminRoute('view', '/languages', 'discovery.languages'),
        adminRoute('edit', '/vocabulary', 'discovery.vocabulary', 'GET', true),
        adminRoute('edit', '/profiles', 'discovery.profiles', 'GET', true),
        adminRoute('edit', '/profiles/preview', 'discovery.previewProfile', 'POST', true),
        adminRoute('edit', '/profiles/drafts', 'discovery.saveProfile', 'POST', true),
        adminRoute('edit', '/vocabulary/groups', 'discovery.termGroups', 'GET', true),
        adminRoute('edit', '/vocabulary/import/preview', 'discovery.previewTermImport', 'POST', true),
        adminRoute('edit', '/vocabulary/import/drafts', 'discovery.createTermDrafts', 'POST', true),
        adminRoute('edit', '/vocabulary/preview', 'discovery.previewVocabulary', 'POST', true),
        adminRoute('edit', '/vocabulary/drafts', 'discovery.saveVocabulary', 'POST', true),
        adminRoute('view', '/languages/analyze', 'discovery.analyze', 'POST'),
        adminRoute('edit', '/vocabulary/authorities', 'discovery.authorities', 'POST', true),
        adminRoute('edit', '/languages/drafts', 'releases.saveLanguages', 'POST', true),
        adminRoute('operate', '/fields/sources', 'discovery.fieldSources', 'GET', true, true),
        adminRoute('operate', '/fields/sources', 'discovery.changeFieldSources', 'POST', true, true),
        adminRoute('operate', '/fields/sources/preview', 'discovery.previewFieldSource', 'POST', true, true),
        adminRoute('edit', '/fields', 'discovery.fields'),
        adminRoute('edit', '/fields/preview', 'discovery.previewFields', 'POST', true),
        adminRoute('view', '/releases', 'releases.active'),
        adminRoute('view', '/revisions/list', 'releases.list'),
        adminRoute('view', '/revisions', 'releases.read'),
        adminRoute('edit', '/revisions', 'releases.save', 'POST'),
        adminRoute('edit', '/revisions/submit', 'releases.submit', 'POST'),
        adminRoute('operate', '/releases/stage', 'releases.stage', 'POST'),
        adminRoute('operate', '/releases/step', 'releases.step', 'POST'),
        adminRoute('publish', '/releases/publish', 'releases.publish', 'POST'),
        adminRoute('publish', '/releases/rollback', 'releases.rollback', 'POST'),
        adminRoute('operate', '/operations/status', 'overview.indexing'),
        // Capability checks only. Future writes must enforce the same policy independently.
        adminRoute('judge', '/access/judge', 'overview.access'),
        adminRoute('edit', '/access/edit', 'overview.access'),
        adminRoute('publish', '/access/publish', 'overview.access'),
      ],
    },
  },
};
