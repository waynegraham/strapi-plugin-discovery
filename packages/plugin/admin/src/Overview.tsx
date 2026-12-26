import { useCallback, useEffect, useState } from 'react';
import { Box, Button, Flex, Main, Typography } from '@strapi/design-system';
import { ArrowClockwise } from '@strapi/icons';
import { useFetchClient } from '@strapi/strapi/admin';
import { useIntl } from 'react-intl';
import en from './translations/en.json';

type Status = 'connected' | 'unavailable' | 'unconfigured' | 'checking' | 'error';

export default function Overview() {
  const { locale, formatMessage } = useIntl();
  const label = (key: keyof typeof en) => formatMessage({ id: key, defaultMessage: en[key] });
  const { get } = useFetchClient();
  const [status, setStatus] = useState<Status>('checking');

  const check = useCallback(async () => {
    setStatus('checking');
    try {
      const { data } = await get<{ status: unknown }>('/discovery/status');
      const value = data.status;
      setStatus(value === 'connected' || value === 'unavailable' || value === 'unconfigured'
        ? value : 'error');
    } catch {
      setStatus('error');
    }
  }, [get]);

  useEffect(() => { void check(); }, [check]);

  return (
    <Main>
      <Box padding={8} dir={locale === 'ar' ? 'rtl' : 'ltr'} lang={locale}>
        <Flex direction="column" alignItems="stretch" gap={2} maxWidth="76rem">
          <Typography variant="pi" fontWeight="bold" textColor="primary600">
            {label('discovery.eyebrow')}
          </Typography>
          <Typography tag="h1" variant="alpha">{label('discovery.heading')}</Typography>
          <Typography textColor="neutral600">{label('discovery.intro')}</Typography>
          <Box marginTop={5} background="neutral0" padding={6} shadow="tableShadow" hasRadius>
            <Flex justifyContent="space-between" wrap="wrap" gap={4}>
              <Flex direction="column" alignItems="flex-start" gap={2}>
                <Typography variant="pi" textColor="neutral600">{label('discovery.service')}</Typography>
                <Typography tag="h2" variant="beta"><bdi dir="ltr">OpenSearch</bdi></Typography>
                <Typography role="status" fontWeight="bold"
                  textColor={status === 'connected' ? 'success600' : 'neutral700'}>
                  {label(`discovery.${status}`)}
                </Typography>
              </Flex>
              <Button startIcon={<ArrowClockwise />} loading={status === 'checking'} onClick={check}>
                {label('discovery.refresh')}
              </Button>
            </Flex>
            <Box paddingTop={5}>
              <Typography variant="pi" textColor="neutral600">{label('discovery.detail')}</Typography>
            </Box>
          </Box>
        </Flex>
      </Box>
    </Main>
  );
}
