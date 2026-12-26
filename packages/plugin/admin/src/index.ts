import type { StrapiApp } from '@strapi/strapi/admin';
import { Search } from '@strapi/icons';
import en from './translations/en.json';
import ar from './translations/ar.json';

const plugin: StrapiApp['appPlugins'][string] = {
  register(app) {
    app.addMenuLink({
      to: 'plugins/discovery',
      icon: Search,
      intlLabel: { id: 'discovery.name', defaultMessage: en['discovery.name'] },
      Component: () => import('./Overview'),
      permissions: [{ action: 'plugin::discovery.view', subject: null }],
    });
    app.registerPlugin({ id: 'discovery', name: 'Discovery' });
  },
  async registerTrads({ locales }) {
    return locales.map(locale => ({ locale, data: locale === 'ar' ? ar : en }));
  },
};

export default plugin;
