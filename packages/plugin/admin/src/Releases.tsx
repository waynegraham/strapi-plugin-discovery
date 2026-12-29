import { useEffect, useRef, useState } from 'react';
import { useAuth, useFetchClient, useRBAC } from '@strapi/strapi/admin';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import styled from 'styled-components';
import type { LanguageInfo } from '../../server/src/api/languages';
import type { HealthReport } from '../../server/src/sync/health';
import type { RevisionList } from '../../server/src/sync/revisions';
import { areas, CopyDraft, ReleaseBadge, type Config } from './Drafts';
import type { HelpProps } from './HelpDialog';
import { ReleasesHelp, ReviewHelp } from './OperationsHelp';
import type { Label } from './Overview';
import { useUnsavedChanges } from './useUnsavedChanges';
import { Ornament } from './Playground';

type Key = Parameters<Label>[0];
type Active = { localReleases?: true; revision: string; epoch: number; generation: string; config: Config;
  previous: string | null; previousRevision: string | null };
type Saved = Omit<RevisionList['items'][number], 'areas'> & { parent: string | null; config: Config };
type Data = { active: Active; list: RevisionList; selected?: Saved; target?: LanguageInfo;
  build?: HealthReport['builds'][number] };
const filters = ['submitted', 'saved', 'history'] as const;
type Filter = typeof filters[number];
function download({ config, epoch }: Active) {
  const settings = { ...config };
  delete settings.vocabulary;
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([JSON.stringify(settings, null, 2)], { type: 'application/json' }));
  link.download = 'discovery-r' + epoch + '.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

function problem(error: unknown, writing = false): Key {
  switch ((error as { status?: number })?.status) {
    case 400: return 'discovery.releaseInvalid';
    case 401:
    case 403: return 'discovery.releaseDenied';
    case 404: return 'discovery.releaseDisabled';
    case 409: return 'discovery.releaseConflict';
    case 429: return 'discovery.limited';
    default: return writing ? 'discovery.releaseUnconfirmed' : 'discovery.releaseError';
  }
}

