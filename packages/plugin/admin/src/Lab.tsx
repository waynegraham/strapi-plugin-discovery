import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useFetchClient } from '@strapi/strapi/admin';
import { Search } from '@strapi/icons';
import type { Baseline, Comparison } from '../../server/src/api/lab';
import type { LabModes } from '../../server/src/api/profiles';
import type { Grade, QuerySet } from '../../server/src/search-core/evaluation';
import type { Ranking } from '../../server/src/search-core/ranking';
import type { Label } from './Overview';
import { useUnsavedChanges } from './useUnsavedChanges';
import { Ornament } from './Playground';
import { DraftPicker } from './Drafts';
import { EvaluationHelp, GradingHelp, LabHelp, MetricName, metrics } from './LabHelp';

type Props = { label: Label; locale: 'en' | 'ar' };
type Item = Comparison['active']['items'][number];
const endpoint = '/discovery/lab/';
const template = { querySetVersion: 'pilot-v1', corpusVersion: 'works-v1', queries: [
  { id: 'q1', family: 'gold', language: 'en', task: 'thematic', split: 'dev', query: 'gold' },
  { id: 'q2', family: 'gold', language: 'ar', task: 'thematic', split: 'dev', query: 'ذهب' },
  { id: 'q3', family: 'ink', language: 'mixed', task: 'mixed-script', split: 'dev', query: 'ink حبر' },
] };
function download(file: string, data: unknown) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  link.download = file;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

function single(query: string, locale: Props['locale']): QuerySet {
  const ar = /(?=\p{L})\p{Script=Arabic}/u.test(query);
  const en = /\p{Script=Latin}/u.test(query);
  return { corpusVersion: 'local-v1', querySetVersion: 'manual-v1', queries: [{
    id: 'manual', family: 'manual', split: 'dev', task: 'manual', query, judgments: [],
    language: ar && en ? 'mixed' : ar ? 'ar' : en ? 'en' : locale,
  }] };
}
function shuffled(result: Comparison) {
  const records = [...result.active.items, ...result.draft.items];
  const pool = [...new Map(records.map(item => [item.documentId, item])).values()];
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool;
}

