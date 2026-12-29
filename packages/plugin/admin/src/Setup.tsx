import { useEffect, useState } from 'react';
import { Main } from '@strapi/design-system';
import { useFetchClient, useRBAC } from '@strapi/strapi/admin';
import { useIntl } from 'react-intl';
import { Link } from 'react-router-dom';
import styled from 'styled-components';
import type { Label } from './Overview';
import en from './translations/en.json';
import { connectionIndicator, Screen } from './styles';

type Options = {
  active: string | null; ids: string[]; timeoutMs: number; prefix: string | null; synchronized: boolean; snapshot: boolean;
};
type Status = 'connected' | 'unconfigured' | 'unavailable';
type Report = {
  read: Status; indexing: Status; version: string | null; compatible: boolean;
  state: 'empty' | 'ready' | 'conflict' | 'unavailable' | 'locked' | 'unbound' | 'synchronized';
  generation?: string; epoch?: number;
};

export default function Setup() {
  const { locale, formatMessage } = useIntl();
  const label: Label = key => formatMessage({ id: key, defaultMessage: en[key] });
  const { get, post } = useFetchClient();
  const { allowedActions, isLoading } = useRBAC(['view', 'operate'].map(action => ({
    action: 'plugin::discovery.' + action, subject: null,
  })));
  const allowed = allowedActions.canView && allowedActions.canOperate;
  const [options, load] = useState<Options>();
  const [id, select] = useState('');
  const [report, show] = useState<Report>();
  const [confirmation, type] = useState('');
  const [busy, wait] = useState(false);
  const [message, announce] = useState<Parameters<Label>[0]>();
  const [reload, refresh] = useState(0);

  useEffect(() => {
    if (!allowed) return;
    let stopped = false;
    void get<Options>('/discovery/setup').then(({ data }) => {
      if (stopped) return;
      load(data);
      select(data.active ?? data.ids[0] ?? '');
      announce(undefined);
    }).catch(() => { if (!stopped) announce('discovery.setupFailure'); });
    return () => { stopped = true; };
  }, [allowed, get, reload]);

  async function act(kind: 'check' | 'provision' | 'scan') {
    if (busy || !id) return;
    wait(true);
    announce(undefined);
    try {
      if (kind === 'scan') {
        await post('/discovery/operations/reconcile', { epoch: report?.epoch });
        announce('discovery.healthSuccess');
      } else {
        if (kind === 'check') show(undefined);
        const { data } = await post<Report>('/discovery/setup/' + kind,
          kind === 'check' ? { id } : { id, confirm: confirmation });
        show(data);
        if (kind === 'provision' && options) load({ ...options, active: id });
      }
    } catch (error) {
      show(undefined);
      announce((error as { status?: number })?.status === 429 ? 'discovery.limited' : 'discovery.setupFailure');
    } finally {
      type('');
      wait(false);
    }
  }

  const selected = options?.active === id && report;
  const connection = !selected ? 'neutral' : [selected.read, selected.indexing].includes('unavailable') ? 'error'
    : [selected.read, selected.indexing].includes('unconfigured') ? 'warning' : 'active';
  const prepare = report?.state === 'empty' || report?.state === 'unbound';
  const live = report?.state === 'synchronized';
  return <Main>
    <Panel lang={locale} dir={locale === 'ar' ? 'rtl' : 'ltr'} className="setup">
      <header>
        <div>
          <Link to="/plugins/discovery">{label('discovery.name')}</Link>
          <h1>{label('discovery.setup')}</h1>
        </div>
        <bdi dir="ltr">OpenSearch</bdi>
      </header>
      {!isLoading && !allowed && <p role="alert">{label('discovery.setupAccess')}</p>}
      {allowed && <div aria-busy={busy}>
        {message && <p role={message === 'discovery.healthSuccess' ? 'status' : 'alert'}>
          {label(message)} {!options && <button onClick={() => refresh(n => n + 1)}>{label('discovery.retry')}</button>}
        </p>}
        {options ? <>
          <section>
            <h2>{label('discovery.setupProfile')}</h2>
            <p>{label(id ? 'discovery.setupIntro' : 'discovery.setupDisabled')}</p>
            {id && <>
              <div className="controls">
                <select aria-label={label('discovery.setupProfile')} value={id} dir="ltr" disabled={busy}
                  onChange={event => { select(event.target.value); show(undefined); type(''); announce(undefined); }}>
                  {options.ids.map(value => <option key={value} value={value}>{value}</option>)}
                </select>
                <button className="probe" disabled={busy} onClick={() => act('check')}>
                  {label(busy ? 'discovery.healthRunning' : 'discovery.setupTest')}</button>
                {options.active && <span data-indicator={connection}>{label('discovery.setupCurrent')} · <bdi dir="ltr">{options.active}</bdi></span>}
              </div>
              <dl aria-live="polite">
                <div><dt>{label('discovery.setupRead')}</dt>
                  <dd className={report?.read} data-indicator={report && connectionIndicator[report.read]}>
                    {report ? label(`discovery.${report.read}`) : '—'}</dd></div>
                <div><dt>{label('discovery.setupIndexing')}</dt>
                  <dd className={report?.indexing} data-indicator={report && connectionIndicator[report.indexing]}>
                    {report ? label(`discovery.${report.indexing}`) : '—'}</dd></div>
                <div><dt>{label('discovery.setupVersion')}</dt>
                  <dd>{report?.version ? <bdi dir="ltr">{report.version}</bdi> : report ? label('discovery.setupUnknown') : '—'}</dd></div>
                <div><dt>{label('discovery.setupTimeout')}</dt><dd><bdi dir="ltr">{options.timeoutMs}</bdi></dd></div>
              </dl>
              {report && !report.compatible && <p role="alert">{label('discovery.setupIncompatible')}</p>}
            </>}
          </section>
          <section aria-live="polite" data-state={report?.state}>
            <h2>{label('discovery.setupCatalog')}</h2>
            <p>{label(options.snapshot ? 'discovery.setupSnapshot' : report ? `discovery.setup${report.state}`
              : id ? 'discovery.setupPending' : 'discovery.setuplocked')}</p>
            {options.prefix && <bdi dir="ltr" className="prefix">{options.prefix}</bdi>}
            {options.prefix && prepare && <div className="controls">
              <label>{label('discovery.setupConfirm')}
                <input dir="ltr" autoComplete="off" value={confirmation} disabled={busy}
                  onChange={event => type(event.target.value)} /></label>
              <button disabled={busy || confirmation !== options.prefix} onClick={() => act('provision')}>
                {label('discovery.setupCreate')}</button>
            </div>}
          </section>
          {!options.snapshot && (options.prefix || options.synchronized) && <section>
            <h2>{label('discovery.setupNext')} {live && <bdi dir="ltr">r{report.epoch} · {report.generation}</bdi>}</h2>
            <p>{label(options.synchronized ? 'discovery.setupActive' : 'discovery.setupSync')}</p>
            {options.synchronized && <div className="controls">
              {live && <button disabled={busy || report.read !== 'connected' || report.indexing !== 'connected'}
                onClick={() => act('scan')}>{label('discovery.healthScan')}</button>}
              <Link to="/plugins/discovery?view=health">{label('discovery.healthTitle')}</Link>
              <Link to="/plugins/discovery?view=releases">{label('discovery.releases')}</Link>
            </div>}
          </section>}
        </> : !message && <p role="status">{label('discovery.healthLoad')}</p>}
      </div>}
    </Panel>
  </Main>;
}

