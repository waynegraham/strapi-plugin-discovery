import type { Binding } from '../server/src/search-core/facets';
import type { Choice } from '../server/src/projection/facet-sources';

// Keep editor feedback and server-side validation identical. An approved
// condition must match exactly, including whether a condition exists.
export function acceptsBinding(source: Choice, binding: Binding) {
  const { path, target, en, ar, where } = binding;
  const { sibling, fixed } = source;
  return source.path === path && source.target === target && source.en.includes(en) && source.ar.includes(ar)
    && (!where || source.conditions?.includes(where.field) ||
      sibling?.fields.some(f => sibling.name + '.' + f === where.field))
    && (!fixed || (fixed.en === en && fixed.ar === ar && fixed.where?.field === where?.field &&
      fixed.where?.equals === where?.equals));
}
