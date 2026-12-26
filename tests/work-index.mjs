import assert from 'node:assert/strict';

// Install the real composable template only inside a fresh disposable harness.
export async function createWorkIndex(app, client, prefix) {
  assert.match(prefix, /^discovery-[0-9a-f]{16}-smoke$/);
  const request = app.plugin('discovery').service('workMapping').template(prefix);
  const index = request.name + '-g1';
  const alias = prefix + '-release-g1';
  await client.indices.putIndexTemplate(request);
  await client.indices.create({ index, body: {
    aliases: { [alias]: {} }, settings: { number_of_shards: 1, number_of_replicas: 0 },
  } });
  const { body } = await client.indices.getMapping({ index: alias });
  assert.deepEqual(body[index].mappings._meta, request.body._meta);
  return { index, alias };
}
