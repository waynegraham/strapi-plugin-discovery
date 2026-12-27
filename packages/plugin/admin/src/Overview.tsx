import { useCallback, useEffect, useState } from 'react';
import { Main, Button } from '@strapi/design-system';
import { ArrowClockwise, Book, Globe, Graph, Search, SlidersHorizontal } from '@strapi/icons';
import { useFetchClient, useRBAC } from '@strapi/strapi/admin';
import { useSearchParams } from 'react-router-dom';
import { Fields } from './Fields';
import { Languages } from './Languages';
import { Vocabulary } from './Vocabulary';
import { Profiles } from './Profiles';
import { Health } from './Health';
import { Lab } from './Lab';
import { useIntl } from 'react-intl';
import en from './translations/en.json';
import { Playground } from './Playground';
import { Screen } from './styles';

type Status = 'connected' | 'unavailable' | 'unconfigured' | 'checking' | 'error';
export type Label = (key: keyof typeof en) => string;

export default function Overview() {
  const { locale, formatMessage } = useIntl();
  const label: Label = key => formatMessage({ id: key, defaultMessage: en[key] });
  const { get } = useFetchClient();
  const { allowedActions } = useRBAC([{ action: 'plugin::discovery.edit', subject: null },
    { action: 'plugin::discovery.judge', subject: null },
    { action: 'plugin::discovery.operate', subject: null }]);
  const [params, navigate] = useSearchParams();
  const editing = allowedActions.canEdit && params.get('view') === 'fields';
  const languages = params.get('view') === 'languages';
  const vocabulary = allowedActions.canEdit && params.get('view') === 'vocabulary';
  const profiles = allowedActions.canEdit && params.get('view') === 'profiles';
  const health = params.get('view') === 'health';
  const lab = allowedActions.canJudge && params.get('view') === 'lab';
  const [status, setStatus] = useState<Status>('checking');
  const check = useCallback(async () => {
    setStatus('checking');
    try {
      const { data } = await get<{ status: unknown }>('/discovery/status');
      const value = data.status;
      setStatus(value === 'connected' || value === 'unavailable' || value === 'unconfigured' ? value : 'error');
    } catch { setStatus('error'); }
  }, [get]);
  useEffect(() => { void check(); }, [check]);

  return <Main>
    <Screen dir={locale === 'ar' ? 'rtl' : 'ltr'} lang={locale}>
      <header>
        <div className="intro">
          <h1>{label('discovery.heading')}</h1>
          <div className="languages sections" role="group" aria-label={label('discovery.heading')}>
            <button aria-pressed={!editing && !languages && !vocabulary && !profiles && !lab && !health} onClick={() => navigate({})}>
              <Search />{label('discovery.play')}</button>
            <button aria-pressed={languages} onClick={() => navigate({ view: 'languages' })}>
              <Globe />{label('discovery.languages')}</button>
            {allowedActions.canEdit && <button aria-pressed={!!vocabulary} onClick={() => navigate({ view: 'vocabulary' })}>
              <Book />{label('discovery.vocabulary')}</button>}
            {allowedActions.canEdit && <button aria-pressed={!!profiles} onClick={() => navigate({ view: 'profiles' })}>
              <Graph />{label('discovery.profiles')}</button>}
            {allowedActions.canJudge && <button aria-pressed={!!lab} onClick={() => navigate({ view: 'lab' })}>
              <ChartIcon />{label('discovery.lab')}</button>}
            {allowedActions.canEdit && <button aria-pressed={!!editing} onClick={() => navigate({ view: 'fields' })}>
              <SlidersHorizontal />{label('discovery.fields')}</button>}
            <button aria-pressed={health} onClick={() => navigate({ view: 'health' })}>
              <svg viewBox="0 0 20 20" aria-hidden="true"><path fill="none" stroke="currentColor" strokeWidth="2"
                strokeLinejoin="round" d="M0 10h5l3-8 4 16 3-8h5" /></svg>{label('discovery.healthTitle')}</button>
          </div>
        </div>
        <div className="connection" title={label('discovery.detail')}>
          <bdi dir="ltr">OpenSearch</bdi>
          <span role="status" className={status}>{label(`discovery.${status}`)}</span>
          <Button variant="tertiary" startIcon={<ArrowClockwise />} loading={status === 'checking'} onClick={check}>
            {label('discovery.refresh')}
          </Button>
        </div>
      </header>
      {health ? <Health label={label} locale={locale} operate={!!allowedActions.canOperate} />
        : languages ? <Languages label={label} edit={allowedActions.canEdit} operate={allowedActions.canOperate} />
        : vocabulary ? <Vocabulary label={label} locale={locale === 'ar' ? 'ar' : 'en'} />
        : profiles ? <Profiles label={label} locale={locale === 'ar' ? 'ar' : 'en'} judge={allowedActions.canJudge} />
        : lab ? <Lab label={label} locale={locale === 'ar' ? 'ar' : 'en'} />
        : editing ? <Fields label={label} locale={locale === 'ar' ? 'ar' : 'en'} />
        : <Playground label={label} locale={locale === 'ar' ? 'ar' : 'en'} />}
    </Screen>
  </Main>;
}

function ChartIcon() {
  return <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M2 17V9h4v8zm6 0V3h4v14zm6 0V6h4v11z" /></svg>;
}
