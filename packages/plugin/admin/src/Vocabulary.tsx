import { useEffect, useState } from 'react';
import { RuleHelp, ruleTypes } from './VocabularyHelp';
import { AuthorityPicker } from './AuthorityPicker';
import { useFetchClient } from '@strapi/strapi/admin';
import { useSearchParams } from 'react-router-dom';
import { Plus } from '@strapi/icons';
import type { TermInfo } from '../../server/src/api/vocabulary';
import type { Addition, Rule } from '../../server/src/search-core/vocabulary';
import type { Label } from './Overview';
import { useUnsavedChanges } from './useUnsavedChanges';
import { Ornament } from './Playground';
import { DraftNotice, ReleaseBadge } from './Drafts';
import { TermGroups, type Published } from './TermGroups';
import { VocabularyImport } from './VocabularyImport';

type Props = { label: Label; locale: 'ar' | 'en' };
type Problem = Parameters<Label>[0];
const endpoint = '/discovery/vocabulary';
const authorityScopes = ['institution', 'theme', 'gallery', 'edition', 'material', 'workType'] as const;
const authority = (type: Rule['type']) => type === 'alias' || type === 'historical';
function problem(error: unknown): Problem {
  const e = error as { status?: number; response?: { data?: { error?: { code?: string } } } };
  const code = e.response?.data?.error?.code;
  switch (code) {
    case 'vocabulary_cycle': return 'discovery.cycle';
    case 'vocabulary_duplicate': return 'discovery.duplicate';
    case 'vocabulary_scope': return 'discovery.badScope';
    case 'vocabulary_authority': return 'discovery.authorityProblem';
    case 'vocabulary_language': return 'discovery.badLanguage';
  }
  return e.status === 400 ? 'discovery.invalidRule' : e.status === 409 ? 'discovery.termsChanged'
    : e.status === 429 ? 'discovery.limited' : 'discovery.termsError';
}

export function Vocabulary(props: Props) {
  const [params, navigate] = useSearchParams();
  const id = params.get('draft');
  const { get } = useFetchClient();
  const [info, load] = useState<TermInfo>();
  const [error, fail] = useState<Problem>();
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let ignore = false;
    load(undefined);
    fail(undefined);
    void get<TermInfo>(endpoint + (id ? '?revision=' + encodeURIComponent(id) : ''))
      .then(({ data }) => { if (!ignore) load(data); })
      .catch(error => { if (!ignore) fail(problem(error)); });
    return () => { ignore = true; };
  }, [get, id, attempt]);
  function open(draft?: string) {
    navigate({ view: 'vocabulary', ...(draft && { draft }) });
    retry(n => n + 1);
  }
  if (!info || (info.revision ?? null) !== id) return <div className="empty" role={error ? 'alert' : 'status'}>
    {error ? <><p>{props.label(error)}</p><button className="link" onClick={() => open()}>
      {props.label('discovery.reload')}</button></> : props.label('discovery.fieldWait')}
  </div>;
  return <Editor {...props} info={info} open={open} />;
}

