import { useEffect, useState } from 'react';
import { useFetchClient } from '@strapi/strapi/admin';
import { useSearchParams } from 'react-router-dom';
import styled from 'styled-components';
import type { revision, RevisionList } from '../../server/src/sync/revisions';
import type { Label } from './Overview';

type Key = Parameters<Label>[0];
type Editor = 'fields' | 'languages' | 'profiles' | 'vocabulary';
export type Config = Awaited<ReturnType<typeof revision>>['config'];
export const areas: Record<keyof Config, Key> = {
  facets: 'discovery.fields', schemaVersion: 'discovery.releaseSchema', analysis: 'discovery.languages',
  ranking: 'discovery.profiles', vocabulary: 'discovery.vocabulary', mappingHash: 'discovery.releaseMapping',
  rankedProfiles: 'discovery.releaseModes', snippetLength: 'discovery.releaseLength', codec: 'discovery.releaseCodec',
  provider: 'discovery.service', profile: 'discovery.activeProfile',
};

export function ReleaseBadge({ label, release, draft, snapshot }: {
  label: Label; release?: string; draft?: boolean; snapshot?: boolean;
}) {
  const status = !release ? 'discovery.previewOnly' : snapshot ? 'discovery.snapshot'
    : draft ? 'discovery.draftPreview' : 'discovery.releaseActive';
  return <span className="source" data-indicator={status === 'discovery.releaseActive' ? 'active' : 'warning'}>
    {label(status)}{release && <> · <bdi dir="ltr">{release}</bdi></>}
  </span>;
}

type CopyProps = { id: string; label: Label; view: Editor | 'releases' };
const address = (view: CopyProps['view'], id: string) => '?view=' + view + '&draft=' + id;

export function CopyDraft({ id, label, view }: CopyProps) {
  const [notice, announce] = useState<Key>();
  async function copy(kind: 'editor' | 'id' | 'review') {
    const url = new URL(address(kind === 'review' ? 'releases' : view, id), window.location.href);
    try {
      await navigator.clipboard.writeText(kind === 'id' ? id : url.href);
      announce(kind === 'id' ? 'discovery.releaseCopiedId' : kind === 'review' ?
        'discovery.releaseCopiedReview' : 'discovery.releaseCopiedLink');
    } catch { announce('discovery.releaseCopyFailed'); }
  }
  return <>
    <button type="button" className="link copyLink" onClick={() => copy('editor')}>{label('discovery.releaseCopyLink')}</button>
    <button type="button" className="link copyId" onClick={() => copy('id')}>{label('discovery.releaseCopyId')}</button>
    {view !== 'releases' && <button type="button" className="link copyReview" onClick={() => copy('review')}>
      {label('discovery.releaseCopyReview')}</button>}
    <span role="status" className="copied">{notice && label(notice)}</span>
  </>;
}

export function DraftNotice({ id, label, view, submitted, needsBuild, back }: CopyProps & {
  submitted?: boolean; needsBuild?: boolean; back?: () => void;
}) {
  const [, navigate] = useSearchParams();
  return <Notice className="notice draftHandoff">
    <div className="intro">
      <strong>{label(submitted ? 'discovery.submitted' : 'discovery.saved')}</strong>
      <a href={address(view, id)} title={label('discovery.openDraft')}><bdi dir="ltr">{id}</bdi></a>
      <CopyDraft id={id} label={label} view={view} />
    </div>
    <div className="intro">
      <span role="status">{label(submitted ? 'discovery.releaseShare' : 'discovery.releaseAuthor')}
        {submitted && needsBuild && <strong className="requiresBuild"> {label('discovery.operatorNeeded')}</strong>}
      </span>
      <button className="link reviewDraft" onClick={() => navigate({ view: 'releases', draft: id })}>
        {label('discovery.releaseOpen')}</button>
      {back && <button className="link" onClick={back}>{label('discovery.activeSettings')}</button>}
    </div>
  </Notice>;
}

export function DraftPicker({ label, locale, revision, disabled, select }: {
  label: Label; locale: string; revision: string; disabled: boolean; select: (id: string) => void;
}) {
  const { get } = useFetchClient();
  const [state, choose] = useState<'saved' | 'submitted'>('submitted');
  const [page, flip] = useState(1);
  const [list, show] = useState<RevisionList>();
  const [error, fail] = useState<Key>();
  useEffect(() => {
    let ignore = false;
    show(undefined);
    fail(undefined);
    void get<RevisionList>('/discovery/revisions/list?state=' + state + '&page=' + page)
      .then(({ data }) => { if (!ignore) show(data); })
      .catch(e => { if (!ignore) fail(e?.status === 404 ? 'discovery.releaseDisabled' : 'discovery.releaseError'); });
    return () => { ignore = true; };
  }, [get, state, page]);
  const selected = list?.items.some(item => item.id === revision) ? revision : '';
  return <Picker className="draftPicker">
    <div className="intro">
      <select className="variant" aria-label={label('discovery.releaseQueue')} value={state}
        disabled={disabled} onChange={event => { choose(event.target.value === 'saved' ? 'saved' : 'submitted'); flip(1); }}>
        <option value="submitted">{label('discovery.releaseFilter.submitted')}</option>
        <option value="saved">{label('discovery.releaseFilter.saved')}</option>
      </select>
      <select className="variant" name="revision" aria-label={label('discovery.releasePick')} value={selected}
        disabled={disabled || !list?.items.length} onChange={event => select(event.target.value)}>
        <option value="" disabled>{label(list && !list.items.length ? 'discovery.releaseEmpty' : 'discovery.releasePick')}</option>
        {list?.items.map(item => <option key={item.id} value={item.id}>
          {item.areas.map(key => label(areas[key])).join(' · ') || label('discovery.releaseUnchanged')}
          {' · ' + new Date(item.submitted_at ?? item.created_at).toLocaleString(locale)}
          {' · \u2066' + item.author + ' · ' + item.id + '\u2069'}
        </option>)}
      </select>
      {list && (page > 1 || list.more) && <>
        <button type="button" className="reset" disabled={disabled || page <= 1}
          onClick={() => flip(page - 1)}>{label('discovery.previous')}</button>
        <button type="button" className="reset" disabled={disabled || !list.more}
          onClick={() => flip(page + 1)}>{label('discovery.next')}</button>
      </>}
    </div>
    <p role="status">{label(error ?? 'discovery.releasePickHint')}</p>
  </Picker>;
}

const Notice = styled.div`
  .intro+.intro {margin-top:8px;font-size:13px}
  .copied:empty {display:none}
`;

const Picker = styled.div`
  width:100%;min-width:0;
  select {max-width:100%}
  select[name=revision] {flex:1 1 22em;min-width:0}
`;
