module.exports = ({ env }) => ({
  discovery: {
    enabled: true,
    config: { endpoint: env('DISCOVERY_TEST_ENDPOINT') },
  },
});
