module.exports = ({ env }) => {
  const local = env('DISCOVERY_TEST_ENDPOINT');
  if (local !== undefined && !/^http:\/\/127\.0\.0\.1:\d+$/.test(local))
    throw new Error('Discovery test connections require a loopback port');
  const endpoint = local ?? env('DISCOVERY_ENDPOINT');
  if (!local && endpoint !== undefined && !endpoint.startsWith('https://'))
    throw new Error('Discovery deployment connections require HTTPS');
  const config = local ? { endpoint } : {
    endpoint, requestTimeoutMs: Number(env('DISCOVERY_REQUEST_TIMEOUT_MS', '2500')),
  };
  const origin = env('DISCOVERY_EMBEDDING_ORIGIN');
  if (!local && origin !== undefined)
    config.embedding = { origin, timeoutMs: Number(env('DISCOVERY_EMBEDDING_TIMEOUT_MS', '2500')) };
  if (local && env('DISCOVERY_TEST_SETUP') === '1')
    config.setupPrefix = env('DISCOVERY_TEST_INDEX') + '-setup';
  if (local && env('DISCOVERY_TEST_RANKING') === '1')
    config.rankingSources = { origin: true, creatorRoles: ['Creator', 'Artist', 'Maker'] };
  if (local && env('DISCOVERY_TEST_SYNC') === '1') {
    config.sync = { prefix: env('DISCOVERY_TEST_INDEX'), generation: 'g1' };
    const test = env('DISCOVERY_TEST_EMBEDDING_ENDPOINT');
    if (test !== undefined) {
      if (!/^https:\/\/127\.0\.0\.1:\d+$/.test(test)) throw new Error('Expected a local inference fixture');
      config.embedding = { origin: test, timeoutMs: 10000 };
    }
  }
  return { discovery: { enabled: true, config } };
};
