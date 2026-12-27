import { useEffect, useState } from 'react';
import { Search } from '@strapi/icons';
import { useSearchParams } from 'react-router-dom';
import { useFetchClient } from '@strapi/strapi/admin';
import type { Analysis, LanguageInfo } from '../../server/src/api/languages';
import type { Label } from './Overview';
import { Ornament } from './Playground';

type Props = { label: Label; edit: boolean; operate: boolean };
type Language = 'ar' | 'en';
const samples = { ar: 'أَوْقَــاف الكتب على علي ١٢٣', en: 'Books Musée Qurʾān مُصْحَف' };
const names = { ar: 'discovery.arabic', en: 'discovery.english' } as const;
const options = ['normalizeArabic', 'foldAccents'] as const;
const locales = ['ar', 'en'] as const;
const split = (text: string) => text.split('\n').map(s => s.trim()).filter(Boolean);
type Problem = 'discovery.analysisFailed' | 'discovery.stale' | 'discovery.limited' | 'discovery.invalidWords';
function problem(error: unknown): Problem {
  const status = (error as { status?: number })?.status;
  return status === 409 ? 'discovery.stale' : status === 400 ? 'discovery.invalidWords'
    : status === 429 ? 'discovery.limited' : 'discovery.analysisFailed';
}

export function Languages(props: Props) {
  const { get } = useFetchClient();
  const [params, navigate] = useSearchParams();
  const id = params.get('draft');
  const [info, load] = useState<LanguageInfo>();
  const [error, fail] = useState<Problem>();
  const [attempt, retry] = useState(0);
  const [language, select] = useState<Language>('ar');
  const [text, type] = useState(samples.ar);
  useEffect(() => {
    let ignore = false;
    fail(undefined);
    load(undefined);
    void get<LanguageInfo>('/discovery/languages' + (id ? '?revision=' + encodeURIComponent(id) : ''))
      .then(({ data }) => { if (!ignore) load(data); })
      .catch(error => { if (!ignore) fail(problem(error)); });
    return () => { ignore = true; };
  }, [get, id, attempt]);

  const open = (draft?: string) => {
    navigate({ view: 'languages', ...(draft && { draft }) });
    retry(n => n + 1);
  };
  if (!info || info.revision !== (id || undefined)) return <div className="empty" role={error ? 'alert' : 'status'}>
    {error ? <><p>{props.label(error)}</p>
      <button className="link" onClick={() => open()}>{props.label('discovery.reload')}</button></>
      : props.label('discovery.fieldWait')}
  </div>;
  return <Inspector {...props} info={info} open={open} language={language} text={text} type={type}
    select={value => { if (text === samples[language]) type(samples[value]); select(value); }} />;
}

