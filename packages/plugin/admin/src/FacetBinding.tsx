import { acceptsBinding } from '../../shared/facet-binding';
import type { Binding, Term } from '../../server/src/search-core/facets';
import type { Choice } from '../../server/src/projection/facet-sources';
import type { Label } from './Overview';

export function bind(source: Choice): Binding {
  return source.fixed ?? { path: source.path, target: source.target, en: source.en[0], ar: source.ar[0] };
}

export function FacetBinding({ sources, binding, label, change, managing = false }: {
  sources: Choice[]; managing?: boolean; binding: Binding; label: Label; change: (binding: Binding) => void;
}) {
  const source = sources.find(s => s.path === binding.path && s.target === binding.target);
  const sibling = source?.sibling;
  const conditions = [...source?.conditions ?? [], ...sibling?.fields.map(name => sibling.name + '.' + name) ?? []];
  const where = binding.where;
  return <div className="inputs bindingBuilder">
    {!managing && <label>{label('discovery.sourceField')}
      <select dir="ltr" value={source?.path ?? ''} onChange={e => change(bind(sources.find(s => s.path === e.target.value)!))}>
        {!source && <option value="" disabled>{binding.path}</option>}
        {sources.map(s => <option key={s.path} value={s.path}>{s.path}</option>)}
      </select>
    </label>}
    {source && <>
      {source.target && <div className="relationTarget">{label('discovery.relatedCollection')}
        <bdi dir="ltr">{source.target}</bdi></div>}
      <div className="paired">{(['en', 'ar'] as const).map(lang =>
        <label key={lang}>{label(lang === 'en' ? 'discovery.displayEn' : 'discovery.displayAr')}
          <select disabled={!!source.fixed} dir="ltr" value={binding[lang]} onChange={e => change({ ...binding, [lang]: e.target.value })}>
            {!source[lang].includes(binding[lang]) && <option disabled>{binding[lang]}</option>}
            {source[lang].map(name => <option key={name}>{name}</option>)}
          </select></label>)}</div>
      {(!!conditions.length || where) && <div className={where ? 'paired' : ''}>
        <label>{label('discovery.condition')}
          <select disabled={!!source.fixed} dir="ltr" value={where?.field ?? ''} onChange={e => change({ ...binding,
            where: e.target.value ? { field: e.target.value, equals: '' } : undefined })}>
            <option value="">{label('discovery.noCondition')}</option>
            {where && !conditions.includes(where.field) && <option disabled>{where.field}</option>}
            {conditions.map(name => <option key={name}>{name}</option>)}
          </select></label>
        {where && <label>{label('discovery.equals')}
          <input disabled={!!source.fixed} type="text" dir="auto" value={where.equals} maxLength={100}
            onChange={e => change({ ...binding, where: { ...where, equals: e.target.value } })} /></label>}
      </div>}
      {source.fixed && (acceptsBinding(source, binding) ? <small>{label('discovery.approval.locked')}</small> :
        <button className="link" type="button" onClick={() => change(bind(source))}>
          {label('discovery.approval.apply')}</button>)}
    </>}
  </div>;
}

export function Presentation({ field, label, edit }: { field: Term; label: Label; edit: (field: Term) => void }) {
  return <div className="paired">
    <label>{label('discovery.control')}
      <select value={field.control ?? 'checkbox'} onChange={e => edit({ ...field,
        control: e.target.value === 'searchable' ? 'searchable' : 'checkbox' })}>
        <option value="checkbox">{label('discovery.checkboxes')}</option>
        <option value="searchable">{label('discovery.searchable')}</option>
      </select></label>
    <label>{label('discovery.sortBy')}
      <select value={field.sort ?? 'count'} onChange={e => edit({ ...field, sort: e.target.value === 'label' ? 'label' : 'count' })}>
        <option value="count">{label('discovery.resultCount')}</option>
        <option value="label">{label('discovery.byLabel')}</option>
      </select></label>
  </div>;
}
