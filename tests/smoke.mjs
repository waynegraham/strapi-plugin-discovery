import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Client } from '@opensearch-project/opensearch';

export async function runSmoke(app, origin) {
  const index = process.env.DISCOVERY_TEST_INDEX;
  const node = process.env.DISCOVERY_TEST_ENDPOINT;
  assert.match(index, /^discovery-[0-9a-f]{16}-smoke$/);
  assert.match(node, /^http:\/\/127\.0\.0\.1:\d+$/);

  const statusUrl = origin + '/discovery/status';
  assert.equal((await fetch(statusUrl)).status, 401);
  const registration = await fetch(origin + '/admin/register-admin', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      firstname: 'Test', lastname: 'Editor', email: 'editor@example.invalid',
      password: 'Test1!' + randomUUID(),
    }),
  });
  assert.ok(registration.ok, 'Could not register disposable administrator: ' + registration.status);
  const { data: { token } } = await registration.json();
  const response = await fetch(statusUrl, { headers: { Authorization: 'Bearer ' + token } });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: 'connected' });

  const role = await app.db.query('admin::role').findOne({ where: { code: 'strapi-author' } });
  const credentials = { email: 'author@example.invalid', password: 'Test1!' + randomUUID() };
  await app.admin.services.user.create({
    ...credentials, firstname: 'Test', lastname: 'Author', roles: [role.id], isActive: true,
  });
  const login = await fetch(origin + '/admin/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(credentials),
  });
  assert.equal(login.status, 200);
  const author = (await login.json()).data.token;
  assert.equal((await fetch(statusUrl, { headers: { Authorization: 'Bearer ' + author } })).status, 403);

  const works = app.documents('api::work.work');
  const fixture = { iabCode: 'TEST-001', titleEn: 'Sample manuscript', titleAr: 'مخطوط تجريبي' };
  const { documentId } = await works.create({
    data: { ...fixture, reviewNotes: 'Synthetic private note' }, status: 'published',
  });
  const published = await works.findOne({ documentId, status: 'published', fields: Object.keys(fixture) });
  const client = new Client({ node });
  try {
    await client.indices.create({ index, body: { settings: { number_of_replicas: 0 } } });
    // Exercise transport only. The full public projection is D04.
    const { iabCode, titleEn, titleAr } = published;
    await client.index({ index, id: documentId, body: { iabCode, titleEn, titleAr }, refresh: true });
    for (const [field, word] of [['titleAr', 'مخطوط'], ['titleEn', 'manuscript']]) {
      const { body } = await client.search({ index, body: { query: { match: { [field]: word } } } });
      assert.deepEqual(body.hits.hits.map(hit => hit._source), [fixture]);
    }
  } finally {
    await client.close();
  }
  console.log('Passed admin access, PostgreSQL publication and real Arabic and English OpenSearch queries.');
  return token;
}
