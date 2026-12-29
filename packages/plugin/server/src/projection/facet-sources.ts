import { acceptsBinding } from '../../../shared/facet-binding';
import type { Core, UID } from '@strapi/strapi';
import { z } from 'zod';
import { attribute, collection, fieldPath, type Binding, type Field, type Term } from '../search-core/facets';
import { workUid } from './almadar';
import { checkFields, Drift, paths } from './fields';
import type { BoostField } from '../search-core/ranking';

// Deployment policy. Editors can only narrow this list. In particular, a
// non-private Strapi field is not automatically approved for publication.
const names = z.array(attribute).min(1).max(12);
const source = z.strictObject({
  requiresApproval: z.boolean().optional(),
  path: fieldPath, target: collection.optional(), via: collection.optional(),
  component: z.string().regex(/^[a-z0-9-]+\.[a-z0-9-]+$/).optional(),
  sibling: z.strictObject({ name: attribute, target: collection, fields: names }).optional(),
  en: names, ar: names, conditions: z.array(attribute).max(12).optional(),
}).refine(s => s.path.includes('.') === !!(s.component || s.via) && !(s.component && s.via) &&
  (!s.path.includes('.') || !!s.target) && (!s.sibling || !!s.component) &&
  (!!s.target || s.en.includes(s.path)));
export const facetSources = z.array(source).max(50).refine(items => new Set(items.map(s => s.path)).size === items.length);
export type Source = z.infer<typeof source>;
export type Choice = Source & { fixed?: Binding };
export type Custom = Term & { binding: Binding };

// Only expose known, public projection paths. A host can replace this list.
const defaults: Source[] = [
  { path: 'originEn', en: ['originEn'], ar: ['originAr'] },
  { path: 'institution', target: 'api::institution.institution', en: ['nameEn'], ar: ['nameAr'] },
  { path: 'materials', target: 'api::material.material', en: ['nameEn'], ar: ['nameAr'] },
  { path: 'workType', target: 'api::work-type.work-type', en: ['labelEn'], ar: ['labelAr'] },
  { path: 'themes', target: 'api::theme.theme', en: ['labelEn'], ar: ['labelAr'] },
  { path: 'gallery', target: 'api::gallery.gallery', en: ['nameEn'], ar: ['nameAr'] },
  { path: 'gallery.biennale_edition', via: 'api::gallery.gallery', target: 'api::biennale-edition.biennale-edition',
    en: ['titleEn'], ar: ['titleAr'] },
  { path: 'agentCredits.agent', component: 'shared.agent-credit', target: 'api::agent.agent',
    en: ['nameEn'], ar: ['nameAr'], sibling: { name: 'agent_role', target: 'api::agent-role.agent-role',
      fields: ['labelEn', 'labelAr'] } },
  { path: 'titleEn', en: ['titleEn'], ar: ['titleAr'], requiresApproval: true },
  { path: 'iabCode', en: ['iabCode'], ar: ['iabCode'], requiresApproval: true },
];

export const snapshotKinds: Record<string, BoostField> = {
  originEn: 'origin', institution: 'institution', materials: 'material', workType: 'workType', themes: 'theme',
  gallery: 'gallery', 'gallery.biennale_edition': 'edition', 'agentCredits.agent': 'creator',
};

export function sources(strapi: Core.Strapi, snapshot?: readonly BoostField[]): Source[] {
  const configured = strapi.plugin('discovery').config?.('facetSources');
  const policy = facetSources.parse(configured ?? defaults);
  if (snapshot) {
    // The viewer can only narrow the frozen adapter's known bindings. Its
    // Content Manager schema and editable rows are never sources of values.
    return defaults.flatMap(s => {
      const kind = snapshotKinds[s.path];
      if (kind && !snapshot.includes(kind)) return [];
      const allowed = policy.find(p => p.path === s.path && p.target === s.target && p.via === s.via &&
        p.component === s.component && p.en.includes(s.en[0]) && p.ar.includes(s.ar[0]));
      if (!allowed) return [];
      const sibling = s.sibling && allowed.sibling?.name === s.sibling.name &&
        allowed.sibling.target === s.sibling.target && allowed.sibling.fields.includes('labelEn')
        ? { ...s.sibling, fields: ['labelEn'] } : undefined;
      return [{ ...s, sibling, requiresApproval: true }];
    });
  }
  const hidden = strapi.config.get<string[]>('api.responses.privateAttributes', []);
  function get(uid: string, name: string, component = false) {
    const model = component ? strapi.components[uid as UID.Component] : strapi.contentType(uid as UID.ContentType);
    if (!model || (!component && (!('kind' in model) || model.kind !== 'collectionType' || !model.options?.draftAndPublish))) return;
    const privateNames = model.options && 'privateAttributes' in model.options ? model.options.privateAttributes : [];
    const attr = model.attributes[name];
    if (!attr || !Object.hasOwn(model.attributes, name) || !Array.isArray(privateNames) || privateNames.includes(name)
      || hidden.includes(name) || ('private' in attr && attr.private)) return;
    return attr;
  }
  function relation(uid: string, name: string, target: string, component = false) {
    const attr = get(uid, name, component);
    return attr?.type === 'relation' && 'target' in attr && attr.target === target &&
      ['oneToOne', 'manyToOne', 'oneToMany', 'manyToMany'].includes(attr.relation);
  }
  const scalar = (uid: string, name: string) =>
    ['string', 'text', 'uid', 'enumeration', 'integer'].includes(get(uid, name)?.type ?? '');
  if (!['titleEn', 'titleAr'].every(name => scalar(workUid, name))) return [];
  return policy.flatMap(s => {
    const [root, next] = s.path.split('.');
    const attr = get(workUid, root);
    if (s.component && (attr?.type !== 'component' || attr.component !== s.component || !attr.repeatable)) return [];
    if (s.via && !relation(workUid, root, s.via)) return [];
    if (s.target && !relation(s.component ?? s.via ?? workUid, next ?? root, s.target, !!s.component)) return [];
    const safe = (name: string) => scalar(s.target ?? workUid, name);
    if ((s.target === 'api::material.material' && get(s.target, 'type')?.type !== 'enumeration') ||
        (s.target === 'api::work-type.work-type' && get(s.target, 'slug')?.type !== 'uid')) return [];
    const en = s.en.filter(safe);
    const ar = s.ar.filter(safe);
    if (!en.length || !ar.length || (!s.target && !safe(root))) return [];
    const conditions = s.conditions?.filter(safe);
    const sibling = s.sibling;
    const fields = sibling && s.component && relation(s.component, sibling.name, sibling.target, true)
      ? sibling.fields.filter(name => scalar(sibling.target, name)) : [];
    return [{ ...s, en, ar, conditions, sibling: fields.length && sibling ? { ...sibling, fields } : undefined }];
  });
}

export function checkBindings(fields: Field[], available: Choice[], issue: 'approval' | 'shape' = 'approval') {
  const custom = fields.filter((field): field is Custom => field.visible && field.kind === 'term' && !!field.binding);
  return custom.map(field => {
    const source = available.find(s => acceptsBinding(s, field.binding));
    if (!source) throw new Drift({ key: field.key, path: field.binding.path, problemPath: field.binding.path, issue });
    return { field, source };
  });
}

export function validateLayout(strapi: Core.Strapi, fields: Field[], snapshot?: readonly BoostField[]) {
  checkFields(paths(strapi, snapshot), fields);
  if (!fields.some(f => f.visible && f.kind === 'term' && f.binding)) return [];
  return checkBindings(fields, sources(strapi, snapshot), 'shape');
}
