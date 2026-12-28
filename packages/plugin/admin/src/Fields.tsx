import { useEffect, useRef, useState } from 'react';
import { useFetchClient } from '@strapi/strapi/admin';
import { ArrowDown, ArrowUp, BulletList, Calendar, Eye, EyeStriked } from '@strapi/icons';
import { useSearchParams } from 'react-router-dom';
import type { Field, Path } from '../../server/src/search-core/facets';
import type { Inspection, Sample } from '../../server/src/api/fields';
import type { Editable } from '../../server/src/sync/revisions';
import type { Label } from './Overview';
import { FacetBinding, bind, Presentation } from './FacetBinding';
import { Ornament } from './Playground';

type Language = 'ar' | 'en';
type Props = { label: Label; locale: Language };
type Saved = { id: string; config: Editable; base_epoch: number; parent: string; submitted_at: string | null };
type Problem = 'discovery.fieldFailure' | 'discovery.stale' | 'discovery.invalidFields' | 'discovery.limited';
function problem(error: unknown): Problem {
  const status = (error as { status?: number })?.status;
  return status === 409 ? 'discovery.stale' : status === 400 ? 'discovery.invalidFields'
    : status === 429 ? 'discovery.limited' : 'discovery.fieldFailure';
}

export function Fields({ label, locale }: Props) {
  const { get } = useFetchClient();
  const [params, navigate] = useSearchParams();
  const id = params.get('draft');
  const [loaded, load] = useState<{ info: Inspection; draft?: Saved }>();
  const [failure, fail] = useState<Problem>();
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let ignore = false;
    load(undefined);
    fail(undefined);
    async function open() {
      const { data: info } = await get<Inspection>('/discovery/fields');
      let draft;
      if (id && info.draft) {
        draft = (await get<Saved>('/discovery/revisions?revision=' + encodeURIComponent(id))).data;
        if (draft.base_epoch !== info.draft.epoch || draft.parent !== info.draft.parent ||
          draft.config.schemaVersion !== 2 || draft.config.codec !== info.draft.config.codec ||
          draft.config.mappingHash !== info.draft.config.mappingHash) {
          if (!ignore) fail('discovery.stale');
          return;
        }
      }
      if (!ignore) load({ info, draft });
    }
    void open().catch(error => { if (!ignore) fail(problem(error)); });
    return () => { ignore = true; };
  }, [get, id, attempt]);

  const reload = () => { navigate({ view: 'fields' }); retry(n => n + 1); };
  if (!loaded) return <div className="empty" role={failure ? 'alert' : 'status'}>
    {failure ? <><p>{label(failure)}</p><button className="link" onClick={reload}>{label('discovery.reload')}</button></>
      : label('discovery.fieldWait')}
  </div>;
  return <Editor label={label} locale={locale} {...loaded} reload={reload} />;
}

