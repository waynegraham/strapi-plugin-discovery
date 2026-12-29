import { useEffect, useState } from 'react';
import { useFetchClient } from '@strapi/strapi/admin';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Search } from '@strapi/icons';
import type { ProfileInfo, ProfilePreview } from '../../server/src/api/profiles';
import type { Ranking } from '../../server/src/search-core/ranking';
import type { Label } from './Overview';
import { useUnsavedChanges } from './useUnsavedChanges';
import { Ornament } from './Playground';
import { DraftNotice, ReleaseBadge } from './Drafts';
import { ProfileBoosts, validBoost } from './ProfileBoosts';
import { RankingHelp, ResultsHelp } from './ProfileHelp';

type Props = { label: Label; locale: 'ar' | 'en'; judge?: boolean };
type Problem = Parameters<Label>[0];
const endpoint = '/discovery/profiles';

function profileKey({ overrides, ...settings }: Ranking) {
  return JSON.stringify([settings, Object.entries(overrides ?? {}).sort()]);
}

function problem(error: unknown): Problem {
  const status = (error as { status?: number })?.status;
  return status === 409 ? 'discovery.stale' : status === 400 ? 'discovery.invalidProfile'
    : status === 429 ? 'discovery.limited' : 'discovery.profileError';
}

export function Profiles(props: Props) {
  const [params, navigate] = useSearchParams();
  const id = params.get('draft') || null;
  const { get } = useFetchClient();
  const [info, load] = useState<ProfileInfo>();
  const [query, type] = useState('');
  const [error, fail] = useState<Problem>();
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let ignore = false;
    load(undefined);
    fail(undefined);
    void get<ProfileInfo>(endpoint + (id ? '?revision=' + encodeURIComponent(id) : ''))
      .then(({ data }) => { if (!ignore) load(data); })
      .catch(error => { if (!ignore) fail(problem(error)); });
    return () => { ignore = true; };
  }, [get, id, attempt]);
  function open(draft?: string) {
    navigate({ view: 'profiles', ...(draft && { draft }) });
    retry(n => n + 1);
  }
  if (!info || (info.revision ?? null) !== id) return <div className="empty" role={error ? 'alert' : 'status'}>
    {error ? <><p>{props.label(error)}</p>
      <button className="link" onClick={() => open()}>{props.label('discovery.reload')}</button></>
      : props.label('discovery.fieldWait')}
  </div>;
  return <Editor {...props} info={info} open={open} query={query} type={type} />;
}

