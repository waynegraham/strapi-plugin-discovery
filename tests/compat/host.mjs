import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

export function compatibilityHost(prepared, ...extra) {
  assert.equal(extra.length, 0);
  const base = 'examples/strapi';
  mkdirSync('.tmp', { recursive: true });
  const root = prepared || mkdtempSync('.tmp/d02-');
  function schema(name, value) {
    const dir = join(root, 'src/api', name, 'content-types', name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'schema.json'), JSON.stringify(value));
  }
  if (prepared) {
    assert.match(relative(realpathSync('.tools'), realpathSync(root)), /^d02-[\w-]{6}$/);
    assert.ok(existsSync(join(root, 'pilot/validation.js')), 'Run prepare:platform first');
    cpSync('tests/compat/register.cjs', join(root, 'src/index.js'));
    const maps = join(root, 'src/plugins/maps');
    writeFileSync(join(maps, 'package.json'), JSON.stringify({ name: 'maps', strapi: { name: 'maps', kind: 'plugin' } }));
    writeFileSync(join(maps, 'strapi-server.js'), `module.exports = { contentTypes: Object.fromEntries(
      ['map', 'poi', 'journey'].map(type => [type, { schema: require('./server/src/content-types/' + type + '/schema.json') }])
    ) };`);
  } else {
    cpSync(join(base, 'package.json'), join(root, 'package.json'));
    const work = JSON.parse(readFileSync(join(base, 'src/api/work/content-types/work/schema.json')));
    work.attributes.institution = {
      type: 'relation', relation: 'manyToOne', target: 'api::institution.institution', inversedBy: 'works',
    };
    schema('work', work);
    schema('institution', {
      kind: 'collectionType', collectionName: 'institutions', options: { draftAndPublish: true },
      info: { singularName: 'institution', pluralName: 'institutions', displayName: 'Institution' },
      attributes: {
        nameEn: { type: 'string' }, nameAr: { type: 'string' },
        works: { type: 'relation', relation: 'oneToMany', target: 'api::work.work', mappedBy: 'institution' },
      },
    });
  }
  const pluginOptions = { i18n: { localized: true } };
  schema('localized-item', {
    kind: 'collectionType', collectionName: 'localized_items', options: { draftAndPublish: true },
    info: { singularName: 'localized-item', pluralName: 'localized-items', displayName: 'Localized Item' },
    pluginOptions, attributes: { title: { type: 'string', pluginOptions } },
  });
  cpSync(join(base, 'config'), join(root, 'config'), { recursive: true });
  if (prepared) {
    writeFileSync(join(root, 'config/plugins.js'), `module.exports = ({ env }) => ({
      discovery: { enabled: true, config: {
        endpoint: env('DISCOVERY_TEST_ENDPOINT'),
        ...(env('DISCOVERY_TEST_RANKING') === '1' && { rankingSources: { origin: true, creatorRoles: ['Creator'] } }),
      } },
      maps: { enabled: true, resolve: './src/plugins/maps' },
      'strapi-cloud': false, 'users-permissions': false, 'img-convert': false,
    });`);
  }
  mkdirSync(join(root, 'public/uploads'), { recursive: true });
  cpSync(join(base, 'favicon.png'), join(root, 'favicon.png'));
  return root;
}
