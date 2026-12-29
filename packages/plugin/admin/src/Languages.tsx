import { useEffect, useState } from 'react';
import { ExternalLink, Search } from '@strapi/icons';
import { useSearchParams } from 'react-router-dom';
import { useFetchClient } from '@strapi/strapi/admin';
import type { Analysis, LanguageInfo } from '../../server/src/api/languages';
import type { Label } from './Overview';
import { useUnsavedChanges } from './useUnsavedChanges';
import { Ornament } from './Playground';
import { DraftNotice } from './Drafts';
import { TokenHelp } from './TokenHelp';

type Language = 'ar' | 'en';
type Props = { label: Label; locale: Language; edit: boolean; operate: boolean };
const samples = { ar: 'أَوْقَــاف الكتب على علي ١٢٣', en: 'Books Musée Qurʾān مُصْحَف' };
const names = { ar: 'discovery.arabic', en: 'discovery.english' } as const;
const locales = ['ar', 'en'] as const;
const split = (text: string) => text.split('\n').map(s => s.trim()).filter(Boolean);
type Problem = 'discovery.analysisFailed' | 'discovery.stale' | 'discovery.limited' | 'discovery.invalidWords';
function problem(error: unknown): Problem {
  const status = (error as { status?: number })?.status;
  return status === 409 ? 'discovery.stale' : status === 400 ? 'discovery.invalidWords'
    : status === 429 ? 'discovery.limited' : 'discovery.analysisFailed';
}

type Settings = LanguageInfo['analysis'];
function Filters({ label, language, settings, update }: {
  label: Label; language: Language; settings: Settings; update: (value: Settings) => void;
}) {
  const prefix = language === 'ar' ? 'arabic' : 'english';
  const { en } = settings;
  const filters = settings[language];
  const rows = [
    ['decimalDigit', 'decimal_digit', 'decimal-digit'],
    ['normalizeArabic', 'arabic_normalization', 'normalization'],
    ['normalizeEnglish', 'english_normalization', 'lowercase'],
    ['foldAccents', 'asciifolding', 'asciifolding'],
    ['stop', prefix + '_stop', 'stop'],
    ['keywords', prefix + '_keywords', 'keyword-marker'],
    ['stemmer', prefix + '_stemmer', 'stemmer'],
  ] as const;
  function toggle(key: keyof Settings['en'], checked: boolean) {
    if (key === 'normalizeEnglish') {
      update({ ...settings, en: { ...en, normalizeEnglish: checked, foldAccents: checked } });
    } else if (key === 'foldAccents') {
      update({ ...settings, en: { ...en, foldAccents: checked } });
    } else {
      update({ ...settings, [language]: { ...filters, [key]: checked } });
    }
  }
  return <>
    {rows.map(([key, code, path]) => {
      const englishOnly = key === 'normalizeEnglish' || key === 'foldAccents';
      if (englishOnly && language !== 'en') return null;
      const checked = englishOnly ? en[key] : filters[key];
      const id = 'discovery-' + code;
      return <div className="switch" key={code}>
        <div>
          <label id={id + '-label'} htmlFor={id}>{label(language === 'en' && key === 'normalizeArabic'
            ? 'discovery.filter.mixedArabic' : `discovery.filter.${key}`)}</label>
          <a href={`https://docs.opensearch.org/latest/analyzers/token-filters/${path}/`}
            target="_blank" rel="noopener noreferrer" title={label('discovery.filterDocs')}>
            <bdi id={id + '-code'} dir="ltr" className="code">{code}</bdi><ExternalLink aria-hidden />
          </a>
          {key === 'normalizeEnglish' && <p id={id + '-hint'}>{label('discovery.englishHint')}</p>}
        </div>
        <input type="checkbox" role="switch" id={id} checked={checked}
          aria-labelledby={id + '-label ' + id + '-code'}
          aria-describedby={key === 'normalizeEnglish' ? id + '-hint' : undefined}
          disabled={key === 'foldAccents' && !en.normalizeEnglish}
          onChange={event => toggle(key, event.target.checked)} />
      </div>;
    })}
  </>;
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

function Inspector({ info, open, label, locale, edit, operate, language, select, text, type }: Props & {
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
  const { warning, proceed, requestDiscard } = useUnsavedChanges(dirty, label, locale);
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
    proceed(() => open(data.revision));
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
    {warning}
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
      {error !== 'discovery.invalidWords' && <button className="link" onClick={() => requestDiscard(() => open(error === 'discovery.stale'
        ? undefined : revision))}>{label('discovery.reload')}</button>}</div>}
    {revision && <DraftNotice label={label} view="languages" id={revision} submitted={submitted}
      needsBuild={!ready} back={() => open()} />}
    <div className="analysisLayout">
      <div className="analysisExamples">
        <section className="panel" aria-live="polite">
          <div className="bar row">
            <div className="intro"><h3>{label('discovery.engineTokens')}</h3>
              <TokenHelp label={label} locale={locale} /></div>
            <span className="pill">{label(names[language])}</span></div>
          {!result ? <div className="empty"><p>{label(dirty ? 'discovery.unsavedFilters' : !ready ? 'discovery.needsBuild' : busy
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
        <fieldset className="panel termProtection" disabled={!canEdit || busy} aria-labelledby="protected-title">
          <h3 id="protected-title">{label('discovery.protected')}</h3>
          <p>{label('discovery.termHint')}</p>
          <div className="wordLists">{locales.map(lang => <label key={lang}>{label(names[lang])}
            {(!settings[lang].keywords || !settings[lang].stemmer) && <small> · {label('discovery.protectionOff')}</small>}
            <textarea lang={lang} dir={lang === 'ar' ? 'rtl' : 'ltr'} rows={3} value={words[lang]}
              placeholder={label('discovery.noneProtected')} onChange={e => {
                clear(); change({ ...words, [lang]: e.target.value });
              }} />
          </label>)}</div>
        </fieldset>
      </div>
      <section className="panel">
        <div className="bar row"><h3 id="filters-title">{label(language === 'ar'
          ? 'discovery.arabicFilters' : 'discovery.englishFilters')}</h3>
          {canEdit ? <button className="link" disabled={busy} onClick={() => requestDiscard(() => open())}>{label('discovery.discard')}</button>
            : <small>{label('discovery.previewOnly')}</small>}</div>
        <fieldset className="settings" disabled={!canEdit || busy} aria-labelledby="filters-title">
          <Filters label={label} language={language} settings={settings} update={value => { clear(); set(value); }} />
        </fieldset>
        <div className="impact">
          <p>{label(!ready ? 'discovery.rebuild' : revision ? 'discovery.compatible' : 'discovery.rebuildHint')}</p>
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
