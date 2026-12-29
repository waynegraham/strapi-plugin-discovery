import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

// Explicit expectations independent of the plugin's action-to-route mapping.
const paths = {
  view: '/status',
  judge: '/access/judge',
  edit: '/access/edit',
  publish: '/access/publish',
  operate: '/operations/status',
};

export async function login(app, origin, role) {
  const credentials = { email: randomUUID() + '@example.invalid', password: 'Test1!' + randomUUID() };
  await app.admin.services.user.create({
    ...credentials, firstname: 'Test', lastname: 'Member', roles: [role.id], isActive: true,
  });
  const response = await fetch(origin + '/admin/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(credentials),
  });
  assert.equal(response.status, 200);
  return (await response.json()).data.token;
}

export async function checkAccess(app, origin, admin) {
  const author = await app.db.query('admin::role').findOne({ where: { code: 'strapi-author' } });
  const accounts = new Map([['anonymous', null], ['none', await login(app, origin, author)], ['all', admin]]);
  for (const action of Object.keys(paths)) {
    const role = await app.admin.services.role.create({ name: 'Discovery ' + action });
    await app.admin.services.role.assignPermissions(role.id, [{ action: 'plugin::discovery.' + action }]);
    accounts.set(action, await login(app, origin, role));
  }

  let total = 0;
  for (const [grant, token] of accounts) {
    const fieldPreview = await fetch(origin + '/discovery/fields/preview', {
      method: 'POST', headers: token ? { Authorization: 'Bearer ' + token } : {},
    });
    total++;
    assert.equal(fieldPreview.status, !token ? 401 : grant === 'all' ? 400 : 403, grant + ' previewing fields');
    for (const [action, method, path] of [
      ['all', 'GET', '/setup'], ['all', 'POST', '/setup/check'], ['all', 'POST', '/setup/provision'],
      ['view', 'GET', '/health'], ['operate', 'GET', '/operations/recovery'],
      ['operate', 'POST', '/operations/retry'], ['operate', 'POST', '/operations/rebuild'],
      ['operate', 'POST', '/operations/reconcile'],
      ['all', 'GET', '/fields/sources'], ['all', 'POST', '/fields/sources'], ['all', 'POST', '/fields/sources/preview'],
      ['edit', 'GET', '/fields'], ['view', 'GET', '/languages'],
      ['view', 'POST', '/languages/analyze'], ['all', 'POST', '/languages/drafts'],
      ['all', 'POST', '/vocabulary/authorities'],
      ['all', 'GET', '/vocabulary'], ['all', 'GET', '/vocabulary/groups'],
      ['all', 'POST', '/vocabulary/import/preview'], ['all', 'POST', '/vocabulary/import/drafts'],
      ['all', 'GET', '/profiles'], ['all', 'POST', '/profiles/preview'], ['all', 'POST', '/profiles/drafts'],
      ['all', 'GET', '/lab/modes'], ['all', 'POST', '/lab/import'], ['all', 'POST', '/lab/compare'], ['all', 'POST', '/lab/run'],
      ['all', 'POST', '/vocabulary/preview'], ['all', 'POST', '/vocabulary/drafts'],
      ['view', 'GET', '/releases'], ['view', 'GET', '/revisions'], ['view', 'GET', '/revisions/list'],
      ['edit', 'POST', '/revisions'], ['edit', 'POST', '/revisions/submit'],
      ['operate', 'POST', '/releases/stage'], ['operate', 'POST', '/releases/step'],
      ['publish', 'POST', '/releases/publish'], ['publish', 'POST', '/releases/rollback'],
    ]) {
      const response = await fetch(origin + '/discovery' + path, {
        method, headers: token ? { Authorization: 'Bearer ' + token } : {},
      });
      const expected = !token ? 401 : grant !== 'all' && grant !== action ? 403
        : path === '/setup' ? 200 : path.startsWith('/setup/') ? 400 : path === '/health' || path === '/lab/modes' ? 200
        : path.endsWith('/analyze') || (path.startsWith('/fields/sources') && method === 'POST') || (/^\/(vocabulary|profiles|lab)\//.test(path) && method === 'POST') ? 400 : 404;
      total++;
      assert.equal(response.status, expected, grant + ' accessing ' + method + ' ' + path);
      if (expected === 200 && path === '/setup') assert.equal((await response.json()).active, 'default');
      else if (expected === 200 && path === '/lab/modes') assert.deepEqual(await response.json(), { hybridAvailable: false });
      else if (expected === 200) assert.deepEqual(await response.json(), { enabled: false });
      if (expected === 404) assert.equal((await response.json()).error.code, 'unavailable');
    }
    const response = await fetch(origin + '/discovery/preview', {
      method: 'POST', headers: { 'Content-Type': 'application/json',
        ...(token && { Authorization: 'Bearer ' + token }) }, body: JSON.stringify({ query: '' }),
    });
    const expected = !token ? 401 : grant === 'all' || grant === 'view' ? 503 : 403;
    total++;
    assert.equal(response.status, expected, grant + ' accessing preview');
    if (expected === 503) assert.equal((await response.json()).error.code, 'missing_index');
    for (const [action, path] of Object.entries(paths)) {
      const response = await fetch(origin + '/discovery' + path, {
        headers: token ? { Authorization: 'Bearer ' + token } : {},
      });
      const allow = grant === 'all' || grant === action;
      const status = action === 'view' || action === 'operate';
      const expected = !token ? 401 : !allow ? 403 : status ? 200 : 204;
      total++;
      assert.equal(response.status, expected, grant + ' accessing ' + path);
      if (expected === 200) assert.deepEqual(await response.json(), { status: 'connected' });
      else if (expected === 204) assert.equal(await response.text(), '');
      else assert.doesNotMatch(await response.text(), /127\.0\.0\.1|authorization:|password/i);
    }
  }
  console.log('Passed', total, 'direct route checks across five independent Discovery actions.');
  return accounts;
}
