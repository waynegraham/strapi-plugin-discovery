import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { engine, readCatalog } from './platform-index.mjs';
import { onViewerStop, viewerPort } from './viewer-control.mjs';
import { prepareTermGroups } from './term-groups.mjs';
import { uid } from './library.mjs';

// The viewer mirrors the published projection. No API controllers or public routes.
const types = {
  institution: ['institution', 'institutions', 'Institution'],
  gallery: ['gallery', 'galleries', 'Gallery'],
  edition: ['edition', 'editions', 'Biennale Edition'],
  workType: ['work-type', 'work-types', 'Work Type'],
  material: ['material', 'materials', 'Material', 'materials'],
  theme: ['theme', 'themes', 'Theme', 'themes'],
  story: ['curated-story', 'curated-stories', 'Curated Story', 'stories'],
  media: ['media-item', 'media-items', 'Media Item', 'mediaItems'],
  iiifAsset: ['iiif-asset', 'iiif-assets', 'IIIF Asset', 'iiifAssets'],
  agent: ['agent', 'agents', 'Agent'],
  role: ['agent-role', 'agent-roles', 'Agent Role'],
};
const target = kind => 'api::' + types[kind][0] + '.' + types[kind][0];
const link = kind => ({
  type: 'relation', relation: types[kind][3] ? 'manyToMany' : 'manyToOne', target: target(kind),
});
const direct = Object.keys(types).filter(k => k !== 'agent' && k !== 'role');

export function prepareViewer(root, serve) {
  const host = 'examples/strapi';
  if (serve && !existsSync(host + '/build/index.html')) throw new Error('Run npm run build first');
  mkdirSync(join(root, 'public/uploads'), { recursive: true });
  for (const path of ['config', 'package.json', 'favicon.png', ...(serve ? ['build'] : [])])
    cpSync(join(host, path), join(root, path), { recursive: true });

  prepareTermGroups(root);

  function schema(path, value) {
    const file = join(root, 'src', path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(value, null, 2));
  }
  function collection([singularName, pluralName, displayName], attributes) {
    schema(join('api', singularName, 'content-types', singularName, 'schema.json'), {
      kind: 'collectionType', collectionName: pluralName.replaceAll('-', '_'),
      info: { singularName, pluralName, displayName }, options: { draftAndPublish: false }, attributes,
    });
  }
  for (const type of Object.values(types)) collection(type, {
    name: { type: 'string' }, labelEn: { type: 'text' }, labelAr: { type: 'text' },
  });
  schema('components/shared/agent-credit.json', {
    collectionName: 'components_shared_agent_credits', info: { displayName: 'Agent Credit' },
    attributes: { agent: link('agent'), role: link('role') },
  });
  collection(['work', 'works', 'Work'], {
    iabCode: { type: 'string', required: true },
    titleEn: { type: 'text' }, titleAr: { type: 'text' },
    descriptionEn: { type: 'text' }, descriptionAr: { type: 'text' },
    earliestDate: { type: 'integer' }, latestDate: { type: 'integer' },
    ...Object.fromEntries(direct.map(k => [types[k][3] || k, link(k)])),
    agentCredits: { type: 'component', repeatable: true, component: 'shared.agent-credit' },
  });
}

export function viewerRecords(source) {
  const related = new Map();
  function remember(kind, documentId, en, ar) {
    const key = kind + ':' + documentId;
    const previous = related.get(key)?.data;
    const labelEn = en || previous?.labelEn;
    const labelAr = ar || previous?.labelAr;
    const name = Array.from(labelEn || labelAr || documentId).slice(0, 255).join('');
    related.set(key, { type: target(kind), data: { documentId, name, labelEn, labelAr } });
  }
  const works = source.map(({ relations, ...work }) => {
    work.agentCredits = [];
    for (const { kind, documentId, labelEn, labelAr, roleId, roleEn, roleAr } of relations) {
      remember(kind, documentId, labelEn, labelAr);
      const many = types[kind][3];
      if (kind === 'agent') {
        if (roleId) remember('role', roleId, roleEn, roleAr);
        work.agentCredits.push({ agent: documentId, role: roleId ?? null });
      } else if (many) {
        const list = work[many] ??= [];
        if (!list.includes(documentId)) list.push(documentId);
      } else {
        if (work[kind] && work[kind] !== documentId) throw new Error('Unexpected multiple ' + kind + ' links');
        work[kind] = documentId;
      }
    }
    return work;
  });
  return { related: [...related.values()], works };
}

