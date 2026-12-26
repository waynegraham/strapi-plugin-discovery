import { useCallback, useEffect, useState } from 'react';
import { Main, Button } from '@strapi/design-system';
import { ArrowClockwise } from '@strapi/icons';
import { useFetchClient } from '@strapi/strapi/admin';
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
        <h1>{label('discovery.heading')}</h1>
        <div className="connection" title={label('discovery.detail')}>
          <bdi dir="ltr">OpenSearch</bdi>
          <span role="status" className={status}>{label(`discovery.${status}`)}</span>
          <Button variant="tertiary" startIcon={<ArrowClockwise />} loading={status === 'checking'} onClick={check}>
            {label('discovery.refresh')}
          </Button>
        </div>
      </header>
      <Playground label={label} locale={locale === 'ar' ? 'ar' : 'en'} />
    </Screen>
  </Main>;
}