function Editor({ info, label, locale, open, query, type, judge }: Props & {
  info: ProfileInfo; open: (draft?: string) => void; query: string; type: (value: string) => void;
}) {
  const { post } = useFetchClient();
  const navigate = useNavigate();
  const { parent, epoch, release, revision, submitted } = info;
  const [ranking, set] = useState<Ranking>(info.ranking);
  const { boosts, overrides, language, candidateLimit, fusion } = ranking;
  const [result, show] = useState<ProfilePreview>();
  const [busy, wait] = useState(false);
  const [error, fail] = useState<Problem>();
  const dirty = profileKey(ranking) !== profileKey(info.ranking);
  const { warning, proceed, requestDiscard } = useUnsavedChanges(dirty, label, locale);
  const saved = revision && !dirty;
  const unavailable = Object.keys(overrides ?? {}).some(key => !info.boostFields.some(field => field === key));
  const invalid = unavailable ? 'discovery.boostUnavailable'
    : !Number.isInteger(candidateLimit) || candidateLimit < 1 || candidateLimit > 500 ||
    !Object.values(boosts).every(validBoost) || !Object.values(overrides ?? {}).every(validBoost) ? 'discovery.invalidProfile'
    : fusion.lexical + fusion.semantic !== 1 || fusion.lexical < 0 || fusion.semantic < 0
      ? 'discovery.invalidFusion' : undefined;
  const format = new Intl.NumberFormat(locale, { maximumFractionDigits: 3 });
  const clear = () => { fail(undefined); show(undefined); };
  function update(next: Ranking) {
    clear();
    set(next);
  }
  const change = (value: Partial<Ranking>) => update({ ...ranking, ...value });
  async function run(action: () => Promise<void>) {
    if (busy || invalid) return;
    wait(true);
    clear();
    try { await action(); }
    catch (error) { fail(problem(error)); }
    finally { wait(false); }
  }
  const save = () => run(async () => {
    if (saved) {
      await post('/discovery/revisions/submit', { revision });
      open(revision);
    } else {
      const { data } = await post<{ revision: string }>(endpoint + '/drafts', { parent, epoch, ranking });
      proceed(() => open(data.revision));
    }
  });
  const preview = () => run(async () => {
    if (!query.trim()) return;
    const { data } = await post<ProfilePreview>(endpoint + '/preview', {
      release, query, locale, ...(saved ? { revision } : { ranking }),
    });
    show(data);
  });
  const value = (n: number) => Number.isFinite(n) ? n : '';
  const compare = () => requestDiscard(
    () => navigate('?view=lab', { state: { query, ...(saved ? { revision } : { ranking }) } }),
    { title: label('discovery.compareTitle'), hint: label('discovery.compareHint'), confirm: label('discovery.openLab') },
  );

  return <div className="editor profiles" aria-busy={busy}>
    {warning}
    <div className="hero row"><Ornament />
      <div>
        <div className="intro"><h2>{label('discovery.profileHeading')}</h2>
          <ReleaseBadge label={label} release={parent ? release : undefined} draft={dirty || !!revision} />
        </div>
        <p>{label(parent ? 'discovery.profileHint' : 'discovery.profileSandbox')}</p>
      </div>
      <div className="intro">
        {judge && <button className="reset" disabled={busy || !!invalid} onClick={compare}>
          {label('discovery.openLab')}</button>}
        <button className="reset" disabled={busy} aria-describedby="defaults-hint" onClick={() => requestDiscard(() => open())}>
          {label(revision ? 'discovery.activeSettings' : 'discovery.discard')}</button>
        {parent && <button className="persist" disabled={busy || !!invalid || (!dirty && (!revision || submitted))}
          onClick={save}>{label(saved ? submitted ? 'discovery.submitted' : 'discovery.submitDraft' : 'discovery.save')}</button>}
      </div>
    </div>
    {saved && revision && <DraftNotice label={label} view="profiles" id={revision} submitted={submitted} />}
    {(invalid || error) && <div className="notice warning" role="alert">{label((invalid || error)!)}</div>}
    <div className="profileGrid">
      <section className="panel">
        <ProfileBoosts info={info} ranking={ranking} update={update} label={label} locale={locale} busy={busy}
          requestDiscard={requestDiscard} />
        <div className="bar intro rankingSettings">
          <h3>{label('discovery.rankingSettings')}</h3>
          <RankingHelp label={label} locale={locale} hybridAvailable={info.hybridAvailable} />
        </div>
        <fieldset className="settings" disabled={busy} aria-label={label('discovery.rankingSettings')}>
          <div className="inputs controls">
            <label>{label('discovery.languagePreference')}<select name="preference" value={language}
              onChange={e => change({ language: e.target.value as Ranking['language'] })}>
              {(['auto', 'equal', 'ar', 'en'] as const).map(key => <option key={key} value={key}>
                {label(`discovery.prefer.${key}`)}</option>)}
            </select></label>
            <label>{label('discovery.candidateLimit')}<input name="candidateLimit" type="number" dir="ltr"
              min="1" max="500" value={value(candidateLimit)} onChange={e => change({ candidateLimit: e.target.valueAsNumber })} /></label>
          </div>
          <p>{label('discovery.candidateHint')}</p>
          <h4>{label('discovery.rankingMode')}</h4>
          <div className="languages modes" role="group" aria-label={label('discovery.rankingMode')}>
            <button type="button" aria-pressed="true">{label('discovery.lexical')}</button>
            <button type="button" disabled>{label('discovery.semantic')}</button>
            <button type="button" disabled>{label('discovery.hybrid')}</button>
          </div>
          {info.hybridAvailable && <>
            <div className="inputs fusion">
              <label>{label('discovery.fusionPreset')}<select name="preset" value={fusion.preset}
                onChange={e => {
                  const preset = e.target.value as Ranking['fusion']['preset'];
                  change({ fusion: preset === 'custom' ? { ...fusion, preset } : { preset, ...info.presets[preset] } });
                }}>
                {(['precise', 'balanced', 'discovery', 'custom'] as const).map(key => <option key={key} value={key}>
                  {label(`discovery.preset.${key}`)}</option>)}
              </select></label>
              {(['lexical', 'semantic'] as const).map(key => <label key={key}>{label(`discovery.${key}`)}
                <input name={key} type="number" dir="ltr" min="0" max="1" step="0.01" value={value(fusion[key])}
                  disabled={fusion.preset !== 'custom'} onChange={e => change({ fusion: { ...fusion, [key]: e.target.valueAsNumber } })} />
              </label>)}
            </div>
            <p>{label('discovery.futureFusion')}</p>
          </>}
        </fieldset>
      </section>
      <section className="panel sample">
        <div className="bar row">
          <div className="intro"><h3>{label('discovery.rankPreview')}</h3>
            <ResultsHelp label={label} locale={locale} judge={judge} canSave={!!parent} />
          </div>
          <span className="pill" data-indicator={dirty || revision ? 'warning' : 'active'}>
            {label(dirty || revision ? 'discovery.draftPreview' : 'discovery.activeProfile')}
          </span>
        </div>
        <div className="example">
          <form className="search" onSubmit={e => { e.preventDefault(); void preview(); }}>
            <Search />
            <input dir="auto" maxLength={256} value={query} aria-label={label('discovery.testQuery')}
              placeholder={label('discovery.hint')} disabled={busy} onChange={e => { clear(); type(e.target.value); }} />
            <button disabled={busy || !!invalid || !query.trim()}>{label('discovery.rankTest')}</button>
          </form>
          <div aria-live="polite">
            {!result ? <p>{label(busy ? 'discovery.fieldWait' : 'discovery.rankHint')}</p>
              : <>
                <div className="row summary">
                  <strong>{label('discovery.candidates')} · {format.format(result.candidates)}</strong>
                  <bdi className="code" dir="ltr">{result.profileId.slice(0, 12)}</bdi>
                </div>
                {!result.items.length && <p>{label('discovery.noHits')}</p>}
                <ol className="list">{result.items.map((item, i) => <li key={item.documentId}>
                  <span className="rank">{format.format(i + 1)}</span>
                  <div className="record">
                    <bdi className="code" dir="ltr">{item.identifier}</bdi>
                    <h4 lang={item.locale}><bdi>{item.title}</bdi></h4>
                    <div className="signals">{item.signals.map(s =>
                      <span key={s.field + s.language}>{label(`discovery.boost.${s.field}`)}
                        {s.language && <bdi dir="ltr">{s.language.toUpperCase()}</bdi>}
                        <bdi dir="ltr">×{Number(s.boost.toFixed(3))}</bdi>
                      </span>)}</div>
                  </div>
                  <span className="score"><small>{label('discovery.score')}</small>
                    <bdi dir="ltr">{item.score.toFixed(3)}</bdi></span>
                </li>)}</ol>
                {!!result.items.length && <p>{label('discovery.signalHint')}</p>}
              </>}
          </div>
        </div>
      </section>
    </div>
  </div>;
}
