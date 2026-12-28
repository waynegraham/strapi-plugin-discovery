import assert from 'node:assert/strict';
import { login } from './access.mjs';

export async function testLab(app, origin, draft, release, a, b) {
  const role = await app.admin.services.role.create({ name: 'Discovery reviewers' });
  await app.admin.services.role.assignPermissions(role.id, ['judge', 'view'].map(key =>
    ({ action: 'plugin::discovery.' + key })));
  const token = await login(app, origin, role);
  const modes = await fetch(origin + '/discovery/lab/modes', { headers: { Authorization: 'Bearer ' + token } });
  assert.equal(modes.status, 200, 'Reviewers can check search modes without edit permission');
  assert.deepEqual(await modes.json(), { hybridAvailable: false });
  async function api(action, body, status = 200, who = token) {
    const res = await fetch(origin + '/discovery/lab/' + action, {
      method: 'POST', headers: { Authorization: 'Bearer ' + who, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    assert.equal(res.status, status, action + ' ' + JSON.stringify(data).slice(0, 180));
    assert.doesNotMatch(JSON.stringify(data), /PRIVATE|_source|_index|127\.0\.0\.1|admin:|secret|held-out|matched_queries/);
    return data;
  }
  const versions = { querySetVersion: 'lookup-v1', corpusVersion: 'work-profile-fixture-v1' };
  const example = { id: 'one', family: 'amber', task: 'description', language: 'en', query: 'Amber', split: 'dev' };
  const arabic = { ...example, id: 'two', language: 'ar', query: 'كهرمان', judgments: [{ documentId: b, grade: 3 }] };
  const blind = { ...example, id: 'secret', family: 'held-out', query: 'PRIVATE', split: 'blind' };
  const source = { ...versions, queries: [example, arabic, blind] };
  const set = await api('import', source);
  assert.equal(set.queries.length, 2);
  await api('import', { ...versions, queries: [example, { ...blind, family: 'amber' }] }, 400);
  const selection = { ...draft, locale: 'en' };
  const body = { ...versions, selection, example };
  const compare = (params = {}, status, who) => api('compare', { ...body, ...params }, status, who);
  await compare({ example: blind }, 400);
  await compare({ reviewer: 'admin:123' }, 400);
  await compare({ selection: { locale: 'en', index: 'other' } }, 400);
  const result = await compare();
  assert.deepEqual(result.active.items.map(i => i.documentId), [a, b]);
  assert.deepEqual(result.draft.items.map(i => i.documentId), [b, a]);
  assert.equal(result.draft.items[0].rank, 1);
  assert.equal(result.draft.items[0].signals[0].term, 'Amber');
  const save = { comparisonId: result.comparisonId, grades: [{ documentId: b, grade: 3 }, { documentId: a, grade: 0 }] };
  await compare({ save: { ...save, grades: [{ documentId: 'other', grade: 3 }] } }, 409);
  await compare({ save: { ...save, grades: [{ documentId: a, grade: 4 }] } }, 400);
  await compare({ save, example: arabic }, 409);
  await compare({ save });
  await compare({ save });
  assert.equal((await compare()).grades.length, 2);
  assert.deepEqual((await compare({}, 200, await login(app, origin, role))).grades, []);
  const run = await api('run', { set: source, release, selection });
  assert.equal(run.overall.count, 2);
  assert.equal(run.overall.active.mrr, 0.5);
  assert.equal(run.overall.draft.mrr, 1);
  assert.equal(run.overall.delta.ndcg10, 0.36907);
  assert.equal(run.byLanguage.length, 2);
  assert.equal(run.byTask[0].value, 'description');
  assert.doesNotMatch(JSON.stringify(run), /Amber|كهرمان|documentId|ranking|reviewer/);
  assert.ok(await app.db.connection('discovery_lab.runs').where({ id: run.runId }).first());
  await api('run', { set, selection, release: 'old' }, 409);
  console.log('D16 reviewer isolation, draft comparison, split validation, grade persistence and baseline export passed');
  return {
    stale: () => compare({}, 409),
    async withdrawn() {
      const result = await compare({ selection: { locale: 'ar' }, example: arabic });
      assert.deepEqual(result.active.items.map(i => i.documentId), [a]);
      assert.deepEqual(result.grades, []);
      assert.doesNotMatch(JSON.stringify(result), /ذهبي|RANK-2/);
    },
  };
}
