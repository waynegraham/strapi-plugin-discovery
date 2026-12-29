import { useEffect, useId, useState } from 'react';
import { Modal } from '@strapi/design-system';
import { SlidersHorizontal } from '@strapi/icons';
import { useFetchClient } from '@strapi/strapi/admin';
import styled from 'styled-components';
import type { SourceInventory, SourceSample } from '../../server/src/api/field-sources';
import type { Binding, Field } from '../../server/src/search-core/facets';
import type { Choice } from '../../server/src/projection/facet-sources';
import { acceptsBinding } from '../../shared/facet-binding';
import { bind, FacetBinding } from './FacetBinding';
import type { HelpProps } from './HelpDialog';
import type { Label } from './Overview';

type Props = HelpProps & {
  fields: Field[]; current: Choice[];
  onUpdate: (choices: Choice[], preferred?: string) => void;
};
const names = new Map<string, Parameters<Label>[0]>([
  ['originEn', 'discovery.boost.origin'], ['institution', 'discovery.boost.institution'],
  ['materials', 'discovery.boost.material'], ['themes', 'discovery.boost.theme'],
  ['workType', 'discovery.boost.workType'], ['gallery', 'discovery.boost.gallery'],
  ['gallery.biennale_edition', 'discovery.boost.edition'], ['agentCredits.agent', 'discovery.approval.agent'],
  ['titleEn', 'discovery.boost.title'], ['iabCode', 'discovery.boost.identifier'],
]);
const url = '/discovery/fields/sources';

export function FieldSources({ disabled, ...props }: Props & { disabled: boolean }) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const id = useId();
  const { label, locale } = props;
  const title = label('discovery.approval.manage');
  return <Modal.Root open={open} onOpenChange={value => { if (!saving) setOpen(value); }}>
    <Modal.Trigger aria-controls={open ? id : undefined}>
      <button className="manageSources" disabled={disabled} type="button"><SlidersHorizontal aria-hidden />{title}</button>
    </Modal.Trigger>
    <Modal.Content asChild>
      <div id={id} lang={locale} dir={locale === 'ar' ? 'rtl' : 'ltr'} aria-describedby={undefined}
        style={{ maxWidth: 940 }}>
        <Modal.Header closeLabel={label('discovery.close')}><Modal.Title>{title}</Modal.Title></Modal.Header>
        {open && <Manager {...props} setSaving={setSaving} />}
      </div>
    </Modal.Content>
  </Modal.Root>;
}