function Editor({ info, label, locale, open }: Props & { info: TermInfo; open: (draft?: string) => void }) {
  const { post } = useFetchClient();
  const { revision, submitted, parent, epoch, release, vocabulary } = info;
  const [initialRules] = useState<Rule[]>(() => vocabulary.rules.map(rule => {
    const { id, from, to, type, scope, language, direction, weight, note, approved } = rule;
    return { id, from, to, type, scope, language, direction, weight, note, approved };
  }));
  const [rules, setRules] = useState(initialRules);
  const [selected, select] = useState(0);
  const [source, setSource] = useState<Published>();
  const dirty = !!source || JSON.stringify(rules) !== JSON.stringify(initialRules);
  const { warning, proceed, requestDiscard } = useUnsavedChanges(dirty, label, locale);
  const [query, type] = useState('');
  const [example, show] = useState<{ query: string; additions: Addition[] }>();
  const [error, fail] = useState<Problem>();
  const [busy, wait] = useState(false);
  const rule = rules[selected];
  const proposal = { rules, revision, importDigest: source?.digest };
  const pending = revision && !dirty;
  const canSave = dirty && !busy;
  const number = new Intl.NumberFormat(locale);
  const clear = () => { fail(undefined); show(undefined); };
  function change(next: Rule[]) {
    clear();
    setRules(next);
  }
  function add() {
    select(rules.length);
    change([...rules, {
      id: crypto.randomUUID(), from: '', to: '', type: 'equivalent', language: locale,
      direction: 'forward', scope: 'title', weight: 0.6, note: '', approved: false,
    }]);
  }
  async function run(action: () => Promise<void>) {
    if (busy) return;
    wait(true);
    clear();
    try { await action(); }
    catch (error) { fail(problem(error)); }
    finally { wait(false); }
  }
  const saveDraft = () => run(async () => {
    const { data } = await post<{ revision: string }>(endpoint + '/drafts', { ...proposal, parent, epoch });
    proceed(() => open(data.revision));
  });
  const submitDraft = () => run(async () => {
    await post('/discovery/revisions/submit', { revision });
    open(revision);
  });
  const preview = () => run(async () => {
    const { data } = await post<NonNullable<typeof example>>(endpoint + '/preview', { ...proposal, release, query });
    show(data);
  });
  function loadGroups(data: Published) {
    clear();
    setSource(data);
  }

  return <div className="editor vocabulary" aria-busy={busy}>
    {warning}
    <div className="hero row"><Ornament />
      <div>
        <div className="intro"><h2>{label('discovery.vocabulary')}</h2>
          <ReleaseBadge label={label} release={parent ? release : undefined} draft={dirty || !!revision} />
        </div>
        <p>{label(parent ? 'discovery.ruleHint' : 'discovery.ruleSandbox')}</p>
      </div>
      <div className="intro">
        <button className="reset" disabled={busy} onClick={() => requestDiscard(() => open())}>
          {label(revision ? 'discovery.activeSettings' : 'discovery.discard')}</button>
        {parent && <button className="persist" disabled={pending ? busy || submitted : !canSave}
          onClick={pending ? submitDraft : saveDraft}>
          {label(pending ? submitted ? 'discovery.submitted' : 'discovery.submitDraft' : 'discovery.save')}</button>}
      </div>
    </div>
    {pending && revision && <DraftNotice label={label} view="vocabulary" id={revision} submitted={submitted} />}
    {error && <div className="notice warning" role="alert">{label(error)}</div>}
    {info.canImport || vocabulary.groups.length || info.activeGroups?.length
      ? <TermGroups label={label} locale={locale} info={info} loaded={source} onLoad={loadGroups} busy={busy} />
      : <p className="notice">{label('discovery.noSource')}</p>}
    {info.canCreateGroups && <VocabularyImport label={label} locale={locale} />}
    <div className="panels">
      <section className="panel sources">
        <div className="bar row">
          <div className="intro"><h3>{label('discovery.rules')}</h3>
            <RuleHelp label={label} locale={locale} canCreateGroups={info.canCreateGroups} /></div>
          <button className="link intro" disabled={busy || rules.length >= 200} onClick={add}>
            <Plus />{label('discovery.addRule')}</button></div>
        {rules.length ? <ol>{rules.map((item, i) => <li key={item.id}>
          <button className="pick" aria-pressed={selected === i} onClick={() => select(i)}>
            <span className="tile">{number.format(i + 1)}</span>
            <span className="caption"><strong><bdi>{item.from || label('discovery.newRule')}</bdi></strong>
              <small>{label(`discovery.${item.type}`)} · {label(item.approved ? 'discovery.approved' : 'discovery.inactive')}</small>
            </span></button>
        </li>)}</ol> : <p className="example">{label('discovery.noRules')}</p>}
      </section>
      <section className="panel">
        <div className="bar row"><h3>{label('discovery.ruleSettings')}</h3>
          {rule && <button className="link remove" disabled={busy} onClick={() => {
            change(rules.filter(r => r !== rule)); select(Math.max(0, selected - 1));
          }}>{label('discovery.removeRule')}</button>}</div>
        {rule ? <RuleForm key={rule.id} label={label} rule={rule} busy={busy} locale={locale} release={release}
          recheck={error === 'discovery.authorityProblem'}
          update={value => change(rules.map(r => r === rule ? { ...r, approved: false, ...value } : r))} />
          : <div className="example"><p>{label('discovery.startRule')}</p>
            <button disabled={busy} className="apply" onClick={add}>{label('discovery.addRule')}</button></div>}
        {parent && (rule || dirty) && <div className="ruleSave">
          <button type="button" className="apply" disabled={!canSave} onClick={saveDraft}
            aria-describedby="discovery-rule-save-hint">{label('discovery.save')}</button>
          <small id="discovery-rule-save-hint">
            {label(pending ? submitted ? 'discovery.submitted' : 'discovery.saved' : 'discovery.ruleSaveHint')}
          </small>
        </div>}
      </section>
      <section className="panel sample">
        <div className="bar row"><h3>{label('discovery.expansion')}</h3></div>
        <div className="example">
          <form className="inputs" onSubmit={e => { e.preventDefault(); void preview(); }}>
            <label>{label('discovery.testQuery')}<input dir="auto" maxLength={256} value={query} disabled={busy}
              onChange={e => { clear(); type(e.target.value); }} /></label>
            <button className="apply" disabled={busy || !query.trim()}>{label('discovery.previewRules')}</button>
          </form>
          <div aria-live="polite">
            {example && <>
              <div className="exampleGroup"><small>{label('discovery.exact')}</small>
                <strong><bdi>{example.query}</bdi></strong></div>
              <div className="exampleGroup row"><strong>{label('discovery.additions')}</strong>
                <span className="pill"><bdi dir="ltr">{number.format(example.additions.length)} / {number.format(8)}</bdi></span></div>
              {example.additions.map((a, i) => <div className="addition" key={i}>
                <div className="row"><bdi dir={(a.type === 'alias' || a.type === 'historical') ? 'ltr' : 'auto'}>{a.to}</bdi>
                  <bdi className="code" dir="ltr">×{a.weight}</bdi></div>
                <small>{label(`discovery.${a.type}`)} · {label(`discovery.scope.${a.scope}`)}</small>
              </div>)}
            </>}
          </div>
          <p className="explain">{label('discovery.oneHop')}</p>
          {rules.some(item => authority(item.type)) && <p className="explain">{label('discovery.authorityPreview')}</p>}
        </div>
      </section>
    </div>
  </div>;
}