export function Releases({ label, locale }: HelpProps) {
  const { allowedActions: { canEdit, canJudge, canOperate, canPublish } } = useRBAC([
    { action: 'plugin::discovery.edit', subject: null }, { action: 'plugin::discovery.judge', subject: null },
    { action: 'plugin::discovery.operate', subject: null }, { action: 'plugin::discovery.publish', subject: null },
  ]);
  const user = useAuth('Releases', auth => auth.user?.id);
  const { get, post } = useFetchClient();
  const [params, navigate] = useSearchParams();
  const open = useNavigate();
  const id = params.get('draft');
  const rollback = params.get('rollback');
  const [filter, choose] = useState<Filter>('submitted');
  const [page, flip] = useState(1);
  const [attempt, reload] = useState(0);
  const [data, show] = useState<Data>();
  const [busy, wait] = useState(false);
  const [error, fail] = useState<Key>();
  const [reviewText, type] = useState('');
  const { warning, proceed, requestDiscard } = useUnsavedChanges(!!reviewText.trim(), label, locale);
  const [notice, announce] = useState<Key>();
  const feedback = useRef<HTMLDivElement>(null);
  const review = useRef<HTMLElement>(null);
  const focusReview = useRef(false);
  const stamp = (iso: string) => new Date(iso).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' });

  useEffect(() => {
    let ignore = false;
    type('');
    show(undefined);
    fail(undefined);
    async function load() {
      const [{ data: active }, { data: list }] = await Promise.all([
        get<Active>('/discovery/releases'), get<RevisionList>('/discovery/revisions/list?state=' + filter + '&page=' + page),
      ]);
      if (list.epoch !== active.epoch || (rollback && (rollback !== String(active.epoch) || !active.previousRevision)))
        throw { status: 409 };
      const revision = rollback ? active.previousRevision : id || list.items[0]?.id;
      const result: Data = { active, list };
      if (revision) {
        const query = '?revision=' + encodeURIComponent(revision);
        const { data: selected } = await get<Saved>('/discovery/revisions' + query);
        result.selected = selected;
        if (!rollback && selected.parent === active.revision && selected.base_epoch === active.epoch) {
          const { data: target } = await get<LanguageInfo>('/discovery/languages' + query);
          if (target.epoch !== active.epoch || target.parent !== active.revision || target.revision !== selected.id ||
              target.submitted !== !!selected.submitted_at) throw { status: 409 };
          result.target = target;
          if (!active.localReleases && target.rebuild && target.generation) {
            const { data: health } = await get<HealthReport>('/discovery/health');
            result.build = health.builds.find(build => build.generation === target.generation);
            if (health.epoch !== active.epoch || !result.build) throw { status: 409 };
          }
        }
      }
      if (!ignore) show(result);
    }
    void load().catch(error => { if (!ignore) fail(problem(error)); });
    return () => { ignore = true; };
  }, [get, id, rollback, filter, page, attempt]);

  useEffect(() => {
    if (error || notice) feedback.current?.focus();
    else if (data && focusReview.current) review.current?.focus();
    if (data) focusReview.current = false;
  }, [data, error, notice]);

  function browse(query: Record<string, string> = {}, state = filter, number = 1, message?: Key) {
    if (busy) return;
    const refresh = () => openQueue(query, state, number, message);
    if (message) proceed(refresh);
    else requestDiscard(refresh);
  }

  function openQueue(query: Record<string, string>, state: Filter, number: number, message?: Key) {
    type('');
    show(undefined);
    fail(undefined);
    announce(message);
    focusReview.current = !!(query.draft || query.rollback);
    choose(state);
    flip(number);
    navigate({ view: 'releases', ...query });
    reload(n => n + 1);
  }

  const { active, selected, target, build, list } = data ?? {};
  const parent = { parent: active?.revision, epoch: active?.epoch };
  const ready = target?.ready && !build?.missing && !build?.remaining && !build?.replay;
  const stale = selected && !rollback && !target;
  const locked = busy || error === 'discovery.releaseConflict' || error === 'discovery.releaseUnconfirmed' ||
    error === 'discovery.releaseDenied';
  const submitted = !!selected?.submitted_at;
  const status = selected?.id === active?.revision ? 'discovery.releaseActive'
    : submitted ? 'discovery.submitted' : 'discovery.labRevision';
  const current: Record<string, string> = id ? { draft: id } : rollback ? { rollback } : {};

  async function act(path: string, body: object, message: Key) {
    if (locked || !active) return;
    wait(true);
    fail(undefined);
    announce(undefined);
    try {
      const { data: result } = await post<{ id?: string }>('/discovery/' + path, body);
      if (path === 'revisions' && result.id) browse({ draft: result.id }, 'saved', 1, message);
      else if (path === 'releases/publish' || path === 'releases/rollback') browse({}, 'submitted', 1, message);
      else if (selected) browse({ draft: selected.id }, 'submitted', 1, message);
    } catch (error) { fail(problem(error, true)); }
    finally { wait(false); }
  }

  async function importDraft(file?: File) {
    if (!file || !active || locked) return;
    fail(undefined);
    announce(undefined);
    if (file.size > 900000) return fail('discovery.releaseInvalid');
    try {
      const config: unknown = JSON.parse(await file.text());
      if (!config || typeof config !== 'object' || Array.isArray(config)) return fail('discovery.releaseInvalid');
      if (Object.hasOwn(config, 'vocabulary')) return fail('discovery.releaseProtected');
      await act('revisions', { ...parent, config: { ...config, vocabulary: active.config.vocabulary } },
        'discovery.releaseImported');
    } catch { fail('discovery.releaseInvalid'); }
  }

  const changed = active && selected ? (Object.keys(areas) as (keyof Config)[]).filter(key =>
    JSON.stringify(active.config[key]) !== JSON.stringify(selected.config[key])) : [];
  const editor = selected && target && editorFor(selected.config, changed);
  return <Workspace className="releases editor" aria-busy={busy || (!data && !error)}>
    {warning}
    <div className="hero row">
      <Ornament />
      <div>
        <div className="intro"><h2>{label('discovery.releaseHeading')}</h2>
          <ReleasesHelp label={label} locale={locale} />
          {active && <ReleaseBadge label={label} release={`r${active.epoch} · ${active.generation}`} />}
        </div>
        {active && <p><bdi className="activeId" dir="ltr">{active.revision}</bdi></p>}
      </div>
      <div className="intro">
        <button className="reset" disabled={busy} onClick={() => browse(current, filter, page)}>{label('discovery.healthReload')}</button>
        {active && <button className="reset" onClick={() => download(active)}>{label('discovery.releaseExport')}</button>}
      </div>
    </div>
    <div className={'feedback' + (error ? ' warning' : '')} role={error ? 'alert' : 'status'} tabIndex={-1} ref={feedback}>
      {error ? label(error) : busy ? label('discovery.healthRunning') : notice ? label(notice) :
        !data ? label('discovery.releaseLoading') : null}
      {error && !data && (id || rollback) && <button className="link" onClick={() => browse()}>{label('discovery.releaseQueue')}</button>}
    </div>
    {active && list && <div className="workspace">
      <div className="side">
        <section className="queue panel">
          <div className="bar row">
            <label htmlFor="release-state">{label('discovery.releaseQueue')}</label>
            <select id="release-state" disabled={busy} value={filter} onChange={e => browse({}, e.target.value as Filter)}>
              {filters.map(value => <option key={value} value={value}>{label(`discovery.releaseFilter.${value}`)}</option>)}
            </select>
          </div>
          {!list.items.length && <p className="settings">{label('discovery.releaseEmpty')}</p>}
          <ol>{list.items.map(item => <li key={item.id}>
            <button disabled={busy} aria-pressed={!rollback && item.id === selected?.id}
              onClick={() => browse({ draft: item.id }, filter, page)}>
              <strong>{item.areas.map(key => label(areas[key])).join(' · ') || label('discovery.releaseUnchanged')}</strong>
              <small>{stamp(item.submitted_at || item.created_at)} · <bdi dir="ltr">{item.author}</bdi></small>
              <bdi className="code" dir="ltr">{item.id}</bdi>
            </button>
          </li>)}</ol>
          {(page > 1 || list.more) && <div className="row settings">
            <button className="link" disabled={busy || page === 1} onClick={() => browse({}, filter, page - 1)}>{label('discovery.previous')}</button>
            {label('discovery.page')} {page.toLocaleString(locale)}
            <button className="link" disabled={busy || !list.more} onClick={() => browse({}, filter, page + 1)}>{label('discovery.next')}</button>
          </div>}
        </section>
        <section className="panel settings stack">
          <h3>{label('discovery.releasePredecessor')}</h3>
          {active.previous && active.previousRevision ? <>
            <bdi className="code" dir="ltr">{active.previous} · {active.previousRevision}</bdi>
            {!list.reversible ? <p>{label('discovery.releaseExpired')}</p> :
              <button className="secondary reviewRollback" disabled={busy || !!rollback}
                onClick={() => browse({ rollback: String(active.epoch) }, filter, page)}>{label('discovery.releaseReviewRollback')}</button>}
          </> : <p>{label('discovery.releaseNoPrevious')}</p>}
        </section>
        {canEdit && <form className="panel settings stack" onSubmit={event => {
          event.preventDefault();
          const file = event.currentTarget.querySelector('input')?.files?.[0];
          requestDiscard(() => { void importDraft(file); });
        }}>
          <h3>{label('discovery.releaseImport')}</h3>
          <p>{label('discovery.releaseImportHint')}</p>
          <label>{label('discovery.releaseFile')}<input type="file" required accept="application/json,.json" disabled={locked} /></label>
          <button className="secondary" disabled={locked}>{label('discovery.releaseImportDraft')}</button>
        </form>}
      </div>
      <article className="panel review" tabIndex={-1} ref={review}>
        {!selected ? <p className="settings">{label('discovery.releaseSelect')}</p> : <>
          <div className="settings stack">
            <div className="row">
              <div className="intro">
                <h3 data-indicator={!rollback && status === 'discovery.releaseActive' ? 'active' : stale ? 'error' : 'warning'}>
                  {label(rollback ? 'discovery.releaseReviewRollback' : status)}
                </h3>
                <ReviewHelp label={label} locale={locale} local={!!active.localReleases} />
              </div>
              <small><bdi dir="ltr">{selected.author}</bdi> · {stamp(selected.submitted_at || selected.created_at)}</small>
            </div>
            <div className="intro"><bdi dir="ltr" className="code">{selected.id}</bdi>
              {rollback ? <bdi dir="ltr">{active.previous}</bdi> : <small>{label('discovery.releaseBase')} <bdi dir="ltr">r{selected.base_epoch}</bdi></small>}
            </div>
            {!rollback && <div className="intro">
              <CopyDraft label={label} view="releases" id={selected.id} />
              {editor && (canEdit || editor === 'languages') && <Link className="link" to={'?view=' + editor + '&draft=' + selected.id}>
                {label('discovery.openDraft')} · {label(`discovery.${editor}`)}</Link>}
              {canJudge && ready && <button className="link" onClick={() =>
                open('?view=lab', { state: { revision: selected.id } })}>{label('discovery.openLab')}</button>}
            </div>}
            {stale && <p className="warning">{label(selected.id === active.revision ?
              'discovery.releaseAlreadyActive' : 'discovery.releaseStale')}</p>}
            {rollback && <div className="row"><p>{label('discovery.releaseRollbackHint')}</p>
              <button className="link" disabled={busy} onClick={() => browse({}, filter, page)}>{label('discovery.releaseCancel')}</button></div>}
          </div>
          <Changes key={selected.id} active={active.config} draft={selected.config} changed={changed} rollback={!!rollback} label={label} />
          {target && <div className="impact stack">
            <strong>{label(target.rebuild ? 'discovery.rebuild' : 'discovery.releaseQuery')}</strong>
            {!submitted ? <>
              <p>{label('discovery.releaseAuthor')}</p>
              {canEdit && selected.author === 'admin:' + user && <button className="secondary submitDraft" disabled={locked}
                onClick={() => act('revisions/submit', { revision: selected.id }, 'discovery.releaseHandOff')}>
                {label('discovery.submitDraft')}</button>}
            </> : <>
              <p>{label('discovery.releaseHandOff')}</p>
              {build && <div className="intro"><bdi className="code" dir="ltr">{build.generation}</bdi>
                {!build.prepared ? label('discovery.healthReserved') : build.remaining ?
                  label('discovery.healthRemaining') + ' ' + build.remaining.toLocaleString(locale) :
                  label(build.replay ? 'discovery.healthReplay' : 'discovery.healthDone')}
                {!!build.missing && <span>{label('discovery.healthMissing')} {build.missing.toLocaleString(locale)}</span>}
              </div>}
              {target.rebuild && !ready && (!canOperate ? <p>{label('discovery.operatorNeeded')}</p> :
                !target.generation ? <form className="stage intro" onSubmit={event => {
                  event.preventDefault();
                  const generation = new FormData(event.currentTarget).get('generation');
                  void act('releases/stage', { generation, revision: selected.id }, 'discovery.releaseReserved');
                }}>
                  <label>{label('discovery.healthTag')} <input required dir="ltr" name="generation" value={reviewText} onChange={e => type(e.target.value)} pattern="g[1-9][0-9]{0,15}"
                    placeholder="g23" maxLength={17} disabled={locked} /></label>
                  <button className="secondary" disabled={locked}>{label('discovery.healthrebuild')}</button>
                </form> : !build || !build.prepared || build.remaining || build.replay ?
                  <button className="secondary stage" disabled={locked}
                    onClick={() => act('releases/step', { generation: target.generation }, 'discovery.releaseCopied')}>
                    {label('discovery.healthstep')}</button> : <p>{label('discovery.releaseVectors')}</p>)}
            </>}
          </div>}
          {canPublish && (rollback ? list.reversible : submitted && ready && changed.length > 0) &&
            <Decision reason={reviewText} type={type} label={label} local={!!active.localReleases} rollback={!!rollback} locked={locked} onConfirm={reason => rollback ?
              act('releases/rollback', { ...parent, generation: active.previous, reason },
                active.localReleases ? 'discovery.localRestored' : 'discovery.releaseRestored') :
              act('releases/publish', { ...parent, revision: selected.id, reason,
                ...(target?.rebuild && { generation: target.generation }) },
                active.localReleases ? 'discovery.localPublished' : 'discovery.releasePublished')} />}
        </>}
      </article>
    </div>}
  </Workspace>;
}