const Panel = styled(Screen)`
  max-width:1040px; padding-inline:clamp(20px,3vw,48px);
  header {border-bottom:2px solid var(--accent);padding-bottom:20px;margin-bottom:0}
  header bdi {color:var(--sub);font-weight:600}
  h1 {margin-top:6px}
  h2 {font-size:18px}
  h2 bdi {font-size:14px;margin-inline-start:8px;color:var(--accent)}
  a {color:var(--accent);font-weight:600}
  p {color:var(--sub);max-width:78ch;margin:7px 0 0}
  [role=alert] {color:#8a3b0a}
  section {padding:24px 0;border-bottom:1px solid var(--rule)}
  .controls {display:flex;gap:16px;flex-wrap:wrap;align-items:center;margin-top:16px}
  .controls span {font-size:13px;color:var(--sub)}
  select,input,button {padding:9px 14px;min-height:40px;background:white;border:1px solid var(--control-border);
    color:var(--ink);border-radius:5px;font:inherit;max-width:100%}
  select {min-width:min(220px,100%)}
  label {display:grid;gap:6px;font-size:13px;font-weight:600;max-width:100%}
  input {width:32ch;font-weight:400}
  button {font-weight:600;background:var(--accent);border-color:var(--accent);color:white;align-self:end}
  button:enabled:hover {background:var(--brand-deep)}
  dl {display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));margin:20px 0 0;
    background:white;border:1px solid var(--rule);border-radius:7px}
  dl div {padding:16px 20px}
  dt {font-size:13px;color:var(--sub)}
  dd {font-size:16px;margin-top:4px;font-weight:600}
  .connected,[role=status] {color:var(--accent)}
  .unconfigured,.unavailable {color:#8a3b0a}
  bdi {overflow-wrap:anywhere}
  .prefix {font-family:monospace;display:inline-block;margin-top:12px;background:var(--tint);padding:5px 10px;border-radius:4px}
`;
