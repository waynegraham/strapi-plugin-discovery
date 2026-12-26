module.exports = ({ env }) => ({
  connection: {
    client: 'postgres',
    connection: {
      host: '127.0.0.1',
      port: env.int('DISCOVERY_PG_PORT'),
      database: 'discovery',
      user: 'discovery',
      password: env('DISCOVERY_TEST_PASSWORD'),
    },
  },
});