function editorFor(config: Config, changed: (keyof Config)[]) {
  if (!changed.length) return;
  if (config.schemaVersion === 2 && changed.every(key => key === 'facets' || key === 'schemaVersion')) return 'fields';
  if (config.analysis && changed.every(key => key === 'analysis' || key === 'mappingHash')) return 'languages';
  if (changed.length === 1) {
    if (config.ranking && changed[0] === 'ranking') return 'profiles';
    if (config.vocabulary && changed[0] === 'vocabulary') return 'vocabulary';
  }
}

function Decision({ reason, type, label, local, rollback, locked, onConfirm }: {
  reason: string; type: (text: string) => void; label: Label; local: boolean; rollback: boolean; locked: boolean; onConfirm: (reason: string) => void;
}) {
  return <form className="decision settings stack" onSubmit={e => {
    e.preventDefault();
    if (!locked && reason.trim()) onConfirm(reason.trim());
  }}>
    <label>{label(rollback ? 'discovery.releaseReverseReason' : 'discovery.releaseReason')}
      <textarea dir="auto" rows={2} required maxLength={512} value={reason} disabled={locked}
        onChange={e => type(e.target.value)} /></label>
    <div className="row">
      <p>{label(local ? 'discovery.localAudit' : 'discovery.releaseAudit')}</p>
      <button className={rollback ? 'rollback' : 'activate'} disabled={locked || !reason.trim()}>
        {label(rollback ? 'discovery.releaseRollback' : 'discovery.releaseActivate')}</button>
    </div>
  </form>;
}