function Manager({ label, locale, fields, current, onUpdate, setSaving }: Props & { setSaving: (value: boolean) => void }) {
  const { get, post } = useFetchClient();
  const [initial] = useState(current);
  const [inventory, load] = useState<SourceInventory>();
  const [attempt, retry] = useState(0);
  const [binding, select] = useState<Binding>();
  const [sample, show] = useState<SourceSample>();
  const [confirm, check] = useState(false);
  const [busy, wait] = useState(false);
  const [error, fail] = useState<Parameters<Label>[0]>();
  const [notice, notify] = useState<Parameters<Label>[0]>();
  const number = new Intl.NumberFormat(locale);
  const choice = inventory?.choices.find(c => c.path === binding?.path);
  const source = inventory?.eligible.find(s => s.path === binding?.path);
  const usage = inventory?.usage.find(item => item.path === binding?.path);
  const editing = fields.some(f => f.kind === 'term' && f.binding && f.binding.path === binding?.path);
  const impact = editing || !!usage?.active.length || !!usage?.drafts;
  const invalid = binding?.where && !binding.where.equals.trim();
  const unchanged = !!choice?.fixed && !!binding && acceptsBinding(choice, binding);
  const blocked = impact && !confirm;

  function change(value?: Binding) {
    select(value);
    show(undefined);
    notify(undefined);
    check(false);
  }
  function report(e: unknown) {
    const status = (e as { status?: number }).status;
    fail(status === 409 ? 'discovery.approval.stale' : status === 429 ? 'discovery.limited' : 'discovery.fieldFailure');
  }
  useEffect(() => {
    let ignore = false;
    fail(undefined);
    void get<SourceInventory>(url).then(({ data }) => {
      if (ignore) return;
      load(data);
      if (JSON.stringify(data.choices) !== JSON.stringify(initial)) onUpdate(data.choices);
      const first = data.eligible.find(s => !data.choices.some(c => c.path === s.path)) ?? data.eligible[0];
      change(first && bind(data.choices.find(c => c.path === first.path) ?? first));
    }).catch(e => { if (!ignore) report(e); });
    return () => { ignore = true; };
  }, [get, attempt, initial, onUpdate]);

  async function act(action: 'preview' | 'approve' | 'remove' | 'default') {
    if (busy || !inventory || !binding) return;
    wait(true);
    setSaving(action !== 'preview');
    notify(undefined);
    try {
      if (action === 'preview') {
        show((await post<SourceSample>(url + '/preview', { release: inventory.release, binding })).data);
        return;
      }
      const { path } = binding;
      const { data } = await post<SourceInventory>(url, {
        action, version: inventory.version, confirm, ...(action === 'approve' ? { binding } : { path }),
      });
      const current = data.choices.find(c => c.path === path);
      load(data);
      change(bind(current ?? data.eligible.find(s => s.path === path)!));
      onUpdate(data.choices, current?.path);
      notify(current ? 'discovery.approval.saved' : 'discovery.approval.removed');
    } catch (e) { report(e); }
    finally { wait(false); setSaving(false); }
  }

  return <Body className="manageBody">
    {error ? <div role="alert">{label(error)} <button onClick={() => {
      load(undefined);
      retry(n => n + 1);
    }}>{label('discovery.reload')}</button></div> : !inventory ? <p role="status">{label('discovery.approval.loading')}</p> :
      !inventory.eligible.length ? <p>{label('discovery.approval.empty')}</p> : <>
        <p>{label(inventory.local ? 'discovery.approval.local' : 'discovery.approval.live')}</p>
        <div className="split">
          <div className="sourceList" role="group" aria-label={label('discovery.sourceField')}>
            {inventory.eligible.map(item => {
              const current = inventory.choices.find(c => c.path === item.path);
              const title = names.get(item.path);
              return <button type="button" key={item.path} data-path={item.path} disabled={busy}
                aria-pressed={item.path === binding?.path} onClick={() => change(bind(current ?? item))}>
                <span>{title ? label(title) : label(item.target ? 'discovery.relatedCollection' : 'discovery.sourceField')}
                  <small data-approved={!!current}>{label(current ? 'discovery.approval.approved' : 'discovery.approval.pending')}</small>
                </span>
                <bdi dir="ltr">{item.path}</bdi>
              </button>;
            })}
          </div>
          {source && binding && <fieldset disabled={busy} aria-busy={busy}>
            <h3>{label('discovery.sourceCollection')} · <bdi dir="ltr">Work / {binding.path}</bdi></h3>
            <FacetBinding managing sources={inventory.eligible} binding={binding} label={label} change={change} />
            {(!!source.conditions?.length || source.sibling) && <p>{label('discovery.builderHelp.condition')}</p>}
            <button className="sampleSource" disabled={!!invalid} onClick={() => act('preview')}>
              {label('discovery.approval.preview')}</button>
            <div role="status">
              {busy && label('discovery.approval.loading')}
              {sample && <div className="sourceValues">
                <strong>{label('discovery.approval.coverage')} · <bdi dir="ltr">{number.format(sample.works)} / {number.format(sample.total)}</bdi></strong>
                {!!sample.works && <p>{label('discovery.approval.top')}</p>}
                {sample.works ? <div className="paired">{(['en','ar'] as const).map(lang =>
                  <div key={lang} lang={lang} dir={lang === 'ar' ? 'rtl' : 'ltr'}>
                    <strong>{lang === 'ar' ? 'العربية' : 'English'}</strong>
                    {sample[lang].map(item => <div className="value" key={item.id}>
                      <bdi lang={item.locale}>{item.label}</bdi><span>{number.format(item.count)}</span>
                    </div>)}
                  </div>)}</div> : <p>{label('discovery.approval.noValues')}</p>}
              </div>}
              {notice && <p className="sourceSaved">{label(notice)}</p>}
            </div>
            {impact && usage && <div className="impact">
              <strong>{label('discovery.approval.impact')}</strong>
              {editing && <p>{label('discovery.approval.editing')}</p>}
              {!!usage.active.length && <p>{label('discovery.approval.active')} · {usage.active.map((field, i) =>
                <bdi key={i}>{field[locale]} </bdi>)}</p>}
              {!!usage.drafts && <p>{label('discovery.approval.drafts')} · {number.format(usage.drafts)}</p>}
              <label><input type="checkbox" checked={confirm} onChange={e => check(e.target.checked)} />
                {label('discovery.approval.confirm')}</label>
            </div>}
            <div className="actions">
              <button className="approveSource" disabled={blocked || !!invalid || unchanged} onClick={() => act('approve')}>
                {label(choice?.fixed ? 'discovery.approval.update' : choice ? 'discovery.approval.pin' : 'discovery.approval.approve')}
              </button>
              {choice && <button className="removeSource" disabled={blocked} onClick={() => act('remove')}>
                {label('discovery.approval.remove')}</button>}
              {!source.requiresApproval && (!choice || choice.fixed) && <button disabled={blocked} onClick={() => act('default')}>
                {label('discovery.approval.restore')}</button>}
            </div>
            <p>{label(choice && !choice.fixed ? 'discovery.approval.flexible' : 'discovery.approval.effect')}</p>
          </fieldset>}
        </div>
      </>}
  </Body>;
}

