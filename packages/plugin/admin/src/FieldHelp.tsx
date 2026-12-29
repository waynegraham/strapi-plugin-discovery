import type { Field } from '../../server/src/search-core/facets';
import type { Choice } from '../../server/src/projection/facet-sources';
import { HelpDialog, type HelpProps } from './HelpDialog';

export function FieldsHelp({ label, locale, canSave, addProblem }: HelpProps & {
  canSave: boolean; addProblem?: 'discovery.noSources' | 'discovery.facetLimit';
}) {
  return <HelpDialog label={label} locale={locale} title={label('discovery.fieldsHelp.title')}>
    <p>{label('discovery.fieldsHelp.intro')}</p>
    <dl>
      <div><dt>{label('discovery.visible')}</dt><dd>{label('discovery.fieldsHelp.visibility')}</dd></div>
      <div><dt>{label('discovery.fieldsHelp.order')}</dt><dd>{label('discovery.fieldsHelp.move')}
        <div className="terms"><bdi dir="ltr">Alt / ⌥ + ↑</bdi><bdi dir="ltr">Alt / ⌥ + ↓</bdi></div>
      </dd></div>
      {canSave && <div><dt>{label('discovery.approval.manage')}</dt>
        <dd>{label('discovery.approval.help')}</dd>
      </div>}
      {canSave && <div><dt>{label('discovery.addFacet')}</dt>
        <dd>{label(addProblem ?? 'discovery.fieldsHelp.custom')}</dd>
      </div>}
      <div><dt>{label('discovery.fieldsHelp.unavailable')}</dt><dd>{label('discovery.fieldsHelp.repair')}</dd></div>
    </dl>
    <p className="preview">{label(canSave ? 'discovery.fieldsHelp.save' : 'discovery.fieldsHelp.reset')}</p>
  </HelpDialog>;
}

export function FacetHelp({ label, locale, field, sources }: HelpProps & { field: Field; sources: Choice[] }) {
  const binding = field.kind === 'term' ? field.binding : undefined;
  const source = binding && sources.find(s => s.path === binding.path && s.target === binding.target);
  const creator = source?.path === 'agentCredits.agent' && source.sibling?.name === 'agent_role'
    && source.sibling.fields.includes('labelEn');
  const title = field.kind === 'range' ? 'discovery.yearHelp.title'
    : binding ? 'discovery.builderHelp.title' : 'discovery.termHelp.title';
  return <HelpDialog label={label} locale={locale} title={label(title)}>
    <p>{label('discovery.facetHelp.labels')}</p>
    <dl>
      {binding ? <>
        <div><dt>{label('discovery.sourceField')}</dt><dd>{label(source?.fixed ? 'discovery.approval.locked' : 'discovery.builderHelp.source')}</dd></div>
        {!source?.fixed && (source?.conditions?.length || source?.sibling || binding.where) ? <div>
          <dt>{label('discovery.condition')}</dt>
          <dd>{label('discovery.builderHelp.condition')}
            {creator && <>
              <p>{label('discovery.builderHelp.creator')}</p>
              <div className="terms">
                <bdi dir="ltr">agentCredits.agent</bdi>
                <bdi dir="ltr">agent_role.labelEn</bdi>
                <bdi lang="en" dir="ltr">Creator</bdi>
              </div>
            </>}
          </dd>
        </div> : null}
      </> : <div><dt>{label('discovery.sourcePath')}</dt><dd>{label('discovery.facetHelp.path')}</dd></div>}
      {field.kind === 'range' ? <>
        <div><dt>{label('discovery.year')}</dt><dd>{label('discovery.yearHelp.bounds')}</dd></div>
        <div><dt>{label('discovery.yearHelp.matches')}</dt><dd>{label('discovery.yearHelp.overlap')}</dd></div>
      </> : <>
        <div><dt>{label('discovery.control')}</dt><dd>{label('discovery.termHelp.control')}</dd></div>
        <div><dt>{label('discovery.sortBy')}</dt><dd>{label('discovery.termHelp.sort')}</dd></div>
        <div><dt>{label('discovery.bucketLimit')}</dt><dd>{label('discovery.termHelp.limit')}</dd></div>
        <div><dt>{label('discovery.fallback')}</dt><dd>{label('discovery.termHelp.fallback')}</dd></div>
      </>}
    </dl>
    <p className="preview">{label(field.kind === 'range' ? 'discovery.yearHelp.example'
      : binding ? 'discovery.builderHelp.remove' : 'discovery.termHelp.example')}</p>
  </HelpDialog>;
}

export function FacetPreviewHelp({ label, locale }: HelpProps) {
  return <HelpDialog label={label} locale={locale} title={label('discovery.facetPreviewHelp.title')}>
    <p>{label('discovery.facetPreviewHelp.intro')}</p>
    <dl>
      <div><dt>{label('discovery.resultCount')}</dt><dd>{label('discovery.facetPreviewHelp.counts')}</dd></div>
      <div><dt>{label('discovery.findValue')}</dt><dd>{label('discovery.facetPreviewHelp.find')}</dd></div>
      <div><dt>{label('discovery.year')}</dt><dd>{label('discovery.facetPreviewHelp.years')}</dd></div>
      <div><dt>{label('discovery.facetPreviewHelp.missing')}</dt><dd>{label('discovery.facetPreviewHelp.check')}</dd></div>
    </dl>
    <p className="preview">{label('discovery.facetPreviewHelp.playground')}</p>
  </HelpDialog>;
}