function RuleForm({ rule, label, busy, update, locale, release, recheck }: Props & {
  rule: Rule; busy: boolean; update: (value: Partial<Rule>) => void; release: string; recheck: boolean;
}) {
  const [verified, verify] = useState<string>();
  const isId = authority(rule.type);
  const scopes = isId ? authorityScopes : rule.type === 'related'
    ? ['title', 'description'] as const : ['work', 'title', 'description'] as const;
  const needsNote = rule.type === 'historical' || rule.type === 'related';
  return <fieldset className="inputs settings" disabled={busy}>
    <div className="pair">
      <label>{label('discovery.relationship')}<select value={rule.type} name="relationship" onChange={e => {
        const type = e.target.value as Rule['type'];
        update({ type, direction: 'forward', scope: authority(type) ? isId ? rule.scope : 'institution' : 'title',
          to: authority(type) === isId ? rule.to : '', approved: false });
      }}>{ruleTypes.map(t =>
        <option key={t} value={t}>{label(`discovery.${t}`)}</option>)}</select></label>
      <label>{label('discovery.sourceLanguage')}<select name="language" value={rule.language}
        onChange={e => update({ language: e.target.value as Rule['language'] })}>
        <option value="ar">{label('discovery.arabic')}</option>
        <option value="en">{label('discovery.english')}</option>
        <option value="mixed">{label('discovery.mixed')}</option>
      </select></label>
    </div>
    <label>{label('discovery.fromTerm')}<input name="from" dir="auto" maxLength={160} value={rule.from}
      onChange={e => update({ from: e.target.value })} /></label>
    {!isId && <label>{label('discovery.toTerm')}
      <input name="to" dir="auto" maxLength={160} value={rule.to}
        onChange={e => update({ to: e.target.value })} /></label>}
    <div className="pair">
      <label>{label('discovery.scope')}<select name="scope" value={rule.scope}
        onChange={e => update({ scope: e.target.value as Rule['scope'], ...(isId && { to: '' }) })}>
        {scopes.map(s => <option value={s} key={s}>{label(`discovery.scope.${s}`)}</option>)}</select></label>
      <label>{label('discovery.weight')}<input type="number" min="0.01" max="1" step="0.01" dir="ltr"
        value={rule.weight || ''} onChange={e => update({ weight: Number(e.target.value) })} /></label>
    </div>
    {isId && <AuthorityPicker key={rule.scope} rule={rule} release={release} locale={locale} recheck={recheck}
      label={label} verify={verify} update={to => update({ to })} />}
    <label>{label('discovery.direction')}<select value={rule.direction} name="direction" disabled={rule.type !== 'equivalent'}
      onChange={e => update({ direction: e.target.value as Rule['direction'] })}>
      <option value="forward">{label('discovery.forward')}</option>
      <option value="both">{label('discovery.both')}</option>
    </select></label>
    <label>{label(needsNote ? 'discovery.noteRequired' : 'discovery.ruleNote')}
      <input name="note" dir="auto" value={rule.note} maxLength={512} onChange={e => update({ note: e.target.value })} /></label>
    <label className="switch row">{label('discovery.approve')}
      <input type="checkbox" role="switch" checked={rule.approved} disabled={isId && !rule.approved && verified !== rule.to}
        onChange={e => update({ approved: e.target.checked })} />
    </label>
  </fieldset>;
}
