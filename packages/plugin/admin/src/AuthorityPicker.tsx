import { useEffect, useId, useRef, useState } from 'react';
import { useFetchClient } from '@strapi/strapi/admin';
import styled from 'styled-components';
import type { AuthorityResults } from '../../server/src/api/authorities';
import type { Rule } from '../../server/src/search-core/vocabulary';
import type { Label } from './Overview';

type Option = AuthorityResults['options'][number];
type Lookup = { query: string; data?: AuthorityResults; error?: Parameters<Label>[0] };
type Props = {
  rule: Rule; release: string; locale: 'ar' | 'en'; label: Label; recheck: boolean;
  update: (value: string) => void; verify: (id?: string) => void;
};

const Picker = styled.div`
  display:grid;gap:6px;min-width:0;overflow-wrap:anywhere;
  .records {display:grid;gap:6px;max-height:186px;overflow:auto;padding:5px;margin:-5px}
  .record {display:grid;gap:2px;padding:9px 12px;background:white;border:1px solid var(--rule);
    border-radius:7px;text-align:start;color:var(--ink);font-size:13px;min-width:0}
  button.record:hover,button.record:focus-visible {border-color:var(--accent);background:var(--surface)}
  [data-selected] {background:var(--tint);border-color:var(--accent-border);color:var(--accent)}
  .record bdi[dir=ltr] {font:12px/1.5 ui-monospace,monospace;color:var(--sub);justify-self:start}
  small {display:block;line-height:1.5}
  .problem {color:#933429}
  .link {justify-self:start}
`;

// Keyed by rule and scope in the form. A previous response must never confirm a
// different target, even if a search finishes after the user changes scope.
export function AuthorityPicker({ rule: { scope, to }, release, locale, label, recheck, update, verify }: Props) {
  const { post } = useFetchClient();
  const input = useRef<HTMLInputElement>(null);
  const hint = useId();
  const status = useId();
  const [lookup, setLookup] = useState<Lookup>();
  const [attempt, retry] = useState(0);
  const current = lookup?.query === to ? lookup : undefined;
  const options = current?.data?.options;
  const selected = options?.find(item => item.documentId === to);
  const missing = options?.length === 0;

  useEffect(() => {
    if (recheck) {
      setLookup(undefined);
      retry(n => n + 1);
    }
  }, [recheck]);

  useEffect(() => {
    verify(selected?.documentId);
    if (selected) return;
    let ignore = false;
    const timer = window.setTimeout(() => {
      void post<AuthorityResults>('/discovery/vocabulary/authorities', { release, scope, locale, query: to })
        .then(({ data }) => { if (!ignore) setLookup({ query: to, data }); })
        .catch(error => {
          if (!ignore) setLookup({ query: to, error: error.status === 409 ? 'discovery.termsChanged'
            : error.status === 429 ? 'discovery.limited' : 'discovery.authorityError' });
        });
    }, to ? 300 : 0);
    return () => { ignore = true; window.clearTimeout(timer); };
  }, [post, release, scope, locale, to, attempt, selected, verify]);

  function choose(item: Option) {
    setLookup({ query: item.documentId, data: { options: [item], more: false } });
    verify(item.documentId);
    update(item.documentId);
    input.current?.focus();
  }
  function record(item: Option) {
    const other = locale === 'ar' ? 'en' : 'ar';
    const primary = item.label[locale] ? locale : other;
    return <>
      <strong><bdi lang={primary}>{item.label[primary]}</bdi>
        {primary === locale && item.label[other] && <> · <bdi lang={other}>{item.label[other]}</bdi></>}</strong>
      <bdi dir="ltr">{item.documentId}</bdi>
    </>;
  }

  return <Picker className="authorityPicker">
    <label>{label('discovery.authoritySearch')}
      <input ref={input} type="search" name="to" dir={selected ? 'ltr' : 'auto'} value={to} maxLength={255}
        autoComplete="off" spellCheck={false} aria-describedby={hint + ' ' + status} aria-invalid={missing && !!to}
        onChange={event => { setLookup(undefined); update(event.target.value); }} />
    </label>
    <small id={hint}>{label('discovery.authorityHint')}</small>
    <div id={status} role="status" aria-atomic="true">
      <small className={current?.error || missing ? 'problem' : ''}>
        {label(current?.error ?? (!current ? 'discovery.authorityLooking' : selected ? 'discovery.authorityMatch'
          : missing ? 'discovery.authorityMissing' : 'discovery.authorityChoose'))}
      </small>
      {selected && <div className="record" data-selected>{record(selected)}</div>}
    </div>
    {current?.error && <button type="button" className="link" onClick={() => {
      setLookup(undefined); retry(n => n + 1); input.current?.focus();
    }}>{label('discovery.retry')}</button>}
    {!selected && !!options?.length && <div className="records">
      {options.map(item => <button type="button" key={item.documentId} className="record" data-authority
        onClick={() => choose(item)}>{record(item)}</button>)}
    </div>}
    {current?.data?.more && !selected && <small>{label('discovery.authorityMore')}</small>}
  </Picker>;
}
