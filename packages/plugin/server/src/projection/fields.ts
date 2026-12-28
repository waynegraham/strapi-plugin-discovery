import type { Core, UID } from '@strapi/strapi';
import type { Field, FieldKey, Path } from '../search-core/facets';
import { boostFields, type BoostField } from '../search-core/ranking';
import { authorityUids, rankingSourcesFor, workUid } from './almadar';

const terms = {
  institutionIds: ['institution', 'institution', 'name'],
  themeIds: ['themes', 'theme', 'label'],
  materialIds: ['materials', 'material', 'name'],
  workTypeIds: ['workType', 'workType', 'label'],
  galleryIds: ['gallery', 'gallery', 'name'],
  editionIds: ['gallery.biennale_edition', 'edition', 'title'],
} as const;
export class Drift extends Error {
  constructor(readonly path: Path) { super('Incompatible facet source'); }
}

// Only inspect the paths used by the published Work adapter. Never enumerate
// the host schema or accept field names, relation targets or joins from JSON.
export function paths(strapi: Core.Strapi, snapshot?: readonly BoostField[]): Path[] {
  const result: Path[] = [];
  const global = strapi.config.get<string[]>('api.responses.privateAttributes', []);
  function check(item: Path, uid: UID.ContentType, path: string, types: string[], target?: string) {
    if (item.issue) return;
    const model = strapi.contentType(uid);
    const name = path.split('.').at(-1)!;
    // Strapi adds the reserved documentId to database metadata at boot.
    const attr = model && name === 'documentId' ? strapi.db.metadata.get(uid).attributes.documentId
      : model?.attributes[name];
    const hidden = model?.options && 'privateAttributes' in model.options ? model.options.privateAttributes : [];
    const problem = !model || !attr ? 'missing'
      : !model.options?.draftAndPublish ? 'publication'
      : !Array.isArray(hidden) || hidden.includes(name) || global.includes(name) ||
        ('private' in attr && attr.private) ? 'private'
      : !types.includes(attr.type) || target && (!('target' in attr) || attr.target !== target ||
        !('relation' in attr) || attr.relation !== (['themes', 'materials'].includes(name) ? 'manyToMany' : 'manyToOne'))
        ? 'shape' : undefined;
    if (problem) Object.assign(item, { issue: problem, problemPath: path });
  }
  for (const key of Object.keys(terms) as (keyof typeof terms)[]) {
    const [link, kind, stem] = terms[key];
    const uid = authorityUids[kind];
    const path = snapshot ? 'relations[' + kind + '].documentId' : link + '.documentId';
    const item: Path = { key, path };
    result.push(item);
    if (snapshot) {
      if ((kind === 'workType' || kind === 'material') && !snapshot.includes(kind))
        Object.assign(item, { issue: 'excluded', problemPath: path });
      continue;
    }
    if (kind === 'edition') check(item, workUid, 'gallery', ['relation'], authorityUids.gallery);
    check(item, kind === 'edition' ? authorityUids.gallery : workUid, link, ['relation'], uid);
    check(item, uid, path, ['string']);
    for (const suffix of ['Ar', 'En']) check(item, uid, link + '.' + stem + suffix, ['string', 'text']);
    if (kind === 'workType') check(item, uid, 'workType.slug', ['uid']);
    if (kind === 'material') check(item, uid, 'materials.type', ['enumeration']);
    if (kind === 'gallery') check(item, uid, 'gallery.parent', ['relation'], uid);
  }
  const dates: Path = { key: 'year', path: 'earliestDate → latestDate' };
  if (!snapshot) for (const name of ['earliestDate', 'latestDate']) check(dates, workUid, name, ['integer']);
  return [...result, dates];
}

// Closed set of projected labels, independent of curator-defined facet paths.
export function availableBoosts(strapi: Core.Strapi, snapshot?: BoostField[]): BoostField[] {
  if (snapshot) return snapshot;
  const links = paths(strapi);
  const extra = rankingSourcesFor(strapi);
  return boostFields.filter(field => field === 'origin' ? extra.origin
    : field === 'creator' ? extra.creatorRoles.length > 0
    : links.some(link => link.key === field + 'Ids' && !link.issue));
}

export function checkFields(available: Path[], fields: Field[]) {
  const active = new Set<FieldKey>(fields.filter(f => f.visible).map(f => f.key));
  const bad = available.find(p => active.has(p.key) && p.issue);
  if (bad) throw new Drift(bad);
}
