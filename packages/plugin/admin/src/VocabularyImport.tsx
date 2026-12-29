import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Upload } from '@strapi/icons';
import { Link } from 'react-router-dom';
import { useFetchClient } from '@strapi/strapi/admin';
import styled from 'styled-components';
import type { ImportPreview } from '../../server/src/api/term-file';
import { groupCollection } from './TermGroups';
import type { Label } from './Overview';

type Props = { label: Label; locale: 'ar' | 'en' };
type Problem = Parameters<Label>[0];
const endpoint = '/discovery/vocabulary/import/';
const sample = 'label,text,behavior\r\nPages,Page,equivalent\r\nPages,صفحة,equivalent\r\n';
const pageSize = 10;

function problem(error: unknown): Problem {
  const status = (error as { status?: number })?.status;
  if (status === 400 || status === 413) return 'discovery.fileInvalid';
  if (status === 403 || status === 404) return 'discovery.fileAccess';
  if (status === 409) return 'discovery.fileStale';
  if (status === 429) return 'discovery.limited';
  return 'discovery.fileError';
}

export function VocabularyImport({ label, locale }: Props) {
  const { post } = useFetchClient();
  const [open, toggle] = useState(false);
  const [source, select] = useState<File>();
  const [preview, show] = useState<ImportPreview>();
  const [created, setCreated] = useState(0);
  const [error, fail] = useState<Problem>();
  const [busy, wait] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const feedback = useRef<HTMLDivElement>(null);
  const number = new Intl.NumberFormat(locale);
  useEffect(() => { if (error || created) feedback.current?.focus(); }, [error, created]);

  function choose(value?: File) {
    if (value && (!/\.(csv|json)$/i.test(value.name) || !value.size || value.size > 524288)) {
      fail('discovery.fileInvalid');
      select(undefined);
    } else {
      fail(undefined);
      select(value);
    }
    show(undefined);
    setCreated(0);
  }

  async function run(create: boolean) {
    if (!source || busy || (create && (!preview?.ready || created))) return;
    wait(true);
    fail(undefined);
    try {
      const bytes = await source.arrayBuffer();
      let content: string;
      try { content = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
      catch { fail('discovery.fileInvalid'); return; }
      const body = { format: /\.json$/i.test(source.name) ? 'json' : 'csv', content };
      if (create && preview) {
        const result = await post<{ created: number }>(endpoint + 'drafts', { ...body, digest: preview.digest, confirm: true });
        setCreated(result.data.created);
      } else {
        const result = await post<ImportPreview>(endpoint + 'preview', body);
        show(result.data);
        setCreated(0);
      }
    } catch (error) {
      show(undefined);
      setCreated(0);
      fail(problem(error));
    } finally { wait(false); }
  }

  return <Panel className="panel termImport" aria-busy={busy}>
    <h3><button className="toggleImport" aria-expanded={open} onClick={() => toggle(!open)}>
      <Upload aria-hidden />{label('discovery.fileImport')}
      <small><bdi dir="ltr">CSV / JSON</bdi> · {label('discovery.fileDraftOnly')}</small>
      <ChevronDown aria-hidden />
    </button></h3>
    {open && <div className="importBody">
      <p>{label('discovery.fileHint')}</p>
      <div className="fileTools">
        <label className="fileButton">
          {label(source ? 'discovery.fileReplace' : 'discovery.fileChoose')}
          <input type="file" ref={picker} className="chooseFile" accept=".csv,.json,text/csv,application/json"
            disabled={busy} onChange={event => {
              const picked = event.target.files?.[0];
              event.target.value = '';
              if (picked) choose(picked);
            }} />
        </label>
        {source ? <bdi className="fileName" dir="ltr">{source.name}</bdi> : <small><bdi dir="ltr">UTF-8 · 512 KiB</bdi></small>}
        <button className="primary previewFile" disabled={busy || !source} onClick={() => run(false)}>
          {label('discovery.filePreview')}</button>
        {source && <button className="link" disabled={busy} onClick={() => { choose(); picker.current?.focus(); }}>
          {label('discovery.fileClear')}</button>}
      </div>
      <details className="formats">
        <summary>{label('discovery.fileFormats')}</summary>
        <p><bdi dir="ltr">CSV</bdi> · {label('discovery.fileCSV')}</p>
        <pre dir="ltr">{sample.trim()}</pre>
        <a download="term-groups.csv" href={'data:text/csv;charset=utf-8,' + encodeURIComponent(sample)}>
          {label('discovery.fileSample')} <bdi dir="ltr">CSV</bdi></a>
        <p><bdi dir="ltr">JSON</bdi> · {label('discovery.fileJSON')}</p>
      </details>
      {busy && <p role="status">{label('discovery.fileWorking')}</p>}
      {error && <div ref={feedback} className="warning" role="alert" tabIndex={-1}>{label(error)}</div>}
      {created > 0 && <div ref={feedback} className="creationResult" role="status" tabIndex={-1}>
        <strong>{label('discovery.fileCreated')} · {number.format(created)}</strong>
        <p>{label('discovery.fileNext')}</p>
        <Link to={groupCollection} target="_blank" rel="noreferrer">
          {label('discovery.fileOpen')}</Link>
      </div>}
      {preview && <Report label={label} locale={locale} preview={preview} created={!!created} />}
      {preview && !created && <div className="confirmation">
        <p>{label(preview.ready ? 'discovery.fileConfirm' : 'discovery.fileNone')}</p>
        {preview.ready > 0 && <button className="primary" disabled={busy} onClick={() => run(true)}>
          {label('discovery.fileCreate')} ({number.format(preview.ready)})</button>}
      </div>}
    </div>}
  </Panel>;
}

function Report({ label, locale, preview, created }: Props & { preview: ImportPreview; created: boolean }) {
  const [filter, setFilter] = useState<'all' | 'ready' | 'skipped'>('all');
  const [page, setPage] = useState(0);
  const title = useRef<HTMLHeadingElement>(null);
  const number = new Intl.NumberFormat(locale);
  const { groups, ready } = preview;
  const count = { all: groups.length, ready, skipped: groups.length - ready };
  const items = groups.filter(item => filter === 'all' || (filter === 'ready') === (item.reason === 'ready'));
  const start = page * pageSize;
  useEffect(() => {
    setPage(0);
    setFilter('all');
    if (!created) title.current?.focus();
  }, [preview, created]);
  return <>
    <div className="row">
      <h4 ref={title} tabIndex={-1} className="reportTitle">{label('discovery.fileReport')}</h4>
      <div className="filtersImport" role="group" aria-label={label('discovery.fileFilter')}>
        {(['all', 'ready', 'skipped'] as const).map(key => <button key={key} aria-pressed={key === filter}
          disabled={!count[key]} onClick={() => { setFilter(key); setPage(0); }}>
          {label(key === 'ready' && created ? 'discovery.fileCreated' : `discovery.file.${key}`)} {number.format(count[key])}
        </button>)}
      </div>
    </div>
    <table aria-label={label('discovery.fileReport')}>
      <thead><tr>
        <th scope="col">{label('discovery.fileGroup')}</th>
        <th scope="col">{label('discovery.fileTerms')}</th>
        <th scope="col">{label('discovery.fileDecision')}</th>
      </tr></thead>
      <tbody>{items.slice(start, start + pageSize).map(({ label: name, terms, reason }, i) => <tr key={i}>
        <th scope="row"><bdi>{name || '—'}</bdi></th>
        <td>{terms.slice(0, 30).map(({ text, behavior }, index) => <span key={index} className="term">
          <bdi>{text || '—'}</bdi>{behavior !== 'equivalent' && <em> · {label(`discovery.${behavior}`)}</em>}
        </span>)}{terms.length > 30 && '…'}</td>
        <td className={reason === 'ready' ? 'eligible' : 'skip'}>
          {label(reason === 'ready' && created ? 'discovery.fileCreated' : `discovery.file.${reason}`)}
        </td>
      </tr>)}</tbody>
    </table>
    {items.length > pageSize && <div className="pageImport">
      <button className="link" disabled={!page} onClick={() => setPage(page - 1)}>{label('discovery.previous')}</button>
      <bdi dir="ltr">{number.format(page + 1)} / {number.format(Math.ceil(items.length / pageSize))}</bdi>
      <button className="link" disabled={start + pageSize >= items.length} onClick={() => setPage(page + 1)}>
        {label('discovery.next')}</button>
    </div>}
  </>;
}

const Panel = styled.section`
  margin-top:20px;
  .toggleImport,.fileTools,.confirmation,.filtersImport,.pageImport {display:flex;align-items:center;gap:12px;flex-wrap:wrap}
  .toggleImport {width:100%;padding:16px 20px;color:var(--accent);background:none;border:none;font-size:16px;font-weight:600;text-align:start}
  .toggleImport svg:last-child {margin-inline-start:auto}
  .toggleImport[aria-expanded=true] svg:last-child {transform:rotate(180deg)}
  .importBody {padding:0 20px 20px;display:grid;grid-template-columns:minmax(0,1fr);gap:14px;overflow-wrap:anywhere}
  p {font-size:14px;line-height:1.6;color:var(--sub);max-width:80ch}
  .fileTools {background:var(--surface);padding:14px;border-radius:8px;gap:10px}
  .fileName {min-width:0;max-width:100%}
  .previewFile {margin-inline-start:auto}
  .fileButton,.primary {border-radius:6px;padding:9px 15px;font-weight:600;font-size:14px}
  .fileButton {position:relative;overflow:hidden;color:var(--accent);border:1px solid var(--control-border);background:white}
  .fileButton:focus-within {outline:3px solid var(--focus);outline-offset:3px}
  .fileButton .chooseFile {position:absolute;inset:0;width:100%;height:100%;opacity:0;cursor:pointer}
  .primary {color:white;background:var(--accent);border:1px solid var(--accent)}
  .primary:hover:not(:disabled) {background:var(--brand-deep)}
  .formats {font-size:13px}
  .formats summary,.formats a,.creationResult a {font-weight:600;cursor:pointer;color:var(--accent)}
  .formats pre {font-size:13px;white-space:pre-wrap;background:var(--surface);padding:12px;margin:8px 0;line-height:1.6}
  .formats p {margin-top:8px}
  .creationResult {padding:14px;background:var(--tint);border-radius:8px;color:var(--accent)}
  .reportTitle {font-size:16px}
  .filtersImport {gap:3px}
  .filtersImport button {background:white;border:none;padding:7px 11px;border-radius:6px;font-size:13px;color:var(--sub);font-weight:600}
  .filtersImport button[aria-pressed=true] {background:var(--tint);color:var(--accent)}
  table {table-layout:fixed;width:100%;border-collapse:collapse;text-align:start}
  th,td {padding:10px 12px;border-bottom:1px solid var(--rule);vertical-align:middle;text-align:start}
  th {font-weight:600}
  thead th {font-size:13px;background:var(--surface);color:var(--sub)}
  th:first-child {width:23%}
  th:last-child {width:32%}
  .term {display:inline-block;max-width:100%;padding:3px 8px;margin-block:2px;margin-inline-end:6px;
    background:var(--tint);border-radius:5px}
  .term em,.skip {color:#81480f;font-style:normal;font-size:13px}
  .eligible {color:var(--accent);font-size:13px;font-weight:600}
  .pageImport {justify-content:center;font-size:13px}
  .confirmation {justify-content:space-between}
  .confirmation p {flex:1 1 300px}
  @media(max-width:640px) {
    .importBody {padding-inline:12px}
    .toggleImport {padding:14px 12px;gap:8px}
    th,td {padding:8px 4px}
  }
`;