function Inspector({ info, open, label, edit, operate, language, select, text, type }: Props & {
  info: LanguageInfo; open: (draft?: string) => void; text: string; type: (value: string) => void;
  language: Language; select: (value: Language) => void;
}) {
  const { post } = useFetchClient();
  const { parent, epoch, revision, submitted, analysis, release, ready } = info;
  const [settings, set] = useState(analysis);
  const [words, change] = useState({ ar: analysis.protected.ar.join('\n'), en: analysis.protected.en.join('\n') });
  const [result, show] = useState<Analysis>();
  const [busy, wait] = useState(false);
  const [error, fail] = useState<Problem>();
  const [copied, count] = useState(0);
  const proposed = { ...settings, protected: { ar: split(words.ar), en: split(words.en) } };
  const dirty = JSON.stringify(proposed) !== JSON.stringify(analysis);
  const canEdit = !!parent && edit && !revision;
  const blocked = !ready || dirty;
  const clear = () => { show(undefined); fail(undefined); };
  async function run(action: () => Promise<void>) {
    if (busy) return;
    wait(true);
    clear();
    try { await action(); }
    catch (error) { fail(problem(error)); }
    finally { wait(false); }
  }
  const inspect = () => run(async () => {
    if (blocked || !text.trim()) return;
    const response = await post<Analysis>('/discovery/languages/analyze', { language, text, release, revision });
    show(response.data);
  });
  const save = () => run(async () => {
    const { data } = await post<{ revision: string }>('/discovery/languages/drafts', { parent, epoch, analysis: proposed });
    open(data.revision);
  });
  const submit = () => run(async () => {
    await post('/discovery/revisions/submit', { revision });
    open(revision);
  });
  const build = () => run(async () => {
    const generation = info.generation ?? 'g' + Date.now();
    if (!info.generation) await post('/discovery/releases/stage', { generation, revision });
    for (;;) {
      const { data } = await post<{ copied: number; ready: boolean }>('/discovery/releases/step', { generation });
      count(n => n + data.copied);
      if (data.ready) break;
    }
    open(revision);
  });

  return <div className="editor inspector" aria-busy={busy}>
    <div className="hero">
      <Ornament />
      <div className="row">
        <div className="intro">
          <h2>{label('discovery.inspector')}</h2>
          <span className="source">{label(revision ? 'discovery.draftPreview' : parent ? 'discovery.live' : 'discovery.snapshot')}
            {' · '}<bdi dir="ltr">{info.generation ?? release}</bdi></span>
        </div>
        <div className="languages" role="group" aria-label={label('discovery.analyzerLanguage')}>
          {locales.map(lang => <button key={lang} disabled={busy} aria-pressed={language === lang}
            onClick={() => { clear(); select(lang); }}>{label(names[lang])}</button>)}
        </div>
      </div>
      <form className="search" onSubmit={e => { e.preventDefault(); void inspect(); }}>
        <Search />
        <input dir="auto" value={text} maxLength={512} disabled={busy} aria-label={label('discovery.sampleText')}
          onChange={e => { clear(); type(e.target.value); }} />
        <button disabled={busy || blocked || !text.trim()}>{label('discovery.analyze')}</button>
      </form>
      <p>{label('discovery.analyzeHint')}</p>
    </div>
    {error && <div role="alert" className="notice warning">{label(error)}
      {error !== 'discovery.invalidWords' && <button className="link" onClick={() => open(error === 'discovery.stale'
        ? undefined : revision)}>{label('discovery.reload')}</button>}</div>}
    {revision && <div className="notice row">
      <div>{label(submitted ? 'discovery.submitted' : 'discovery.saved')} · <a href={'?view=languages&draft=' + revision}>
        <bdi dir="ltr">{revision}</bdi></a></div>
      <button className="link" disabled={busy} onClick={() => open()}>{label('discovery.activeSettings')}</button>
    </div>}
    <div className="analysisLayout">
      <section className="panel" aria-live="polite">
        <div className="bar row"><h3>{label('discovery.engineTokens')}</h3>
          <span className="pill">{label(names[language])}</span></div>
        {!result ? <div className="empty"><p>{label(blocked ? 'discovery.needsBuild' : busy
          ? 'discovery.fieldWait' : 'discovery.runHint')}</p></div>
          : result.groups.map(group => <div key={group.kind} className="lane" data-kind={group.kind}>
            <div className="row"><strong>{label(`discovery.${group.kind}`)}</strong>
              <bdi className="code" dir="ltr">{group.field}</bdi></div>
            <ol>{group.tokens.map((token, i) => <li key={i}>
              <bdi className="token">{token.token}</bdi>
              {group.kind !== 'exact' && <small><bdi dir="ltr">#{token.position}</bdi> · <bdi>{token.original}</bdi></small>}
            </li>)}</ol>
            {!group.tokens.length && <small>{label('discovery.noTokens')}</small>}
          </div>)}
        {result && <p className="footnote">{label('discovery.positionHint')}</p>}
      </section>
      <section className="panel">
        <div className="bar row"><h3>{label('discovery.settings')}</h3>
          {canEdit ? <button className="link" disabled={busy} onClick={() => open()}>{label('discovery.discard')}</button>
            : <small>{label('discovery.previewOnly')}</small>}</div>
        <fieldset className="settings" disabled={!canEdit || busy}>
          {options.map(key => <label key={key} className="switch row">
            {label(key === 'normalizeArabic' ? 'discovery.normalizeArabic' : 'discovery.foldAccents')}
            <input type="checkbox" role="switch" checked={settings[key]}
              onChange={e => { clear(); set({ ...settings, [key]: e.target.checked }); }} />
          </label>)}
          <h4>{label('discovery.protected')}</h4>
          <p>{label('discovery.termHint')}</p>
          <div className="wordLists">{locales.map(lang => <label key={lang}>{label(names[lang])}
            <textarea lang={lang} dir={lang === 'ar' ? 'rtl' : 'ltr'} rows={3} value={words[lang]}
              placeholder={label('discovery.noneProtected')} onChange={e => {
                clear(); change({ ...words, [lang]: e.target.value });
              }} />
          </label>)}</div>
        </fieldset>
        <div className="impact">
          <p>{label(blocked ? 'discovery.rebuild' : revision ? 'discovery.compatible' : 'discovery.rebuildHint')}</p>
          {canEdit && <button className="apply" disabled={busy || !dirty} onClick={save}>{label('discovery.save')}</button>}
          {revision && !submitted && edit && <button className="apply" disabled={busy} onClick={submit}>
            {label('discovery.submitDraft')}</button>}
          {revision && submitted && !ready && (operate ?
            <button className="apply" disabled={busy || !!error} onClick={build}>
              {label(busy ? 'discovery.building' : 'discovery.buildPreview')}{busy && ' · ' + copied}</button>
            : <p>{label('discovery.operatorNeeded')}</p>)}
        </div>
      </section>
    </div>
  </div>;
}
