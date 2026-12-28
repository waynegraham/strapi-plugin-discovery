import assert from 'node:assert/strict';

const uid = 'api::work.work';
const agentUid = 'api::agent.agent';
const published = { status: 'published' };

// Called after sync.enable in a disposable host. Leave no publications or
// outbox entries behind for the other integration cases.
export async function testRankingSources(app) {
  const plugin = app.plugin('discovery');
  const projection = plugin.service('workProjection');
  const generation = plugin.service('publicationSync').target();
  assert.match(generation, /^discovery-[0-9a-f]{16}-smoke-works-v1-g\d+$/);
  const rollback = new Error('Rollback ranking fixtures');
  await assert.rejects(app.db.transaction(async ({ trx }) => {
    const works = app.documents(uid);
    const agents = app.documents(agentUid);
    const roles = app.documents('api::agent-role.agent-role');
    const create = async (service, data) => (await service.create({ ...published, data })).documentId;
    const agent = await create(agents, { nameEn: 'Mary', nameAr: 'مريم' });
    const other = await create(agents, { nameEn: 'Salim', nameAr: 'سليم' });
    const role = await create(roles, { labelEn: 'Editor' });
    const credit = agent => ({ agentCredits: [{ agent, agent_role: role }] });
    const iabCode = 'D04-RANK';
    const data = { iabCode, titleEn: 'Manuscript', titleAr: 'مخطوط', originEn: 'Tunis', originAr: 'تونس', ...credit(agent) };
    if (app.contentType(uid).attributes.identifiers)
      data.identifiers = [{ type: 'IAB', value: iabCode, preferred: true }];
    const documentId = await create(works, data);
    const key = { generation, uid, document_id: documentId };
    const read = async () => (await projection.read(documentId))._source.authorities;
    const rename = labelEn => roles.update({ ...published, documentId: role, data: { labelEn } });
    const check = async (desired, creator) => {
      assert.equal((await trx('discovery_sync.state').where(key).first()).desired, desired);
      assert.deepEqual(await trx('discovery_sync.edges').where(key).select('authority_uid', 'authority_id'),
        creator ? [{ authority_uid: agentUid, authority_id: creator }] : []);
      const authorities = await read();
      assert.equal(authorities.find(a => a.kind === 'creator')?.documentId, creator);
      assert.equal(authorities.find(a => a.kind === 'origin').documentId, documentId);
      assert.ok(!JSON.stringify(authorities).includes(role));
    };
    await check(1);
    await roles.update({ documentId: role, data: { labelEn: 'Creator' } });
    await check(1);
    await roles.publish({ documentId: role });
    await check(2, agent);
    await rename(' Creator ');
    await check(2, agent);
    await agents.update({ ...published, documentId: agent, data: { nameEn: 'Mariam' } });
    await check(3, agent);
    assert.equal((await read()).find(a => a.kind === 'creator').label.en, 'Mariam');
    await rename('Editor');
    await check(4);
    await rename('Creator');
    await check(5, agent);
    await works.update({ ...published, documentId, data: { ...credit(other), titleAr: null } });
    await check(6, other);
    assert.deepEqual((await read()).map(a => a.label), [{ en: 'Salim' }, { en: 'Tunis' }]);
    await agents.update({ ...published, documentId: agent, data: { nameEn: 'Former creator' } });
    await check(6, other);
    await roles.unpublish({ documentId: role });
    await check(7);
    // Strapi may discard the component's published join on unpublish.
    // Relink the Work explicitly if republishing did not restore the join.
    await roles.publish({ documentId: role });
    if (!(await read()).some(a => a.kind === 'creator'))
      await works.update({ ...published, documentId, data: credit(other) });
    await check(8, other);
    await agents.unpublish({ documentId: other });
    await check(9);
    const events = await trx('discovery_sync.events').where(key).orderBy('version').pluck('dependencies');
    assert.doesNotMatch(JSON.stringify(events), /origin|agent_role|label|Editor/);
    assert.ok(!JSON.stringify(events).includes(role));
    const removal = events.at(-1);
    assert.deepEqual(typeof removal === 'string' ? JSON.parse(removal) : removal, {
      before: [{ kind: 'creator', documentId: other }], after: [],
    });
    throw rollback;
  }), error => error === rollback);
  console.log('D04/D07 ranking opt-in, role eligibility, creator relink and withdrawals passed');
}