function Editor({ label, locale, info, draft, reload }: Props & {
  info: Inspection; draft?: Saved; reload: () => void;
}) {
  const { post } = useFetchClient();
  const [fields, setFields] = useState(draft?.config.facets ?? info.facets);
  const [selected, select] = useState(fields.find(f => f.visible)?.key ?? fields[0].key);
  const [language, setLanguage] = useState(locale);
  const [sample, show] = useState<Sample>();
  const [failure, fail] = useState<Problem>();
  const [saved, save] = useState(draft?.id);
  const [submitted, submit] = useState(!!draft?.submitted_at);
  const [busy, wait] = useState(false);
  const [attempt, retry] = useState(0);
  const [paths, setPaths] = useState(info.paths);
  const controls = useRef<HTMLDivElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const [find, setFind] = useState<Record<string, string>>({});
  const pathFor = (f: Field): Path => {
    if (f.kind !== 'term' || !f.binding) return paths.find(path => path.key === f.key)!;
    const { path, target } = f.binding;
    return paths.find(p => p.key === f.key) ?? (info.sources.some(s => s.path === path && s.target === target)
      ? { key: f.key, path } : { key: f.key, path, issue: 'missing', problemPath: path });
  };
  const index = fields.findIndex(f => f.key === selected);
  const field = fields[index];
  const source = pathFor(field);
  const dirty = fields !== info.facets && !saved;
  const blocked = fields.find(f => f.visible && pathFor(f).issue);
  const number = new Intl.NumberFormat(locale);
  const issue = (p: Path) => p.issue && <>{label(`discovery.path.${p.issue}`)} · <bdi dir="ltr">{p.problemPath}</bdi></>;

  function report(error: unknown) {
    const data = (error as { response?: { data?: { error?: { field?: Path } } } }).response?.data?.error;
    if (data?.field) {
      const bad = data.field;
      setPaths(prior => [...prior.filter(p => p.key !== bad.key), bad]);
      select(bad.key);
    } else fail(problem(error));
  }

  useEffect(() => {
    let ignore = false;
    show(undefined);
    fail(undefined);
    if (blocked) return;
    const timer = setTimeout(async () => {
      try {
        const response = await post<Sample>('/discovery/fields/preview', {
          release: info.release, facets: fields, locale: language,
        });
        if (!ignore) show(response.data);
      } catch (error) { if (!ignore) report(error); }
    }, 300);
    return () => { ignore = true; clearTimeout(timer); };
  }, [post, fields, info, language, blocked, attempt]);

  function change(next: Field[]) {
    setFields(next);
    setFind({});
    show(undefined);
    save(undefined);
    submit(false);
  }
  function edit(next: Field) {
    change(fields.map(f => f.key === next.key ? next : f));
  }
  function add() {
    const first = info.sources[0];
    const random = Array.from(crypto.getRandomValues(new Uint32Array(3)), n => n.toString(36)).join('');
    const key = `custom_f${random}` as const;
    const place = first.path === 'originEn';
    const next: Field = {
      kind: 'term', key, en: place ? 'Place' : '', ar: place ? 'المكان' : '',
      visible: true, limit: 20, fallback: 'sibling', control: 'searchable', sort: 'count', binding: bind(first),
    };
    change([...fields, next]);
    select(key);
    requestAnimationFrame(() => controls.current?.querySelector('select')?.focus());
  }
  function remove() {
    const next = fields.filter(f => f !== field);
    change(next);
    select(next[Math.min(index, next.length - 1)].key);
    addButton.current?.focus();
  }
  function move(to: number) {
    const next = fields.slice();
    next.splice(index, 1);
    next.splice(to, 0, field);
    change(next);
  }
  async function persist() {
    if (!info.draft || busy || blocked || !sample) return;
    wait(true);
    fail(undefined);
    try {
      if (saved) {
        await post('/discovery/revisions/submit', { revision: saved });
        submit(true);
      } else {
        const { data } = await post<Saved>('/discovery/revisions', {
          ...info.draft, config: { ...info.draft.config, facets: fields },
        });
        save(data.id);
      }
    } catch (error) { report(error); }
    finally { wait(false); }
  }

  return <section className="editor">
    <div className="hero row">
      <Ornament />
      <div>
        <div className="intro"><h2>{label('discovery.fieldTitle')}</h2>
          <span className="source">{info.draft ? <bdi dir="ltr">{info.release}</bdi> : label('discovery.previewOnly')}</span>
        </div>
        <p>{label(info.draft ? 'discovery.liveHint' : 'discovery.sandbox')}</p>
      </div>
      <div className="intro">
        <button className="reset" disabled={busy || fields === info.facets} onClick={() => {
          if (draft) reload();
          else { change(info.facets); select(info.facets.find(f => f.visible)?.key ?? info.facets[0].key); }
        }}>{label('discovery.discard')}</button>
        {info.draft && <button className="persist" disabled={busy || !sample || !!blocked || submitted || (!dirty && !saved)}
          onClick={persist}>{label(submitted ? 'discovery.submitted' : saved ? 'discovery.submitDraft' : 'discovery.save')}</button>}
      </div>
    </div>
    {saved && <div className="notice" role="status">
      {label(submitted ? 'discovery.submitted' : 'discovery.saved')} · <a href={'?view=fields&draft=' + saved}
        title={label('discovery.openDraft')}><bdi dir="ltr">{saved}</bdi></a>
    </div>}
    {(failure || blocked) && <div role="alert" className="notice warning">
      {blocked ? <>{issue(pathFor(blocked))} · {label('discovery.drift')}</> : failure && label(failure)}
      <button className="link" onClick={() => failure === 'discovery.stale' || blocked ? reload() : retry(n => n + 1)}>
        {label(failure === 'discovery.stale' || blocked ? 'discovery.reload' : 'discovery.retry')}</button>
    </div>}
    <div className="panels">
      <div className="panel sources">
        <div className="bar row"><h3>{label('discovery.sources')}</h3><span className="pill">{number.format(fields.length)}</span></div>
        {info.draft && <button ref={addButton} className="addFacet" onClick={add}
          disabled={busy || !info.sources.length || fields.length >= 19}>
          <span aria-hidden="true">+</span> {label('discovery.addFacet')}</button>}
        {info.draft && !info.sources.length && <p className="unavailableSource">{label('discovery.noSources')}</p>}
        <ol>{fields.map(f => {
          const path = pathFor(f);
          return <li key={f.key}><button className="pick" aria-pressed={f === field} onClick={() => select(f.key)}>
            <span className="tile">{f.kind === 'range' ? <Calendar /> : <BulletList />}</span>
            <span className="caption"><strong><bdi>{f[locale] || label('discovery.untitledFacet')}</bdi></strong>
              <small>{path.issue ? label(`discovery.path.${path.issue}`) : label(`discovery.${f.kind}`)}</small></span>
            <span className="visibility" aria-label={label(f.visible ? 'discovery.visible' : 'discovery.hidden')}>
              {f.visible ? <Eye /> : <EyeStriked />}</span>
          </button></li>;
        })}</ol>
      </div>
      <div className="panel controls" ref={controls}>
        <div className="bar row"><h3>{label('discovery.fieldSettings')}</h3>
          <div className="sort">
            <button disabled={busy || !index} aria-label={label('discovery.up')} title={label('discovery.up')}
              onClick={() => move(index - 1)}><ArrowUp /></button>
            <bdi dir="ltr">{number.format(index + 1)} / {number.format(fields.length)}</bdi>
            <button disabled={busy || index === fields.length - 1} aria-label={label('discovery.down')}
              title={label('discovery.down')} onClick={() => move(index + 1)}><ArrowDown /></button>
          </div>
        </div>
        <fieldset className="settings" disabled={busy}>
          {field.kind === 'term' && field.binding ? <>
            <div className="binding"><div>{label('discovery.sourceCollection')} <bdi dir="ltr">Work</bdi></div></div>
            <FacetBinding sources={info.sources} label={label} binding={field.binding} change={binding => {
              setPaths(prior => prior.filter(p => p.key !== field.key));
              const resetPlace = binding.path !== field.binding?.path && field.binding?.path === 'originEn' &&
                field.en === 'Place' && field.ar === 'المكان';
              edit({ ...field, binding, ...(resetPlace ? { en: '', ar: '' } : {}) });
            }} />
          </> : <div className="binding">
            <div>{label('discovery.sourcePath')} <bdi className="code" dir="ltr">{source.path}</bdi></div>
            <div>{label('discovery.identifier')} <bdi className="code" dir="ltr">{field.key}</bdi></div>
          </div>}
          {source.issue && <div className="warning">{issue(source)}</div>}
          <label className="row switch">{label('discovery.visible')}
            <input type="checkbox" role="switch" disabled={!!source.issue && !field.visible}
              checked={field.visible} onChange={e => edit({ ...field, visible: e.target.checked })} />
          </label>
          <fieldset disabled={!!source.issue} className="inputs">
            <div className="paired">{(['en', 'ar'] as const).map(lang => <label key={lang}>
              {label(lang === 'en' ? 'discovery.labelEn' : 'discovery.labelAr')}
              <input dir={lang === 'ar' ? 'rtl' : 'ltr'} lang={lang} value={field[lang]} maxLength={80}
                onChange={e => edit({ ...field, [lang]: e.target.value })} /></label>)}</div>
            {field.kind === 'term' ? <>
              <Presentation field={field} edit={edit} label={label} />
              <label>{label('discovery.bucketLimit')}
                <input type="number" min="1" max="100" value={field.limit || ''}
                  onChange={e => edit({ ...field, limit: Number(e.target.value) })} /></label>
              <label>{label('discovery.fallback')}
                <select value={field.fallback} onChange={e => edit({ ...field, fallback: e.target.value === 'id' ? 'id' : 'sibling' })}>
                  <option value="sibling">{label('discovery.sibling')}</option>
                  <option value="id">{label('discovery.identifierOnly')}</option>
                </select></label></> : <>
              <div className="years">{(['min', 'max'] as const).map(key => <label key={key}>
                {label(key === 'min' ? 'discovery.minYear' : 'discovery.maxYear')}
                <input type="number" value={field[key] ?? ''} placeholder={label('discovery.optional')}
                  onChange={e => edit({ ...field, [key]: e.target.value ? Number(e.target.value) : null })} />
              </label>)}</div>
              <small>{label('discovery.yearHint')}</small></>}
          </fieldset>
          {field.kind === 'term' && field.binding && <div className="customFoot">
            <small>{label('discovery.identifier')} <bdi dir="ltr">{field.key}</bdi></small>
            <button className="link" onClick={remove}>{label('discovery.removeFacet')}</button>
          </div>}
        </fieldset>
      </div>
      <section className="panel sample" aria-busy={!sample && !failure && !blocked}>
        <div className="bar row"><h3>{label('discovery.draftPreview')}</h3>
          <div className="languages" role="group" aria-label={label('discovery.language')}>
            {(['en','ar'] as const).map(lang => <button key={lang} lang={lang}
              aria-pressed={language === lang} onClick={() => setLanguage(lang)}>
              {lang === 'ar' ? 'العربية' : 'EN'}
            </button>)}
          </div>
        </div>
        <div className="example" dir={language === 'ar' ? 'rtl' : 'ltr'} lang={language}>
          <small role="status">{sample ? <>{number.format(sample.total)} {label('discovery.works')}</>
            : !failure && !blocked && label('discovery.fieldWait')}</small>
          {!sample?.groups.length && sample && <p>{label('discovery.noFilters')}</p>}
          {sample?.groups.map(group => {
            const current = fields.find(f => f.key === group.key)!;
            const query = find[current.key]?.trim().toLocaleLowerCase(language);
            const choices = group.options?.filter(b => !query || b.label.toLocaleLowerCase(language).includes(query));
            return <div className="exampleGroup" key={group.key}>
              <strong>{current[language]}</strong>
              {current.kind === 'term' && current.control === 'searchable' &&
                <input className="findValue" type="search" placeholder={label('discovery.findValue')}
                  aria-label={label('discovery.findValue') + ' ' + current[language]} value={find[current.key] ?? ''}
                  onChange={e => setFind({ ...find, [current.key]: e.target.value })} />}
              {choices ? <div className="choices">
                {!choices.length && <small>{label('discovery.none')}</small>}
                {choices.map(b => <div key={b.id}>
                  <bdi>{b.label}</bdi><small>{number.format(b.count)}</small></div>)}
              </div> : <div className="extent">
                <bdi dir="ltr">{current.kind === 'range' && (current.min ?? group.from ?? '—')}</bdi>
                <bdi dir="ltr">{current.kind === 'range' && (current.max ?? group.to ?? '—')}</bdi>
              </div>}
            </div>;
          })}
        </div>
      </section>
    </div>
  </section>;
}
