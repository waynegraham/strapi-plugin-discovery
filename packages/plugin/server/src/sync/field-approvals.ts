import type { Core } from '@strapi/strapi';
import { z } from 'zod';
import { binding, fieldPath, type Field } from '../search-core/facets';
import type { BoostField } from '../search-core/ranking';
import { acceptsBinding } from '../../../shared/facet-binding';
import { checkBindings, sources, type Choice } from '../projection/facet-sources';
import { hash } from './state';
import type { Catalog } from './release';

export const decision = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('approve'), binding }),
  z.strictObject({ action: z.literal('remove'), path: fieldPath }),
  z.strictObject({ action: z.literal('default'), path: fieldPath }),
]);
export function pathOf(change: z.infer<typeof decision>) {
  return change.action === 'approve' ? change.binding.path : change.path;
}

const stored = z.strictObject({
  id: z.uuid(), actor: z.string().regex(/^admin:[0-9]+$/), at: z.iso.datetime(),
  rules: z.array(decision).refine(rows => new Set(rows.map(pathOf)).size === rows.length),
});

// Approval controls new drafts. Published layouts and rollback always use
// their immutable bindings, rechecked against the server's current policy.
export async function fieldPolicy(strapi: Core.Strapi, stream: string, snapshot?: readonly BoostField[]) {
  const store = strapi.store({ type: 'plugin', name: 'discovery', key: 'field-approvals-' + hash(stream) });
  const raw = await store.get({});
  const state = raw === null ? undefined : stored.parse(raw);
  const rules = state?.rules ?? [];
  const eligible = sources(strapi, snapshot);
  const choices: Choice[] = [];
  for (const source of eligible) {
    const rule = rules.find(row => pathOf(row) === source.path);
    if (rule?.action === 'approve') {
      if (acceptsBinding(source, rule.binding)) choices.push({ ...source, fixed: rule.binding });
    } else if (!source.requiresApproval && rule?.action !== 'remove') choices.push(source);
  }
  return { eligible, choices, id: state?.id, rules,
    write: (value: z.infer<typeof stored>) => store.set({ value: stored.parse(value) }) };
}

export async function checkApprovals(strapi: Core.Strapi, catalog: Catalog, fields: Field[]) {
  if (!fields.some(f => f.visible && f.kind === 'term' && f.binding)) return;
  const { choices } = await fieldPolicy(strapi, catalog.stream, catalog.snapshot?.boostFields);
  checkBindings(fields, choices);
}