type Change = { area: keyof Config; path: string; before: unknown; after: unknown };
function differences(active: Config, draft: Config, changed: (keyof Config)[]) {
  const rows: Change[] = [];
  const object = (value: unknown): value is Record<string, unknown> =>
    !!value && typeof value === 'object' && !Array.isArray(value);
  function compare(area: keyof Config, path: string, before: unknown, after: unknown) {
    if (JSON.stringify(before) === JSON.stringify(after)) return;
    // The first vocabulary snapshot may add thousands of groups. Keep it
    // pageable like a later update, including when reverting to no vocabulary.
    if (!path && area === 'vocabulary' && (before === undefined || after === undefined)) {
      const empty = { groups: [], rules: [] };
      const count = rows.length;
      compare(area, path, before ?? empty, after ?? empty);
      if (rows.length === count) rows.push({ area, path, before, after });
      return;
    }
    if (object(before) && object(after)) {
      for (const key of new Set([...Object.keys(before), ...Object.keys(after)]))
        compare(area, path ? path + '.' + key : key, before[key], after[key]);
      return;
    }
    // Pair facets and vocabulary entries by identity so a reordering doesn't look like edits to every label.
    if (Array.isArray(before) && Array.isArray(after) &&
        [...before, ...after].every(row => object(row) && ('key' in row || 'id' in row))) {
      const index = (values: Record<string, unknown>[]) => new Map(values.map(row => [String(row.key ?? row.id), row]));
      const left = index(before);
      const right = index(after);
      const ids = new Set([...left.keys(), ...right.keys()]);
      if ([...left.keys()].filter(key => right.has(key)).join() !== [...right.keys()].filter(key => left.has(key)).join())
        rows.push({ area, path, before: [...left.keys()], after: [...right.keys()] });
      for (const key of ids) compare(area, path ? path + '.' + key : key, left.get(key), right.get(key));
      return;
    }
    rows.push({ area, path, before, after });
  }
  for (const key of changed) compare(key, '', active[key], draft[key]);
  return rows;
}

