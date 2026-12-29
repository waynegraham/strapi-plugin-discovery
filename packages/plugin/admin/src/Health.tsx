import { useEffect, useRef, useState } from 'react';
import { useFetchClient } from '@strapi/strapi/admin';
import type { HealthReport, RecoveryReport } from '../../server/src/sync/health';
import type { Traffic } from '../../server/src/api/telemetry';
import { ReleaseBadge } from './Drafts';
import type { HelpProps } from './HelpDialog';
import { HealthHelp, TrafficHelp } from './OperationsHelp';
import { useUnsavedChanges } from './useUnsavedChanges';
import { Ornament } from './Playground';

type Result = { enabled: false } | ({ enabled: true; traffic: Traffic } & HealthReport);
type Props = HelpProps & { operate: boolean };
type Message = 'Success' | 'Rejected' | 'Conflict' | 'Error';

const warningIndicators: Record<HealthReport['warnings'][number], 'error' | 'warning'> = {
  Read: 'error', PublicationWorker: 'error', VectorWorker: 'error', Quarantine: 'error',
  PersistentDrift: 'error', Errors: 'error', PublicationLag: 'warning', VectorLag: 'warning',
  Drift: 'warning', Fallback: 'warning', Unavailable: 'warning', Incomplete: 'warning',
};

function workerIndicator(report: HealthReport, key: 'publication' | 'vector') {
  if (!report.monitoring || (key === 'vector' && !report.embeddings && !report.vector.pending && !report.vector.quarantined))
    return 'neutral';
  const worker = key === 'publication' ? 'PublicationWorker' : 'VectorWorker';
  const lag = key === 'publication' ? 'PublicationLag' : 'VectorLag';
  if (report.warnings.includes(worker)) return 'error';
  if (report.warnings.includes(lag)) return 'warning';
  return report.monitoring.workers[key] === null ? 'neutral' : 'active';
}

