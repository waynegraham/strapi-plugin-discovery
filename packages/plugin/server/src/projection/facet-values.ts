import type { Core } from '@strapi/strapi';
import { z } from 'zod';
import type { Input } from '../api/contract';
import type { Match, Value } from '../api/results';
import { hash } from '../sync/state';
import { plainText, workUid } from './almadar';
import { documentId } from './document';
import type { prepareSnapshot } from '../api/snapshot';
import { snapshotKinds, type validateLayout } from './facet-sources';

type Selections = ReturnType<typeof validateLayout>;
type Values = NonNullable<Match['values']>;
type Selection = { fields: string[]; populate: Record<string, Selection> };
type Row = Record<string, unknown>;
const published = z.object({ documentId, publishedAt: z.union([z.date(), z.iso.datetime({ offset: true })]) });

function rows(value: unknown): Row[] {
  if (value == null) return [];
  const records = Array.isArray(value) ? value : [value];
  return records.map(row => {
    if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error('Invalid facet row');
    return row as Row;
  });
}

function text(value: unknown) {
  if (typeof value === 'number' && Number.isSafeInteger(value)) return String(value);
  return plainText(z.string().nullish().parse(value));
}

// Build one narrow populate tree per batch from verified bindings. An agent
// and its role must be tested on the same credit, never across siblings.
function select(selections: Selections) {
  const root: Selection = { fields: ['documentId', 'publishedAt', 'titleEn', 'titleAr'], populate: {} };
  function child(parent: Selection, name: string, component = false) {
    if (Object.hasOwn(parent.populate, name)) return parent.populate[name];
    return parent.populate[name] = { fields: component ? ['id'] : ['documentId', 'publishedAt'], populate: {} };
  }
  for (const { field: { binding: b }, source } of selections) {
    const [first, next] = source.path.split('.');
    const parent = next ? child(root, first, !!source.component) : root;
    const target = source.target ? child(parent, next ?? first) : root;
    target.fields.push(b.en, b.ar);
    if (source.target === 'api::material.material') target.fields.push('type');
    if (source.target === 'api::work-type.work-type') target.fields.push('slug');
    if (b.where) {
      const [name, attr] = b.where.field.split('.');
      if (attr) child(parent, name).fields.push(attr);
      else target.fields.push(name);
    }
  }
  return root;
}

function project(work: Row, selections: Selections): Values {
  const result: Values = {};
  const en = text(work.titleEn);
  const ar = text(work.titleAr);
  if (!en && !ar) return result;
  for (const { field, source } of selections) {
    const { binding } = field;
    const [first, next] = source.path.split('.');
    const values = new Map<string, Value>();
    for (const parent of next ? rows(work[first]) : [work]) {
      if (source.via && !published.safeParse(parent).success) continue;
      const { where } = binding;
      if (where?.field.includes('.')) {
        const [relation, attr] = where.field.split('.');
        if (!rows(parent[relation]).some(r => published.safeParse(r).success && text(r[attr]) === where.equals)) continue;
      }
      for (const target of source.target ? rows(parent[next ?? first]) : [work]) {
        const record = published.safeParse(target);
        if (!record.success || (where && !where.field.includes('.') && text(target[where.field]) !== where.equals)) continue;
        if (source.target === 'api::material.material' && target.type !== 'medium') continue;
        if (source.target === 'api::work-type.work-type' &&
            (typeof target.slug !== 'string' || ['', 'object', 'story'].includes(target.slug.trim()))) continue;
        const label = { en: en ? text(target[binding.en]) : undefined, ar: ar ? text(target[binding.ar]) : undefined };
        if (!label.en && !label.ar) continue;
        // Do not conflate different authorities with the same name. A scalar
        // has no independent identity, so use its exact public language pair.
        const id = source.target ? record.data.documentId : hash([source.path, label])!;
        values.set(id, { documentId: id, label });
      }
    }
    result[field.key] = [...values.values()].sort((a, b) => a.documentId < b.documentId ? -1 : 1);
  }
  return result;
}

type Frozen = Pick<Awaited<ReturnType<typeof prepareSnapshot>>, 'records' | 'credits'>;

// Only the frozen projection supplies labels in the viewer. The projection
// already gates localized values on the Work's available languages.
function frozenValues(snapshot: Frozen, id: string, fields: Selections): Values {
  const work = snapshot.records.get(id)?._source;
  if (!work) throw new Error('Missing snapshot Work');
  const result: Values = {};
  for (const { field, source } of fields) {
    const { path } = source;
    const { where } = field.binding;
    const kind = snapshotKinds[path];
    const values: Value[] = [];
    function add(label: Value['label'], authorityId?: string) {
      if (!label.en && !label.ar) return;
      const documentId = authorityId ?? hash([path, { en: label.en, ar: label.ar }])!;
      values.push({ label, documentId });
    }
    if (path === 'titleEn') add(work.title);
    else if (path === 'iabCode') add(Object.fromEntries(work.availableLocales.map(lang => [lang, work.identifier])));
    else for (const item of work.authorities ?? []) {
      if (item.kind !== kind) continue;
      if (where && !snapshot.credits.get(id)?.some(c => c.id === item.documentId && c.role === where.equals)) continue;
      add(item.label, source.target ? item.documentId : undefined);
    }
    result[field.key] = values;
  }
  return result;
}

export function facetReader(strapi: Core.Strapi, selections: Selections, filters: Input['filters'], snapshot?: Frozen) {
  const selected = selections.filter(({ field }) => filters[field.key]);
  const accepts = (values: Values) => selected.every(({ field }) =>
    values[field.key]?.some(v => filters[field.key]!.includes(v.documentId)));
  async function batch(fields: Selections, ids?: string[], after?: string) {
    if (snapshot && ids) return new Map(ids.map(id => [id, frozenValues(snapshot, id, fields)]));
    const records = await strapi.documents(workUid).findMany({
      ...select(fields), status: 'published', limit: 100, sort: ['documentId:asc'],
      filters: ids ? { documentId: { $in: ids } } : after ? { documentId: { $gt: after } } : {},
    });
    const result = new Map<string, Values>();
    for (const work of records) {
      const { documentId: id } = published.parse(work);
      if ((ids && !ids.includes(id)) || result.has(id)) throw new Error('Unexpected facet document');
      result.set(id, project(work, fields));
    }
    return result;
  }

  // Restrict both ranked branches before the candidate limit. Only selected
  // custom filters need an inventory scan. Reads for buckets use hit IDs.
  async function eligibleIds() {
    if (!selected.length) return;
    const ids: string[] = [];
    if (snapshot) {
      for (const id of snapshot.records.keys()) if (accepts(frozenValues(snapshot, id, selected))) ids.push(id);
      return ids;
    }
    let after: string | undefined;
    for (;;) {
      const page = await batch(selected, undefined, after);
      for (const [id, values] of page) if (accepts(values)) ids.push(id);
      if (page.size < 100) return ids;
      const last = [...page.keys()].at(-1)!;
      if (last === after) throw new Error('Incomplete facet scan');
      after = last;
    }
  }

  async function attach(matches: Match[]) {
    if (!selections.length) return matches;
    const result: Match[] = [];
    for (let i = 0; i < matches.length; i += 100) {
      const page = matches.slice(i, i + 100);
      const records = await batch(selections, page.map(m => m.source.documentId));
      for (const match of page) {
        const values = records.get(match.source.documentId);
        if (values && accepts(values)) result.push({ ...match, values });
      }
    }
    return result;
  }

  return { eligibleIds, attach };
}