const Body = styled.div`
  --ink:${({ theme }) => theme.colors.neutral800};
  --line:${({ theme }) => theme.colors.neutral200};
  --paper:${({ theme }) => theme.colors.neutral0};
  --muted:${({ theme }) => theme.colors.neutral600};
  --accent:${({ theme }) => theme.colors.primary600};
  --tint:${({ theme }) => theme.colors.primary100};
  color:var(--ink);font-size:14px;line-height:1.5;overflow:auto;overscroll-behavior:contain;
  overflow-wrap:anywhere;padding:20px;
  &, & * {box-sizing:border-box}
  h3,strong,label {font-weight:600}
  small {font-size:12px;color:var(--muted)}
  button,input,select {font:inherit;color:inherit}
  button,input:not([type=checkbox]),select {border:1px solid var(--line);border-radius:6px;background:var(--paper);
    padding:8px 10px;min-width:0}
  button {cursor:pointer;font-weight:600;color:var(--accent)}
  button:not(:disabled):hover {border-color:var(--accent)}
  button:disabled {opacity:.55;cursor:default}
  :focus-visible {outline:2px solid var(--accent);outline-offset:2px}
  .split {display:grid;grid-template-columns:minmax(230px,32%) minmax(0,1fr);gap:20px;margin-top:16px;align-items:start}
  .sourceList {display:grid;grid-template-columns:minmax(0,1fr);gap:4px;max-height:min(52vh,520px);overflow:auto;padding:4px}
  .sourceList button {text-align:start;color:var(--ink);border-color:transparent}
  .sourceList button[aria-pressed=true] {border-color:var(--accent);background:var(--tint)}
  .sourceList span,.value,.relationTarget {display:flex;align-items:baseline;gap:6px;justify-content:space-between;flex-wrap:wrap}
  .sourceList bdi,.relationTarget,fieldset p {font-size:13px;font-weight:400;color:var(--muted)}
  .sourceList small[data-approved=true] {color:${({ theme }) => theme.colors.success700}}
  fieldset,.bindingBuilder {display:grid;gap:12px;min-width:0}
  fieldset {border:0;background:var(--paper);border-inline-start:1px solid var(--line);padding:6px 0;padding-inline-start:20px}
  h3 {font-size:16px}
  .paired {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
  input:not([type=checkbox]),select {display:block;width:100%;font-weight:400;margin-top:4px}
  .sampleSource {justify-self:start}
  .sourceValues,.impact,.sourceSaved {padding:12px;border-radius:6px;background:${({ theme }) => theme.colors.neutral100}}
  .sourceValues .paired,.impact label {margin-top:8px}
  .sourceValues .paired > div {padding:10px;background:var(--paper);border-radius:4px}
  .value span {font-variant-numeric:tabular-nums;font-weight:600;color:var(--muted)}
  .value {margin-top:4px}
  .impact {background:${({ theme }) => theme.colors.warning100}}
  .impact label {display:flex;align-items:start;gap:8px}
  .impact input {margin-block-start:4px;flex:none}
  .actions {display:flex;gap:8px;flex-wrap:wrap;border-top:1px solid var(--line);padding-top:14px}
  .approveSource {background:var(--accent);color:var(--paper);border-color:var(--accent)}
  .removeSource {color:${({ theme }) => theme.colors.danger700}}
  .sourceSaved {color:var(--ink);background:${({ theme }) => theme.colors.success100}}
  @media(max-width:720px) {
    padding:12px;
    .split {grid-template-columns:minmax(0,1fr);gap:12px}
    .sourceList {max-height:160px}
    fieldset {padding:4px;border:0}
  }
  @media(max-width:480px) { .paired {grid-template-columns:minmax(0,1fr)} }
`;