export function Lab({ label, locale }: Props) {
  const { get, post } = useFetchClient();
  const initial = useLocation().state as { query?: string; ranking?: Ranking; revision?: string } | null;
  const [query, type] = useState(initial?.query ?? '');
  const [mode, choose] = useState(initial?.revision ? 'saved' : initial?.ranking ? 'custom' : 'trial');
  const [retrieval, setRetrieval] = useState('lexical');
  const [modes, setModes] = useState<LabModes | null>();
  useEffect(() => {
    let current = true;
    void get<LabModes>(endpoint + 'modes').then(
      ({ data }) => { if (current) setModes(data); },
      () => { if (current) setModes(null); },
    );
    return () => { current = false; };
  }, [get]);
  const hybridAvailable = modes?.hybridAvailable === true;
  const [revision, setId] = useState(initial?.revision ?? '');
  const [set, load] = useState<QuerySet>();
  const [index, select] = useState(0);
  const [result, show] = useState<Comparison>();
  const [report, setReport] = useState<Baseline>();
  const [busy, wait] = useState(false);
  const [error, fail] = useState<Parameters<Label>[0]>();
  const [changes, edit] = useState<Grade[]>([]);
  const { warning, requestDiscard } = useUnsavedChanges(changes.length > 0, label, locale);
  const [saved, confirm] = useState(false);
  const [more, expand] = useState(false);
  const [pool, shuffle] = useState<Item[]>([]);
  const [pooled, toggle] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const selection = { locale, mode: hybridAvailable ? retrieval : 'lexical', ...(mode === 'saved' ? { revision: revision.trim() } :
    mode === 'custom' ? { ranking: initial?.ranking } : mode === 'trial' ? { trial: 'description' } : {}) };
  const data = set ?? single(query, locale);
  const example = data.queries[index];
  const disabled = busy || !example.query.trim() || (mode === 'saved' && !revision.trim());
  const grades = new Map([...(result?.grades ?? []), ...changes].map(g => [g.documentId, g.grade]));
  const ungraded = grades.size < pool.length;
  const gradingHint = changes.length ? 'discovery.labUnsaved' : !pool.length ? 'discovery.labEmpty'
    : ungraded ? 'discovery.labIncompleteHint' : set ? 'discovery.labGradedHint' : 'discovery.labManualGraded';
  const reset = () => {
    show(undefined); fail(undefined); setReport(undefined); expand(false); edit([]); confirm(false); shuffle([]);
  };
  async function run(action: () => Promise<void>) {
    if (busy) return;
    wait(true); fail(undefined); confirm(false);
    try { await action(); }
    catch (e) {
      const status = (e as { status?: number })?.status;
      fail(status === 409 ? 'discovery.labConflict' : status === 429 ? 'discovery.limited'
        : status === 400 || e instanceof SyntaxError ? 'discovery.labInvalid'
          : status === 503 && retrieval === 'semantic' ? 'discovery.labUnavailable' : 'discovery.labError');
      if (status === 409) { show(undefined); edit([]); shuffle([]); setReport(undefined); }
    } finally { wait(false); }
  }
  function compare(save = false) {
    void run(async () => {
      const response = await post<Comparison>(endpoint + 'compare', {
        selection, example, corpusVersion: data.corpusVersion, querySetVersion: data.querySetVersion,
        ...(save && { save: { comparisonId: result?.comparisonId, grades: changes } }),
      });
      show(response.data); edit([]); confirm(save); setReport(undefined);
      if (!save) { shuffle(shuffled(response.data)); expand(false); }
    });
  }
  function importFile(source: File) {
    void run(async () => {
      if (source.size > 900000) throw new SyntaxError();
      const response = await post<QuerySet>(endpoint + 'import', JSON.parse(await source.text()));
      reset(); load(response.data); select(0);
    });
  }
  function evaluate() {
    void run(async () => {
      const response = await post<Baseline>(endpoint + 'run', { set: data, selection, release: result?.release });
      setReport(response.data);
    });
  }
  function judgment(item: Item) {
    const id = item.documentId;
    return <select className="grade" aria-label={label('discovery.grade') + ' ' + item.identifier}
      value={grades.get(id) ?? ''} disabled={busy} onChange={e => {
        const grade = Number(e.target.value);
        const others = changes.filter(g => g.documentId !== id);
        const original = result?.grades.find(g => g.documentId === id);
        edit(original?.grade === grade ? others : [...others, { documentId: id, grade }]);
        confirm(false); setReport(undefined);
      }}>
      <option value="" disabled>{label('discovery.grade')}</option>
      {([0, 1, 2, 3] as const).map(g => <option key={g} value={g}>{g} · {label(`discovery.grade${g}`)}</option>)}
    </select>;
  }
  function title(item: Item) {
    return <><bdi className="code" dir="ltr">{item.identifier}</bdi>
      <h4 lang={item.locale}><bdi>{item.title}</bdi></h4></>;
  }
  function lane(side: 'active' | 'draft') {
    const { branch, items, elapsedMs } = result![side];
    const active = result!.active.items;
    return <section className={'panel ' + side} key={side}>
      <div className="bar row">
        <h3 data-indicator={side === 'active' ? 'active' : 'warning'}>
          {label(side === 'active' ? 'discovery.activeProfile' : 'discovery.draftPreview')}
        </h3>
        <div className="details"><span>{label(branch === 'identifier' ? 'discovery.boost.identifier' : `discovery.${branch}`)}</span>
          <bdi dir="ltr">{elapsedMs} {label('discovery.labMs')}</bdi>
          <bdi className="code" dir="ltr">{result![side === 'active' ? 'activeId' : 'draftId'].slice(0, 8)}</bdi></div>
      </div>
      {!items.length && <p className="example">{label('discovery.noHits')}</p>}
      <ol className="list">{items.slice(0, more ? 20 : 10).map(item => {
        const old = active.find(i => i.documentId === item.documentId);
        const delta = old && old.rank - item.rank;
        return <li key={item.documentId}>
          <span className="rank">{item.rank}</span>
          <div className="record">
            <div className="row">
              <bdi className="code" dir="ltr">{item.identifier}</bdi>
              {side === 'draft' && <bdi dir="ltr" className={'move ' + (delta && delta < 0 ? 'down' : '')}>
                {!old ? label('discovery.labNew') : delta ? (delta > 0 ? '↑ ' : '↓ ') + Math.abs(delta) : '—'}
              </bdi>}
            </div>
            <h4 lang={item.locale}><bdi>{item.title}</bdi></h4>
            {item.contributions && <div className="contributions">
              {(['lexical', 'semantic'] as const).map(key => {
                const part = item.contributions![key];
                return <div key={key}>
                  <span>{label(`discovery.${key}`)} · {label('discovery.rank')} <bdi dir="ltr">{part.rank ?? '—'}</bdi></span>
                  <bdi dir="ltr">{part.rank ? part.weight + ' / (60 + ' + part.rank + ') = ' : ''}{part.value.toFixed(6)}</bdi>
                </div>;
              })}
            </div>}
            <div className="evidence">{item.signals.map((s, i) => <span key={i}>
              {label(`discovery.boost.${s.field}`)} · <bdi>{s.term}</bdi>
              {s.ruleId && <> · {label('discovery.labRule')} <bdi dir="ltr">{s.ruleId}</bdi></>}
            </span>)}</div>
          </div>
          <div className="score"><small>{label('discovery.score')}</small><bdi dir="ltr">{item.score.toFixed(item.contributions ? 6 : 3)}</bdi>
            {judgment(item)}</div>
        </li>;
      })}</ol>
    </section>;
  }
  return <div className="editor lab" aria-busy={busy}>
    {warning}
    <div className="hero"><Ornament />
      <div className="row">
        <div className="intro"><h2>{label('discovery.lab')}</h2>
          <LabHelp label={label} locale={locale} hybridAvailable={hybridAvailable} />
        </div>
        <div className="intro">
          <button className="template" onClick={() => download('queries-v1.json', template)}>{label('discovery.labTemplate')}</button>
          <input type="file" hidden ref={file} accept=".json,application/json" onChange={e => {
            const source = e.target.files?.[0]; e.target.value = ''; if (source) importFile(source);
          }} />
          <button className="reset" disabled={busy || !!changes.length}
            onClick={() => file.current?.click()}>{label('discovery.labImport')}</button>
          {set && <button className="reset" disabled={busy || !!changes.length} onClick={() => {
            reset(); load(undefined); select(0);
          }}>{label('discovery.labManual')}</button>}
        </div>
      </div>
      <p>{label(mode === 'saved' && !revision.trim() ? 'discovery.labChooseDraft'
        : set ? 'discovery.labImported' : 'discovery.labHint')}</p>
      <form className="labForm" onSubmit={e => { e.preventDefault(); if (!disabled && !changes.length) compare(); }}>
        <div className="search"><Search />
          {set ? <select disabled={busy || !!changes.length} aria-label={label('discovery.testQuery')} value={index}
            onChange={e => { reset(); select(Number(e.target.value)); }}>
            {set.queries.map((q, i) => <option value={i} key={q.id}>{i + 1} · {q.query}</option>)}
          </select> : <input dir="auto" maxLength={256} value={query} disabled={busy || !!changes.length}
            onChange={e => { reset(); type(e.target.value); }} placeholder={label('discovery.hint')}
            aria-label={label('discovery.testQuery')} />}
          <button disabled={disabled || !!changes.length}>{label('discovery.labCompare')}</button>
        </div>
        {hybridAvailable && <select className="variant retrieval" aria-label={label('discovery.labMode')} value={retrieval}
          disabled={busy || !!changes.length} onChange={e => { reset(); setRetrieval(e.target.value); }}>
          {(['lexical', 'hybrid', 'semantic'] as const).map(key =>
            <option key={key} value={key}>{label(`discovery.${key}`)}</option>)}
        </select>}
        <select className="variant" aria-label={label('discovery.draftPreview')} value={mode}
          disabled={busy || !!changes.length} onChange={e => { reset(); choose(e.target.value); }}>
          <option value="trial">{label('discovery.labTrial')}</option>
          <option value="default">{label('discovery.labDefault')}</option>
          {initial?.ranking && <option value="custom">{label('discovery.labCustom')}</option>}
          <option value="saved">{label('discovery.labRevision')}</option>
        </select>
        {mode === 'saved' && <input className="uuid" dir="ltr" value={revision} maxLength={36}
          placeholder={label('discovery.labId')} aria-label={label('discovery.labId')} disabled={busy || !!changes.length}
          onChange={e => { reset(); setId(e.target.value); }} />}
        {mode === 'saved' && <DraftPicker label={label} locale={locale} revision={revision} disabled={busy || !!changes.length}
          select={id => { reset(); setId(id); }} />}
      </form>
      <div className="row">
        <label className="hideRanks"><input type="checkbox" checked={pooled} onChange={e => toggle(e.target.checked)} />
          {label('discovery.labPool')}</label>
        <div className="intro">
          {set && <p><bdi dir="ltr">{set.querySetVersion} · {set.corpusVersion}</bdi> · {set.queries.length} {label('discovery.labDev')}</p>}
          {modes && !hybridAvailable && <p>{label('discovery.labKeywordOnly')}</p>}
          {modes === null && <p role="status">{label('discovery.labModeError')}</p>}
        </div>
      </div>
    </div>
    {error && <div className="warning notice" role="alert">{label(error)}</div>}
    <div aria-live="polite" className="feedback">
      {busy ? label('discovery.labBusy') : saved ? label('discovery.labSaved') : null}
    </div>
    {result && <>
      {result.draft.warning && <div className="warning notice" role="status">{label('discovery.labFallback')}</div>}
      <div className="row actions">
        <div className="intro">
          <bdi className="code" dir="ltr">{result.release}</bdi>
          {!!pool.length && <span><bdi dir="ltr">{grades.size} / {pool.length}</bdi> {label('discovery.graded')}</span>}
          <GradingHelp label={label} locale={locale} />
          {!pooled && Math.max(result.active.items.length, result.draft.items.length) > 10 &&
            <button className="link" onClick={() => expand(!more)}>{label(more ? 'discovery.labTen' : 'discovery.labTwenty')}</button>}
        </div>
        <div className="intro">
          {!!changes.length && <button className="link" disabled={busy} onClick={() => requestDiscard(() => edit([]))}>{label('discovery.discard')}</button>}
          <button className="reset" disabled={busy || !changes.length} onClick={() => compare(true)}>{label('discovery.labSave')}</button>
          <button className="reset" disabled={busy || !!changes.length} onClick={evaluate}
            aria-describedby={report ? undefined : 'lab-grading-hint'}>
            {label('discovery.labRun')} · {data.queries.length}</button>
        </div>
      </div>
      {report ? <Summary label={label} report={report} locale={locale} /> :
        <p id="lab-grading-hint" role="status" className={'gradingHint' + (!changes.length && ungraded ? ' warning' : '')}>
          {label(gradingHint)}
        </p>}
      {pooled ? !pool.length ? <p className="empty">{label('discovery.noHits')}</p> :
        <ol className="list pool">{pool.map(item => <li key={item.documentId}>
        <div className="record">{title(item)}</div>{judgment(item)}</li>)}</ol> :
        <div className="lanes">{lane('active')}{lane('draft')}</div>}
    </>}
  </div>;
}