function Changes({ active, draft, changed, rollback, label }: {
  active: Config; draft: Config; changed: (keyof Config)[]; rollback: boolean; label: Label;
}) {
  const [start, skip] = useState(0);
  const rows = differences(active, draft, changed);
  const format = (value: unknown) => value === undefined ? '—' : typeof value === 'string' ? value : JSON.stringify(value);
  if (!rows.length) return <p className="settings">{label('discovery.releaseUnchanged')}</p>;
  return <>
    <table>
      <thead><tr>
        <th scope="col">{label('discovery.releaseChanges')}</th>
        <th scope="col">{label('discovery.releaseActive')}</th>
        <th scope="col">{label(rollback ? 'discovery.releasePredecessor' : 'discovery.labRevision')}</th>
      </tr></thead>
      <tbody>{rows.slice(start, start + 8).map(({ area, path, before, after }, i) => <tr key={i}>
        <th scope="row">{label(areas[area])}{path && <bdi dir="ltr">{path}</bdi>}</th>
        <td><bdi dir="auto">{format(before)}</bdi></td>
        <td><bdi dir="auto">{format(after)}</bdi></td>
      </tr>)}</tbody>
    </table>
    {rows.length > 8 && <div className="row settings">
      <button className="link" disabled={!start} onClick={() => skip(start - 8)}>{label('discovery.previous')}</button>
      <bdi dir="ltr">{start + 1}–{Math.min(rows.length, start + 8)} / {rows.length}</bdi>
      <button className="link" disabled={start + 8 >= rows.length} onClick={() => skip(start + 8)}>{label('discovery.next')}</button>
    </div>}
  </>;
}

