import { useEffect, useRef, useState } from 'react';
import { useFetchClient } from '@strapi/strapi/admin';
import { Search } from '@strapi/icons';
import type { Preview } from '../../server/src/api/contract';
import type { Label } from './Overview';

type Field = keyof Preview['facets'];
type Language = 'en' | 'ar';
type Profile = Preview['profiles'][number];
type Draft = Partial<Record<Field, string[]>> & { profile: Profile; query: string; from: string; to: string; language: Language };
const blank = (language: Language): Draft => ({ language, profile: 'lexical', query: '', from: '', to: '' });

// Ticking the same boxes in a different order does not change the search.
function hasChanges(draft: Draft, active: Draft) {
  const keys = Object.keys({ ...draft, ...active }) as (keyof Draft)[];
  return keys.some(key => {
    const current = draft[key];
    const applied = active[key];
    if (typeof current === 'string' || typeof applied === 'string') return current !== applied;
    return (current?.length ?? 0) !== (applied?.length ?? 0) || current?.some(id => !applied?.includes(id));
  });
}

type Bucket = NonNullable<Preview['facets'][Field]>[number];
function filterChoices(buckets: Bucket[], picked: string[], language: Language) {
  // Only the latest response can supply a name. Missing IDs remain removable.
  const choices = [...buckets, ...picked.filter(id => !buckets.some(b => b.id === id))
    .map(id => ({ id, label: id, locale: language, count: 0 }))];
  // Compare visible names after translation fallback and before "Find a value".
  const name = (b: Bucket) => b.label.normalize().trim().replace(/\s+/gu, ' ');
  const frequencies = new Map<string, number>();
  for (const choice of choices) {
    const key = name(choice);
    frequencies.set(key, (frequencies.get(key) ?? 0) + 1);
  }
  return choices.map(b => ({ ...b, qualify: b.label !== b.id && (frequencies.get(name(b)) ?? 0) > 1 }));
}

const normalize = (text: string) => text.normalize('NFKD').toLowerCase()
  .replace(/[\p{M}ـ’'ʾʼ]/gu, '').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
  .replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 1632));

