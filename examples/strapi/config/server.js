module.exports = ({ env }) => ({
  host: '127.0.0.1',
  logger: { updates: { enabled: false } },
  port: env.int('DISCOVERY_PORT', 1337),
  app: { keys: env.array('APP_KEYS') },
});
