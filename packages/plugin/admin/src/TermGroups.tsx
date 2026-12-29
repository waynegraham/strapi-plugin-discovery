import { useEffect, useMemo, useState } from 'react';
import { ArrowClockwise, ExternalLink } from '@strapi/icons';
import { useFetchClient, useRBAC } from '@strapi/strapi/admin';
import { Link } from 'react-router-dom';
import styled from 'styled-components';
import type { TermInfo } from '../../server/src/api/vocabulary';
import type { Group } from '../../server/src/search-core/vocabulary';
import type { Label } from './Overview';
import { GroupHelp, groupViews } from './VocabularyHelp';

const uid = 'api::search-term-group.search-term-group';
export const groupCollection = '/content-manager/collection-types/' + uid;
export type Published = { digest: string; groups: Group[] };
type Props = {
  info: TermInfo; label: Label; locale: 'ar' | 'en'; busy: boolean;
  loaded?: Published; onLoad: (value: Published) => void;
};
type View = typeof groupViews[number];
type Row = Group & { change?: 'added' | 'updated' | 'removed' };
const pageSize = 4;

// Compare the published collection with active search, even when looking at a
// saved draft. A rename or change in expansion order keeps the same group ID.
function compare(active: Group[], published: Group[]) {
  const previous = new Map(active.map(group => [group.id, group]));
  const changes: Row[] = [];
  for (const group of published) {
    const prior = previous.get(group.id);
    previous.delete(group.id);
    if (!prior) changes.push({ ...group, change: 'added' });
    else if (prior.label !== group.label || prior.terms.length !== group.terms.length ||
      prior.terms.some((term, index) => term !== group.terms[index])) changes.push({ ...group, change: 'updated' });
  }
  for (const group of previous.values()) changes.push({ ...group, change: 'removed' });
  return changes;
}

export function TermGroups({ info, label, locale, busy, loaded, onLoad }: Props) {
  const { get } = useFetchClient();
  const { allowedActions, isLoading } = useRBAC([{ action: 'plugin::content-manager.explorer.read', subject: uid }]);
  const canOpen = info.canCreateGroups || allowedActions.canRead;
  const [published, setPublished] = useState<Published>();
  const [error, fail] = useState(false);
  const [attempt, refresh] = useState(0);
  const [view, select] = useState<View>(info.revision ? 'draft' : info.canImport ? 'published' : 'active');
  const [page, turn] = useState(0);
  const number = new Intl.NumberFormat(locale);
  const active = info.activeGroups ?? info.vocabulary.groups;
  const draft = loaded?.groups ?? (info.revision ? info.vocabulary.groups : undefined);
  const pending = useMemo(() => published && compare(active, published.groups), [active, published]);
  const sets = { published: published?.groups, active, pending, draft };
  const rows: Row[] | undefined = sets[view];
  const start = page * pageSize;
  const stale = loaded && published && loaded.digest !== published.digest;

  // Refreshing the list must never replace the draft or its reviewed digest.
  useEffect(() => {
    if (!info.canImport) return;
    let ignore = false;
    setPublished(undefined);
    fail(false);
    void get<Published>('/discovery/vocabulary/groups').then(({ data }) => {
      if (!ignore) setPublished(data);
    }).catch(() => { if (!ignore) fail(true); });
    return () => { ignore = true; };
  }, [get, attempt, info.canImport]);

  function show(next: View) {
    select(next);
    turn(0);
  }
  function reload() {
    turn(0);
    refresh(value => value + 1);
  }
  useEffect(() => {
    if (!info.canImport) return;
    const returned = () => { if (document.visibilityState === 'visible') reload(); };
    document.addEventListener('visibilitychange', returned);
    return () => document.removeEventListener('visibilitychange', returned);
  }, [info.canImport]);

  return <Panel className="panel termGroups">
    <div className="row heading">
      <div>
        <div className="intro">
          <h3>{label('discovery.termGroups')}</h3>
          {info.canImport && <GroupHelp label={label} locale={locale} />}
        </div>
        <p>{label(!info.canImport ? 'discovery.noSource' : canOpen || isLoading
          ? 'discovery.groupLocation' : 'discovery.groupAccess')}</p>
      </div>
      {info.canImport && canOpen && <Link className="manage" to={groupCollection} target="_blank" rel="noreferrer"
        aria-label={label('discovery.manageGroups') + ' (' + label('discovery.newTab') + ')'}>
        {label('discovery.manageGroups')}<ExternalLink aria-hidden />
      </Link>}
    </div>
    <div className="row controls">
      <div className="views" role="group" aria-label={label('discovery.termGroups')}>
        {groupViews.map(key => {
          if (key === 'draft' ? !draft : key !== 'active' && !info.canImport) return null;
          const items = sets[key];
          return <button key={key} data-groups={key} aria-pressed={view === key} disabled={!items}
            onClick={() => show(key)}>
            {label(`discovery.groups.${key}`)} <bdi dir="ltr">{items ? number.format(items.length) : '—'}</bdi>
          </button>;
        })}
      </div>
      {info.canImport && <button className="link refreshGroups" disabled={!published && !error} onClick={reload}>
        <ArrowClockwise aria-hidden />{label('discovery.healthReload')}</button>}
    </div>
    {error && <p className="warning" role="alert">{label('discovery.groupError')}</p>}
    {rows ? <div className="groupList">
      {view === 'pending' && !!rows.length && <p>{label('discovery.groupDifference')}</p>}
      {!rows.length && <p>{label(`discovery.groups.empty.${view}`)}</p>}
      {rows.slice(start, start + pageSize).map(group => <div className="groupRow" key={group.id}>
        <strong><bdi>{group.label}</bdi></strong>
        <div className="groupTerms">{group.terms.map((term, index) => <bdi key={index}>{term}</bdi>)}</div>
        {group.change && <span data-change={group.change}>{label(`discovery.groups.${group.change}`)}</span>}
      </div>)}
      {rows.length > pageSize && <div className="row pageGroups">
        <button className="link" disabled={!page} onClick={() => turn(page - 1)}>{label('discovery.previous')}</button>
        <bdi dir="ltr">{number.format(page + 1)} / {number.format(Math.ceil(rows.length / pageSize))}</bdi>
        <button className="link" disabled={start + pageSize >= rows.length} onClick={() => turn(page + 1)}>
          {label('discovery.next')}</button>
      </div>}
    </div> : !error && <p className="waiting" role="status">{label('discovery.groupLoading')}</p>}
    {info.canImport && published && <div className="row transfer">
      <p role="status">{label(stale ? 'discovery.groupStale' : loaded ? 'discovery.importReady' : 'discovery.importHint')}</p>
      <button className="import" disabled={busy || loaded?.digest === published.digest ||
        (!published.groups.length && !(draft ?? active).length)}
        onClick={() => { onLoad(published); show('draft'); }}>{label('discovery.importGroups')}</button>
    </div>}
  </Panel>;
}