// Only render text nodes. Keep original spelling, punctuation and diacritics.
function highlight(text: string, query: string) {
  const words = /([\p{L}\p{M}\p{N}’']+)/gu;
  const terms = new Set(query.match(words)?.map(normalize));
  return text.split(words).map((part, i) => i % 2 && terms.has(normalize(part))
    ? <mark key={i}>{part}</mark> : part);
}

export function Ornament() {
  return <svg className="ornament" aria-hidden="true" width="100%" height="100%">
    <defs>
      <pattern id="discovery-weave" width="96" height="96" patternUnits="userSpaceOnUse">
        <g fill="none" stroke="currentColor" strokeWidth="1.1">
          <path d="M0 0h28l20 20L68 0h28v28L76 48l20 20v28H68L48 76 28 96H0V68l20-20L0 28Z" />
          <path d="M0 48 48 0l48 48-48 48Z M14 14h68v68H14Z" />
          <path d="M48 20 56 29 68 28 67 40 76 48 67 56 68 68 56 67 48 76 40 67 28 68 29 56 20 48 29 40 28 28 40 29Z" />
          <circle cx="48" cy="48" r="4"/>
        </g>
      </pattern>
    </defs>
    <rect width="100%" height="100%" fill="url(#discovery-weave)" />
  </svg>;
}

type Problem = 'invalid' | 'invalidSelection' | 'missing' | 'changed' | 'limited' | 'searchUnavailable';
function failure(err: unknown): Problem {
  const failure = err as { status?: number; response?: { data?: { error?: { code?: string } } } };
  if (failure?.response?.data?.error?.code === 'missing_index') return 'missing';
  if (failure?.status === 400) return 'invalidSelection';
  if (failure?.status === 409) return 'changed';
  if (failure?.status === 429) return 'limited';
  return 'searchUnavailable';
}

export function Playground({ label, locale }: { label: Label; locale: Language }) {
  const { post } = useFetchClient();
  const [draft, setDraft] = useState(blank(locale));
  const [profiles, setProfiles] = useState<Profile[]>(['lexical']);
  const [active, setActive] = useState(draft);
  const [data, setData] = useState<Preview>();
  const [find, setFind] = useState<Partial<Record<Field, string>>>({});
  const [problem, setProblem] = useState<Problem>();
  const [loading, setLoading] = useState(true);
  const request = useRef(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const number = new Intl.NumberFormat(locale);
  const meta = data?.meta;
  const pending = !!data && !loading && hasChanges(draft, active);

  function update(values: Draft) {
    setDraft(values);
    if (problem === 'invalid') setProblem(undefined);
  }

  async function run(values: Draft, page = 1, focus = false, snapshot?: string) {
    const id = ++request.current;
    const { profile, query, language, from, to, ...selection } = values;
    const year = from || to ? [Number(from), Number(to)] : undefined;
    if (year && (!from || !to || year[0] > year[1] || year.some(y => !Number.isInteger(y) || Math.abs(y) > 2147483647))) {
      setProblem('invalid');
      setLoading(false);
      return;
    }
    const filters = Object.fromEntries(Object.entries(selection).filter(([, values]) => values?.length));
    setLoading(true);
    setProblem(undefined);
    try {
      const response = await post<Preview>('/discovery/preview', {
        query, profile, locale: language, filters: { ...filters, year }, page, pageSize: 10, snapshot,
      });
      if (request.current !== id) return;
      setData(response.data);
      setFind({});
      setProfiles(response.data.profiles);
      setActive(values);
    } catch (error) {
      if (request.current !== id) return;
      setData(undefined);
      setProblem(failure(error));
    } finally {
      if (request.current === id) {
        setLoading(false);
        if (focus) requestAnimationFrame(() => heading.current?.focus());
      }
    }
  }

  useEffect(() => {
    const initial = blank(locale);
    update(initial);
    void run(initial);
    return () => { request.current++; };
  }, [locale]);

  function submit(values: Draft) {
    update(values);
    void run(values);
  }

  return <>
    <section className="hero">
      <Ornament />
      <div className="intro">
        <h2>{label('discovery.play')}</h2>
        {meta && <span className="source" data-indicator={meta.source === 'snapshot' ? 'warning' : 'active'}>
          {label(meta.source === 'snapshot' ? 'discovery.snapshot' : 'discovery.live')}
        </span>}
      </div>
      <form className="search" role="search" onSubmit={event => { event.preventDefault(); void run(draft); }}>
        <Search aria-hidden="true" />
        <input type="search" dir="auto" maxLength={256} placeholder={label('discovery.hint')}
          aria-label={label('discovery.hint')} value={draft.query}
          onChange={e => update({ ...draft, query: e.target.value })} />
        {profiles.length > 1 && <select className="profileSelect" aria-label={label('discovery.rankingMode')}
          value={draft.profile} onChange={e => update({ ...draft, profile: e.target.value as Profile })}>
          {profiles.map(mode => <option key={mode} value={mode}>{label(`discovery.${mode}`)}</option>)}
        </select>}
        <button type="submit">{label('discovery.submit')}</button>
      </form>
      {meta?.source === 'snapshot' && <p>{label('discovery.note')}</p>}
    </section>
    <div className="layout">
      <form className="filters" onSubmit={e => { e.preventDefault(); void run(draft); }}>
        <div className="row">
          <h3>{label('discovery.filters')}</h3>
          <button type="button" className="link" onClick={() => submit({ ...blank(draft.language), query: draft.query, profile: draft.profile })}>
            {label('discovery.clear')}
          </button>
        </div>
        {(data?.layout ?? [
          { key: 'institutionIds' as const }, { key: 'themeIds' as const }, { key: 'year' as const },
        ]).map(field => {
          const title = 'kind' in field ? field[locale] : label(('discovery.' + field.key) as Parameters<Label>[0]);
          if (field.key === 'year') return <fieldset key={field.key}>
            <legend>{title}</legend>
            <div className="years">
              {(['from', 'to'] as const).map(end => {
                const caption = label(end === 'from' ? 'discovery.from' : 'discovery.to');
                const value = 'kind' in field ? (end === 'from' ? field.min : field.max) : null;
                return <input key={end} type="number" aria-label={caption} placeholder={value?.toString() ?? caption}
                  min={'kind' in field ? field.min ?? undefined : undefined}
                  max={'kind' in field ? field.max ?? undefined : undefined} value={draft[end]}
                  onChange={e => update({ ...draft, [end]: e.target.value })} />;
              })}
            </div>
          </fieldset>;
          const key = field.key;
          const picked = draft[key] ?? [];
          const query = find[key]?.trim().toLocaleLowerCase(locale);
          const choices = filterChoices(data?.facets[key] ?? [], picked, draft.language);
          const shown = choices.filter(b => !query || b.label.toLocaleLowerCase(locale).includes(query)
            || (b.qualify && b.id.toLocaleLowerCase(locale).includes(query)));
          return <fieldset key={key}>
            <legend>{title}</legend>
            {'control' in field && field.control === 'searchable' &&
              <input className="findValue" type="search" placeholder={label('discovery.findValue')}
                aria-label={label('discovery.findValue') + ' ' + title} value={find[key] ?? ''}
                onChange={e => setFind({ ...find, [key]: e.target.value })} />}
            <div className="options">
              {!shown.length && <small>{label('discovery.none')}</small>}
              {shown.map(bucket => {
                const selected = picked.includes(bucket.id);
                return <label key={bucket.id}>
                  <input type="checkbox" checked={selected} disabled={!selected && picked.length >= 20}
                    onChange={() => update({ ...draft, [key]: selected ? picked.filter(k => k !== bucket.id)
                      : [...picked, bucket.id] })} />
                  <span>
                    {bucket.label === bucket.id ? <bdi dir="ltr">{bucket.id}</bdi>
                      : <bdi lang={bucket.locale}>{bucket.label}</bdi>}
                    {bucket.qualify && <bdi className="filterId" dir="ltr">{bucket.id}</bdi>}
                  </span>
                  <small>{number.format(bucket.count)}</small>
                </label>;
              })}
            </div>
          </fieldset>;
        })}
        <button type="submit" className="apply">{label('discovery.apply')}</button>
      </form>
      <section className="matches" aria-busy={loading}>
        <div className="toolbar row">
          <h3 tabIndex={-1} ref={heading} aria-live="polite">
            {loading ? label('discovery.loading') : label('discovery.results')}
            {meta && !loading && <> <span>{number.format(meta.total)}</span>
              <small>{number.format(meta.elapsedMs)} {label('discovery.milliseconds')}</small></>}
          </h3>
          <div className="languages" role="group" aria-label={label('discovery.language')}>
            {(['en','ar'] as const).map(lang => <button key={lang} type="button" lang={lang}
              disabled={!data || pending || loading} aria-pressed={draft.language === lang}
              onClick={() => submit({ ...draft, language: lang })}>
              {lang === 'en' ? 'English' : 'العربية'}
            </button>)}
          </div>
        </div>
        <div className={pending ? 'pendingSearch row' : undefined}>
          <div role="status">{pending && label('discovery.pendingSearch')}</div>
          {pending && <button type="button" className="link" onClick={() => {
            update(active);
            setFind({});
            heading.current?.focus();
          }}>{label('discovery.discardChanges')}</button>}
        </div>
        {problem && <div role="alert" className="empty">
          <p>{label(('discovery.' + problem) as Parameters<Label>[0])}</p>
          {problem === 'invalidSelection'
            ? <button className="link" onClick={() => submit(blank(draft.language))}>{label('discovery.reset')}</button>
            : problem !== 'invalid' && <button className="link" onClick={() => void run(draft)}>{label('discovery.retry')}</button>}
        </div>}
        {data && !problem && !loading && <>
          {data.meta.scope === 'candidates' && <div className="candidateScope" role="status">
            <strong>{label(`discovery.${data.meta.effectiveMode}`)}</strong>
            <span>{label('discovery.windowCounts')} <bdi>{number.format(data.meta.candidateLimit)}</bdi>
              {' '}{label('discovery.perBranch')}</span>
            {data.meta.exhausted && <span>{label('discovery.windowEnd')}</span>}
          </div>}
          {data.meta.scope === 'all' && data.meta.warning && <div className="candidateScope fallback" role="status">
            {label('discovery.keywordFallback')}
          </div>}
          {!data.items.length && <div className="empty"><h3>{label('discovery.noHits')}</h3>
            <p>{label('discovery.try')}</p>
            <button className="link" onClick={() => submit(blank(draft.language))}>{label('discovery.reset')}</button>
          </div>}
          <ol className="list">
            {data.items.map((item, i) => {
              const title = <bdi lang={item.locale}>{highlight(item.title, active.query)}</bdi>;
              return <li key={item.documentId}>
                <span className="rank">{number.format((data.meta.page - 1) * data.meta.pageSize + i + 1)}</span>
                <div className="record">
                  <div className="details">
                    <bdi className="code" dir="ltr">{highlight(item.identifier, active.query)}</bdi>
                    <span lang={item.locale}>{item.locale === 'ar' ? 'العربية' : 'English'}</span>
                    {item.year && <bdi dir="ltr">{item.year.join('–')}</bdi>}
                  </div>
                  <h4>{item.canOpen ? <a title={label('discovery.open')}
                    href={'/admin/content-manager/collection-types/api::work.work/' + item.documentId}>
                    {title} <span aria-hidden="true">{locale === 'ar' ? '↖' : '↗'}</span>
                  </a> : title}</h4>
                  {item.snippet && <p dir="auto" lang={item.locale}>{highlight(item.snippet, active.query)}</p>}
                </div>
                {item.score != null && <div className="score">
                  <small>{label('discovery.score')}</small><bdi dir="ltr">{item.score.toFixed(data.meta.effectiveMode === 'hybrid' ? 6 : 2)}</bdi>
                </div>}
              </li>;
            })}
          </ol>
          {(data.meta.hasMore || data.meta.page > 1) && <div className="pager row">
            <button disabled={pending || data.meta.page === 1} onClick={() => void run(active, data.meta.page - 1, true, data.meta.snapshot)}>
              {label('discovery.previous')}</button>
            <span>{label('discovery.page')} {number.format(data.meta.page)}</span>
            <button disabled={pending || !data.meta.hasMore} onClick={() => void run(active, data.meta.page + 1, true, data.meta.snapshot)}>
              {label('discovery.next')}</button>
          </div>}
        </>}
      </section>
    </div>
  </>;
}
