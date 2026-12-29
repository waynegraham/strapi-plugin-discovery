import { useCallback, useEffect, useState } from 'react';
import { Main, Button } from '@strapi/design-system';
import { ArrowClockwise, Book, Globe, Graph, Search, SlidersHorizontal } from '@strapi/icons';
import { useFetchClient, useRBAC } from '@strapi/strapi/admin';
import { Link, useSearchParams } from 'react-router-dom';
import { Fields } from './Fields';
import { Languages } from './Languages';
import { Vocabulary } from './Vocabulary';
import { Profiles } from './Profiles';
import { Releases } from './Releases';
import { Health } from './Health';
import { Lab } from './Lab';
import { useIntl } from 'react-intl';
import en from './translations/en.json';
import { Playground } from './Playground';
import { connectionIndicator, Screen } from './styles';

type Status = keyof typeof connectionIndicator;
export type Label = (key: keyof typeof en) => string;

export default function Overview() {
  const { locale, formatMessage } = useIntl();
  const language = locale === 'ar' ? 'ar' : 'en';
  const label: Label = key => formatMessage({ id: key, defaultMessage: en[key] });
  const { get } = useFetchClient();
  const { allowedActions } = useRBAC([{ action: 'plugin::discovery.view', subject: null },
    { action: 'plugin::discovery.edit', subject: null },
    { action: 'plugin::discovery.judge', subject: null },
    { action: 'plugin::discovery.operate', subject: null }]);
  const [params] = useSearchParams();
  const sections = [
    { view: 'play', icon: Search, group: 'explore', visible: true },
    { view: 'fields', icon: SlidersHorizontal, group: 'configure', visible: allowedActions.canEdit },
    { view: 'languages', icon: Globe, group: 'configure', visible: true },
    { view: 'vocabulary', icon: Book, group: 'configure', visible: allowedActions.canEdit },
    { view: 'profiles', icon: Graph, group: 'configure', visible: allowedActions.canEdit },
    { view: 'lab', icon: ChartIcon, group: 'evaluate', visible: allowedActions.canJudge },
    { view: 'releases', icon: ReleasesIcon, group: 'publish', visible: allowedActions.canView },
  ] as const;
  const visible = sections.filter(item => item.visible);
  const requested = params.get('view');
  const current = requested === 'health' ? 'health' : visible.find(item => item.view === requested)?.view ?? 'play';
  const [local, setLocal] = useState(false);
  const [status, setStatus] = useState<Status>('checking');
  const check = useCallback(async () => {
    setStatus('checking');
    try {
      const { data } = await get<{ status: unknown; localReleases?: true }>('/discovery/status');
      setLocal(data.localReleases === true);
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
          <nav className="sections" aria-label={label('discovery.heading')}>
            {visible.map((item, i) => {
              const { view, icon: Icon } = item;
              const active = current === view;
              const divider = i > 0 && item.group !== visible[i - 1].group;
              return <Link key={view} className={divider ? 'divider' : undefined}
                to={{ search: active ? params.toString() : view === 'play' ? '' : '?view=' + view }}
                aria-current={active ? 'page' : undefined} onClick={active ? e => e.preventDefault() : undefined}>
                <Icon aria-hidden />{label(`discovery.${view}`)}
              </Link>;
            })}
          </nav>
        </div>
        <div className="connection">
          <Link className="healthLink" to="?view=health" aria-current={current === 'health' ? 'page' : undefined}>
            <svg aria-hidden="true" viewBox="0 0 20 20"><path fill="none" stroke="currentColor" strokeWidth="2"
              strokeLinejoin="round" d="M0 10h5l3-8 4 16 3-8h5" /></svg>{label('discovery.healthTitle')}
          </Link>
          {allowedActions.canOperate && <Link className="link" to="/settings/discovery">{label('discovery.setup')}</Link>}
          <bdi dir="ltr">OpenSearch</bdi>
          <span role="status" aria-label={label('discovery.connection')} className={status} data-indicator={connectionIndicator[status]}>
            {label(`discovery.${status}`)}
          </span>
          <Button aria-describedby="read-scope" variant="tertiary" startIcon={<ArrowClockwise />} loading={status === 'checking'} onClick={check}>
            {label('discovery.refresh')}
          </Button>
          <small id="read-scope">{label(status === 'unavailable' || status === 'error' || status === 'unconfigured'
            ? 'discovery.connectionHelp' : 'discovery.detail')}</small>
        </div>
      </header>
      {local && <p className="candidateScope localScope">
        <strong>{label('discovery.localSearch')}</strong>{label('discovery.localScope')}
      </p>}
      {current === 'releases' ? <Releases label={label} locale={language} />
        : current === 'health' ? <Health label={label} locale={language} operate={!!allowedActions.canOperate} />
        : current === 'languages' ? <Languages label={label} locale={language}
          edit={allowedActions.canEdit} operate={allowedActions.canOperate} />
        : current === 'vocabulary' ? <Vocabulary label={label} locale={language} />
        : current === 'profiles' ? <Profiles label={label} locale={language} judge={allowedActions.canJudge} />
        : current === 'lab' ? <Lab label={label} locale={language} />
        : current === 'fields' ? <Fields operate={!!allowedActions.canOperate && !!allowedActions.canView} label={label} locale={language} />
        : <Playground label={label} locale={language} />}
    </Screen>
  </Main>;
}

function ChartIcon() {
  return <svg aria-hidden="true" viewBox="0 0 20 20"><path d="M2 17V9h4v8zm6 0V3h4v14zm6 0V6h4v11z" /></svg>;
}

function ReleasesIcon() {
  return <svg aria-hidden="true" viewBox="0 0 20 20"><path fill="none" stroke="currentColor" strokeWidth="1.8"
    d="m2 6 8-4 8 4-8 4zM2 10l8 4 8-4M2 14l8 4 8-4" /></svg>;
}