export function Health({ operate, locale, label }: Props) {
  const { get, post } = useFetchClient();
  const [report, show] = useState<Result>();
  const [controls, authorize] = useState<RecoveryReport>();
  const [busy, wait] = useState(true);
  const [generation, type] = useState('');
  const { warning } = useUnsavedChanges(!!generation.trim(), label, locale);
  const [revision, reload] = useState(0);
  const [message, announce] = useState<Message>();
  const feedback = useRef<HTMLDivElement>(null);
  const refresh = () => reload(n => n + 1);

  useEffect(() => {
    let ignore = false;
    wait(true);
    async function load() {
      try {
        const { data } = await get<Result>('/discovery/health');
        if (ignore) return;
        show(data);
        authorize(undefined);
        if (operate && data.enabled) {
          const result = await get<RecoveryReport>('/discovery/operations/recovery');
          if (ignore) return;
          if (result.data.epoch === data.epoch) authorize(result.data);
          else announce('Conflict');
        }
      } catch {
        if (!ignore) {
          authorize(undefined);
          announce('Error');
        }
      } finally {
        if (!ignore) wait(false);
      }
    }
    void load();
    return () => { ignore = true; };
  }, [get, operate, revision]);

  async function act(path: string, body: object) {
    if (busy || !operate || !controls) return;
    wait(true);
    announce(undefined);
    try {
      await post('/discovery/' + path, body);
      if (path === 'operations/rebuild') type('');
      announce('Success');
    } catch (error) {
      announce((error as { status?: number })?.status === 409 ? 'Conflict' : 'Rejected');
    }
    feedback.current?.focus();
    refresh();
  }

  const stamp = (iso: string) => new Date(iso).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' });
  const name = (key: 'ar' | 'en') => label(key === 'ar' ? 'discovery.arabic' : 'discovery.english');
  const num = (n: number) => n.toLocaleString(locale);
  const recovery = operate && controls;
  const active = report?.enabled && report;
  const shared = active ? active.monitoring : null;
  const traffic = shared?.traffic ?? (active ? active.traffic : []);
  const indexed = active && active.indexed;
  const scan = active && active.scan;
  const failed = active && active.vector.quarantined + active.publication.quarantined;
  const rate = (count: number, total: number) => total
    ? (count / total).toLocaleString(locale, { style: 'percent', maximumFractionDigits: 1 }) : '—';
  const proportion = (empty: number, requests: number) => requests
    ? <>{rate(empty, requests)} <small>· <bdi dir="ltr">{num(empty)} / {num(requests)}</bdi></small></> : '—';

  return <section className="health" aria-busy={busy}>
    {warning}
    <div className="hero">
      <Ornament />
      <div className="row">
        <div className="intro">
          <h2>{label('discovery.healthHeading')}</h2>
          <HealthHelp label={label} locale={locale} disabled={report?.enabled === false} />
          {active && <ReleaseBadge label={label} release={`r${active.epoch} · ${active.generation}`} />}
        </div>
        <div className="intro">
          <button className="refresh" disabled={busy} onClick={() => { announce(undefined); refresh(); }}>{label('discovery.healthReload')}</button>
          {recovery && <button className="repair" disabled={busy} title={label('discovery.healthScanHint')}
            onClick={() => act('operations/reconcile', { epoch: recovery.epoch })}>{label('discovery.healthScan')}</button>}
        </div>
      </div>
      {active && <div className="totals">
        <div>{label('discovery.healthPublished')}<strong>{num(active.published)}</strong></div>
        <div>{label('discovery.healthIndexed')}<strong>{indexed ? num(indexed.total) : '—'}</strong></div>
        <div>{label('discovery.healthDrift')}<strong className={scan && scan.drift ? 'attention' : ''}>
          {scan ? num(scan.drift) : '—'}</strong></div>
        <div>{label('discovery.healthFailed')}<strong className={failed ? 'attention' : ''}>{num(failed || 0)}</strong></div>
      </div>}
      {active && <p>{scan ? <>{scan.persistent && <b className="attention">{label('discovery.healthPersistent')} · </b>}
        {stamp(scan.completed_at)} · {label('discovery.healthRepairs')} {num(scan.queued)}</> : label('discovery.healthUnknown')}</p>}
    </div>
    <div className="feedback" tabIndex={-1} role="status" ref={feedback}>
      {busy ? label(report ? 'discovery.healthRunning' : 'discovery.healthLoad')
        : message ? label(`discovery.health${message}`) : report && !report.enabled ? label('discovery.healthDisabled') : null}
    </div>
    {active && <>
      {!!active.warnings?.length && <article className="healthWarnings quarantine" aria-labelledby="discovery-alerts">
        <h3 id="discovery-alerts">{label('discovery.healthAlerts')}</h3>
        <ul role="list">
          {active.warnings.map(key => <li key={key} data-indicator={warningIndicators[key]}>{label(`discovery.healthAlert${key}`)}</li>)}
        </ul>
      </article>}
      <div className="healthGrid">
        <article>
          <h3>{label('discovery.healthCoverage')}</h3>
          {indexed ? <table>
            <thead><tr><th>{label('discovery.healthLocale')}</th><th>{label('discovery.healthDocs')}</th>
              <th>{label('discovery.healthVectors')}</th></tr></thead>
            <tbody>{(['en', 'ar'] as const).map(key => {
              const total = indexed[key];
              const vectors = key === 'ar' ? indexed.vectorAr : indexed.vectorEn;
              return <tr key={key}><th>{name(key)}</th><td>{num(total)}</td>
                <td>{active.embeddings ? <div className="meter">
                  <progress aria-label={name(key)} max={total || 1} value={vectors} />
                  {num(vectors)} · {rate(vectors, total)}
                </div> : label('discovery.healthNoVectors')}</td></tr>;
            })}</tbody>
          </table> : <p>{label('discovery.healthEngine')}</p>}
        </article>
        <article>
          <h3>{label('discovery.healthQueues')}</h3>
          <table><thead><tr><th>{label('discovery.healthQueue')}</th><th>{label('discovery.healthBeat')}</th>
            <th>{label('discovery.healthPending')}</th>
            <th>{label('discovery.healthAge')}</th><th>{label('discovery.healthFailed')}</th></tr></thead>
          <tbody>{(['publication', 'vector'] as const).map(key => {
            const { pending, age, quarantined } = active[key];
            const beat = shared?.workers[key];
            return <tr key={key}><th scope="row">{label(`discovery.health${key}`)}</th>
              <td className="heartbeat" data-indicator={workerIndicator(active, key)}>{beat === undefined ? '—' : beat === null
                ? label('discovery.healthNoBeat') : num(beat) + ' ' + label('discovery.healthSeconds')}</td>
              <td>{num(pending)}</td>
              <td>{age === null ? '—' : num(age) + ' ' + label('discovery.healthSeconds')}</td>
              <td className={quarantined ? 'warningCount' : ''}>{num(quarantined)}</td></tr>;
          })}</tbody></table>
          <small>{label('discovery.healthQueuesHint')}</small>
        </article>
      </div>
      {recovery && <article className={recovery.failures.length ? 'quarantine' : ''}>
        <h3>{label('discovery.healthJobs')}</h3>
        {!recovery.failures.length && <small>{label('discovery.healthClear')}</small>}
        {recovery.failures.map(job => {
          const target = job.kind === 'publication' ? job.uid : job.generation;
          const code = target + ' · ' + job.documentId + ' · v' + job.version;
          return <div className="row" key={code}>
            <div className="intro">{label(`discovery.health${job.kind}`)}<bdi className="code" dir="ltr">{code}</bdi></div>
            <button disabled={busy} aria-label={label('discovery.healthRetry') + ' ' + job.documentId}
              onClick={() => act('operations/retry', job)}>{label('discovery.healthRetry')}</button>
          </div>;
        })}
        {failed && failed > recovery.failures.length ? <small>{label('discovery.healthLimit')}</small> : null}
      </article>}
      <article className="traffic">
        <div className="row">
          <div className="intro"><h3 id="discovery-traffic">{label('discovery.healthTraffic')}</h3>
            <TrafficHelp label={label} locale={locale} />
          </div>
          <small>{label(shared ? 'discovery.healthSharedWindow' : 'discovery.healthWindow')}</small></div>
        {!traffic.length ? <small>{label('discovery.healthQuiet')}</small> : <table aria-labelledby="discovery-traffic">
          <thead><tr>{(['Mode', 'Requests', 'Time', 'Errors', 'Empty', 'Fallback', 'Restart'] as const).map(key =>
            <th key={key} scope="col">{label(`discovery.health${key}`)}</th>)}</tr></thead>
          <tbody>{traffic.map(row => <tr key={row.locale + row.mode}>
            <th scope="row">{name(row.locale)} · {label(`discovery.${row.mode}`)}</th>
            <td>{num(row.requests)}</td><td>{row.p95 === null ? <bdi dir="ltr">&gt; {num(60000)}</bdi> : num(row.p95)}</td>
            {[row.errors, row.empty, row.fallbacks, row.restarts].map((n, i) => <td key={i}>{rate(n, row.requests)}</td>)}
          </tr>)}</tbody>
        </table>}
      </article>
      {shared && <article className="trends">
        <div className="row"><h3 id="discovery-trends">{label('discovery.healthTrends')}</h3>
          <a className="link" download="discovery-traffic.json"
            href={'data:application/json;charset=utf-8,' + encodeURIComponent(JSON.stringify({
              traffic: shared.traffic.map(({ locale, mode, requests, errors, empty, fallbacks, restarts, p95 }) =>
                ({ locale, mode, requests, errors, empty, fallbacks, restarts, p95 })),
              trends: shared.trends.map(({ locale, mode, requests, empty, priorRequests, priorEmpty }) =>
                ({ locale, mode, requests, empty, priorRequests, priorEmpty })),
            }))}>{label('discovery.healthExport')}</a>
        </div>
        <small>{label('discovery.healthTrendHint')}</small>
        {!shared.trends.length ? <small>{label('discovery.healthQuiet')}</small> : <table aria-labelledby="discovery-trends">
          <thead><tr>{(['Mode', 'Today', 'Prior', 'Change'] as const).map(key =>
            <th key={key} scope="col">{label(`discovery.health${key}`)}</th>)}</tr></thead>
          <tbody>{shared.trends.map(({ locale: language, mode, requests, empty, priorRequests, priorEmpty }) =>
            <tr key={language + mode}>
              <th scope="row">{name(language)} · {label(`discovery.${mode}`)}</th>
              <td>{proportion(empty, requests)}</td>
              <td>{proportion(priorEmpty, priorRequests)}</td>
              <td>{requests && priorRequests ? <bdi dir="ltr">{((empty / requests - priorEmpty / priorRequests) * 100)
                .toLocaleString(locale, { maximumFractionDigits: 1, signDisplay: 'exceptZero' })}</bdi> : '—'}</td>
            </tr>)}</tbody>
        </table>}
      </article>}
      <article className="builds">
        <h3>{label('discovery.healthBuilds')}</h3>
        {recovery && <form className="row" onSubmit={e => {
          e.preventDefault();
          void act('operations/rebuild', { generation, epoch: recovery.epoch });
        }}>
          <small>{label('discovery.healthHint')}</small>
          <div className="intro"><label htmlFor="discovery-generation">{label('discovery.healthTag')}</label>
            <input id="discovery-generation" required dir="ltr" placeholder="g23"
            pattern="g[1-9][0-9]{0,15}" maxLength={17} value={generation} onChange={e => type(e.target.value)} />
            <button disabled={busy}>{label('discovery.healthrebuild')}</button></div>
        </form>}
        {!active.builds.length && <small>{label('discovery.healthIdle')}</small>}
        {active.builds.map(build => <div className="row" key={build.generation}>
          <div className="intro"><bdi dir="ltr" className="code">{build.generation}</bdi>
            {!build.prepared ? label('discovery.healthReserved') : <>
              {build.remaining ? label('discovery.healthRemaining') + ' ' + num(build.remaining)
                : label(build.replay ? 'discovery.healthReplay' : 'discovery.healthDone')}
              {build.missing > 0 && <> · {label('discovery.healthMissing')} {num(build.missing)}</>}
            </>}
          </div>
          {recovery && (!build.prepared || !!build.remaining || build.replay) &&
            <button disabled={busy} onClick={() => act('releases/step', { generation: build.generation })}>
              {label('discovery.healthstep')}</button>}
        </div>)}
      </article>
      {recovery && <article className="history">
        <h3>{label('discovery.healthHistory')}</h3>
        {!recovery.history.length && <small>{label('discovery.healthNoHistory')}</small>}
        {recovery.history.map((item, i) => <div key={i} className="row">
          <div className="intro">
            <bdi dir="ltr" className="code">{item.actor}</bdi>
            {label(`discovery.history${item.action}`)}
            <bdi dir="ltr" className="code">r{item.epoch} · {item.generation}
              {item.documentId && ` · ${item.documentId} · v${item.version} → v${item.queuedVersion}`}</bdi>
          </div>
          <small>{stamp(item.at)}</small>
        </div>)}
      </article>}
    </>}
  </section>;
}