function Summary({ label, report, locale }: Props & { report: Baseline }) {
  const { overall } = report;
  const empty = overall.active.zero === 1 && overall.draft.zero === 1;
  // With every returned Work graded, a query without grades had no results in either list.
  const warning = empty ? ['discovery.labNoResults', 'discovery.labEmptyReport'] as const
    : overall.unjudged ? ['discovery.labIncomplete', 'discovery.labMissingGrades'] as const
      : overall.unlabeledQueries ? ['discovery.labSomeEmpty', 'discovery.labUnlabeled'] as const : null;
  const measures = (row: Baseline['overall']) => metrics.map(key => <div key={key}>
    <strong><MetricName label={label} metric={key} /></strong>
    <small className="direction">{label(key === 'zero' ? 'discovery.lower' : 'discovery.higher')}</small>
    <dl>{(['active', 'draft'] as const).map(side => <div key={side}>
      <dt>{label(side === 'active' ? 'discovery.labActive' : 'discovery.labDraft')}</dt>
      <dd><bdi dir="ltr">{row[side][key].toFixed(3)}</bdi></dd>
    </div>)}</dl>
  </div>);
  return <section className="panel baseline">
    <div className="row">
      <div className="intro"><h3>{label('discovery.labSummary')}</h3>
        <EvaluationHelp label={label} locale={locale} />
      </div>
      <button className="link" onClick={() => download(report.mode + '-' + report.querySetVersion + '-' + report.runId + '.json', report)}>
        {label('discovery.labExport')}</button></div>
    {warning && <p role="status" className="warning incomplete">
      <strong>{label(warning[0])}</strong> {label(warning[1])}
    </p>}
    {report.fallback && <p role="status" className="warning fallback">{label('discovery.labDegraded')} <bdi dir="ltr">
      {report.fallback.overall.count} / {overall.count}</bdi></p>}
    <div className="measures">{measures(overall)}</div>
    <small>{label('discovery.labUnjudged')} <bdi>{overall.unjudged}</bdi> · {label('discovery.labMissing')} <bdi>{overall.unlabeledQueries}</bdi></small>
    {report.byLanguageTask.length > 1 && <details>
      <summary>{label('discovery.labBreakdown')}</summary>
      {report.byLanguageTask.map(row => <div className="measures" key={row.language + ':' + row.task}>
        <strong><bdi dir="ltr">{row.language} · {row.task} ({row.count})</bdi></strong>
        {measures(row)}
      </div>)}
    </details>}
  </section>;
}