const Workspace = styled.section`
  display:grid;gap:16px;grid-template-columns:minmax(0,1fr);overflow-wrap:anywhere;
  .feedback {color:var(--accent)}
  .feedback:empty {display:none}
  .feedback button {margin-inline-start:12px}
  .hero p {font-variant-numeric:tabular-nums}
  .workspace {display:grid;grid-template-columns:minmax(290px,30%) minmax(0,1fr);gap:20px;align-items:start}
  .side,.stack {display:grid;gap:12px;grid-template-columns:minmax(0,1fr)}
  .side {gap:16px}
  .review {overflow-wrap:anywhere}
  .review .intro {gap:8px 16px}
  .queue ol {list-style:none;max-height:430px;overflow:auto;padding:6px}
  .queue li+li {border-top:1px solid var(--rule)}
  .queue li button {display:grid;gap:5px;text-align:start;color:var(--ink);width:100%;padding:12px;
    border:0;background:white;border-radius:6px;overflow-wrap:anywhere}
  .queue button:hover:not(:disabled) {background:var(--surface)}
  .queue button[aria-pressed=true] {background:var(--tint);border-inline-start:4px solid var(--accent)}
  .queue li bdi {font-size:11px}
  .settings p,.impact p {color:var(--sub);font-size:13px;max-width:65ch}
  textarea,select,input {font:inherit;background:white;color:var(--ink);border:1px solid var(--control-border);
    border-radius:6px;max-width:100%;padding:7px}
  textarea,input[type=file] {display:block;width:100%;margin-top:6px;font-weight:400}
  textarea {resize:vertical;line-height:1.5;font-size:14px}
  .secondary,.activate,.rollback {border:1px solid var(--control-border);background:white;border-radius:6px;
    padding:9px 14px;color:var(--accent);font-size:13px;font-weight:600;justify-self:start}
  .secondary:hover:not(:disabled) {background:var(--tint)}
  .activate {background:var(--accent);color:white;border-color:var(--accent)}
  .rollback {background:#8c3c24;color:white;border-color:#8c3c24}
  .decision {border-top:1px solid var(--rule)}
  .decision p {max-width:42ch}
  .stage input {width:12em}
  table {width:100%;table-layout:fixed;border-collapse:collapse;font-size:13px}
  th,td {vertical-align:top;text-align:start;padding:11px 16px;border-top:1px solid var(--rule);overflow-wrap:anywhere}
  th {font-weight:600}
  th bdi {display:block;color:var(--sub);font-size:12px;font-weight:400}
  thead th {background:var(--surface);color:var(--sub)}
  tr>:last-child {background:var(--tint);color:var(--accent)}
  td {font-variant-numeric:tabular-nums;white-space:pre-wrap}
  @media(max-width:960px) {
    .workspace {grid-template-columns:minmax(0,1fr)}
    .queue ol {max-height:190px}
  }
  @media(max-width:560px) {
    th,td {padding:8px}
    .settings {padding:14px}
    .intro button {max-width:100%;white-space:normal}
  }
`;