async function verifyLinks(app, works) {
  const populate = Object.fromEntries(direct.map(k => [types[k][3] || k, { fields: ['documentId'] }]));
  populate.agentCredits = { populate: { agent: true, role: true } };
  const saved = await app.documents(uid).findMany({ fields: ['documentId'], populate, limit: -1 });
  const byId = new Map(saved.map(w => [w.documentId, w]));
  if (byId.size !== works.length) throw new Error('Unexpected Work count');
  for (const work of works) {
    const actual = byId.get(work.documentId);
    if (!actual) throw new Error('Missing Work');
    for (const kind of direct) {
      const many = types[kind][3];
      const valid = many
        ? isDeepStrictEqual(actual[many].map(v => v.documentId).sort(), [...(work[many] || [])].sort())
        : actual[kind]?.documentId === work[kind];
      if (!valid) throw new Error('Missing or unexpected ' + kind + ' link');
    }
    const credits = actual.agentCredits.map(c => ({ agent: c.agent.documentId, role: c.role?.documentId ?? null }));
    if (!isDeepStrictEqual(credits, work.agentCredits)) throw new Error('Unexpected agent credit');
  }
}

export async function seedViewer(app, hash, read) {
  const store = app.store({ type: 'core', name: 'discovery-viewer' });
  const previous = await store.get({ key: 'archive' });
  if (previous) {
    if (previous !== hash) throw new Error('Viewer belongs to another restore');
    console.log('Reusing local viewer. Works:', await app.db.query(uid).count());
    return;
  }
  const { works, related } = viewerRecords(read());
  console.log('Importing published Works:', works.length, 'linked records:', related.length);
  await app.db.transaction(async () => {
    for (const type of [uid, ...Object.keys(types).map(target)]) {
      if (await app.db.query(type).count()) throw new Error('Refusing to merge into a nonempty viewer');
    }
    for (const { type, data } of related) {
      const saved = await app.documents(type).create({ data });
      if (saved.documentId !== data.documentId) throw new Error('Linked record identity changed');
    }
    for (const data of works) await app.documents(uid).create({ data: structuredClone(data) });
    await verifyLinks(app, works);
    await store.set({ key: 'archive', value: hash });
  });
  console.log('Verified all Work links and agent credits.');
}

export function openViewerEditor(app, project, rows) {
  return app.plugin('discovery').service('catalogSearch')
    .loadSnapshot(project + '-playground', rows, { localReleases: true });
}

export async function runViewer(stack, project, hash, expected, serve) {
  const root = join('.local', project);
  prepareViewer(root, serve);
  stack.compose('up', '-d', '--no-recreate', '--wait', 'viewer');
  const address = stack.compose('port', 'viewer', '5432').trim();
  const port = /^127\.0\.0\.1:(\d+)$/.exec(address)?.[1];
  if (!port) throw new Error('Expected a loopback viewer database');
  // Previous local histories remain tied to their original corpus fingerprint.
  const ranking = process.env.DISCOVERY_VIEWER_LEGACY !== '1';
  Object.assign(process.env, {
    DISCOVERY_TEST_RANKING: ranking ? '1' : '0',
    NODE_ENV: 'production', STRAPI_TELEMETRY_DISABLED: 'true', DISCOVERY_PORT: String(viewerPort),
    DISCOVERY_PG_PORT: port, DISCOVERY_TEST_SYNC: '0', DISCOVERY_TEST_SETUP: '0',
  });
  // An import without a local engine must never inherit a deployment endpoint.
  delete process.env.DISCOVERY_ENDPOINT;
  delete process.env.DISCOVERY_EMBEDDING_ORIGIN;
  if (serve) process.env.DISCOVERY_TEST_ENDPOINT = engine(stack);
  else delete process.env.DISCOVERY_TEST_ENDPOINT;
  process.chdir(root);
  const { createStrapi } = createRequire(import.meta.url)('@strapi/strapi');
  const app = createStrapi();
  try {
    await app.load();
    await seedViewer(app, hash, () => readCatalog(stack, expected));
    if (serve) {
      // This copy is derived only from the read-only published projection.
      // Keep Content Manager usable even when the preview is unavailable.
      try {
        const count = await openViewerEditor(app, project, readCatalog(stack, expected, ranking));
        console.log('Local search editor ready. Verified snapshot Works:', count);
        const fields = app.plugin('discovery').service('catalogSearch').snapshotBoosts();
        console.log(ranking ? 'Available field boosts:' : 'Legacy snapshot field boosts:', fields.join(', ') || 'none');
      } catch {
        console.warn('Local search editor unavailable. Check the projection, viewer schema and local OpenSearch, then restart.');
      }
      await app.listen();
      onViewerStop(process.cwd(), () => app.destroy());
      console.log('Open http://127.0.0.1:1339/admin/plugins/discovery?view=vocabulary for local vocabulary drafts');
      return;
    }
  } catch (error) {
    await app.destroy();
    throw error;
  }
  await app.destroy();
}