const Panel = styled.section`
  margin-top:20px;overflow-wrap:anywhere;
  .heading {padding:18px 20px 14px}
  .heading p {margin-top:4px}
  p {color:var(--sub);font-size:13px;line-height:1.55}
  .manage,.refreshGroups,.views button {display:inline-flex;align-items:center;gap:8px}
  .manage,.import {border-radius:7px;font-size:14px;font-weight:600;padding:10px 15px;line-height:1.4}
  .manage {background:var(--accent);color:white;text-decoration:none}
  .manage:hover {background:var(--brand-deep)}
  .manage svg {fill:currentColor;width:16px;height:16px;flex-shrink:0}
  .controls {padding:0 20px;border-bottom:1px solid var(--rule);gap:4px 16px}
  .views {display:flex;gap:0 18px;flex-wrap:wrap}
  .views button {color:var(--sub);padding:9px 0;background:transparent;font-size:13px;font-weight:600;
    border:0;border-bottom:3px solid transparent}
  .views button[aria-pressed=true] {color:var(--accent);border-color:currentColor}
  .views bdi {background:var(--tint);color:var(--ink);border-radius:5px;padding:1px 7px}
  [data-groups=pending]:enabled bdi {background:#fff0ce;color:#744410}
  .views button[aria-pressed=true] bdi {background:var(--accent);color:white}
  .refreshGroups {padding:8px 0}
  .groupList,.waiting {padding:0 20px}
  .groupList p,.waiting,.pageGroups {padding-block:12px}
  .groupRow {display:grid;align-items:center;grid-template-columns:minmax(110px,20%) 1fr auto;
    gap:6px 16px;padding:10px 0;font-size:14px}
  .groupRow+.groupRow,.pageGroups {border-top:1px solid var(--rule)}
  .groupTerms {display:flex;flex-wrap:wrap;gap:4px 8px;min-width:0}
  .groupTerms bdi {background:var(--tint);border-radius:5px;padding:3px 8px;max-width:100%}
  [data-change] {font-size:13px;font-weight:600;color:var(--accent)}
  [data-change=removed] {color:#993c28}
  [data-change=updated] {color:#77500e}
  .transfer {background:var(--surface);padding:11px 20px;border-radius:0 0 12px 12px;border-top:1px solid var(--rule)}
  .transfer p {flex:1 1 300px}
  .import {background:white;border:1px solid var(--control-border);color:var(--accent);padding:7px 12px;font-size:13px}
  .import:hover:enabled {background:var(--tint)}
  @media(max-width:660px) {
    .heading,.controls,.groupList,.transfer {padding-inline:14px}
    .groupRow {grid-template-columns:1fr auto}
    .groupTerms {grid-column:1/-1;grid-row:2}
    .views {gap:0 12px}
    .manage {justify-content:center;width:100%}
  }
`;
