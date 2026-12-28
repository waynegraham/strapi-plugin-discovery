import test from 'node:test';
import assert from 'node:assert/strict';
import { restoreList } from '../scripts/platform-db.mjs';
import { projectWork } from '../scripts/platform-index.mjs';
import plugin from 'strapi-plugin-discovery/strapi-server';

test('ranking sources must be explicitly declared without arbitrary field paths or role patterns', () => {
  const validate = rankingSources => plugin.config.validator({ rankingSources });
  validate({ origin: true, creatorRoles: ['Creator', 'Artist', 'Maker'] });
  for (const value of [{ origin: 'originAr' }, { creatorRoles: ['*'] }, { creatorRoles: ['Artist', 'artist'] },
    { creatorRoles: [' '] }, { reviewNotes: true }, { creatorRoles: 'Maker' }]) assert.throws(() => validate(value));
});

test('editor-only ranking evidence stays outside the flat archive index and respects locale withdrawal', () => {
  const row = {
    documentId: 'w', iabCode: 'W1', titleEn: 'Work', titleAr: null, descriptionEn: null, descriptionAr: null,
    earliestDate: null, latestDate: null, originEn: '<i>Cairo</i>', originAr: 'القاهرة',
    relations: [{ kind: 'material', documentId: 'm', qualifier: 'medium', labelEn: 'Ink' }],
  };
  assert.equal(projectWork(row).relations[0].qualifier, undefined);
  assert.equal(projectWork(row).originEn, undefined);
  const rich = projectWork(row, true);
  assert.equal(rich.originEn, 'Cairo');
  assert.equal(rich.originAr, undefined);
  assert.equal(rich.relations[0].qualifier, 'medium');
  assert.equal(projectWork({ ...row, titleAr: 'عمل' }, true).originAr, 'القاهرة');
});

test('restore keeps links but excludes live configuration, identities and stored code', () => {
  const toc = ['; Dumped from database version: 17.11',
    '2; 0 1 TABLE DATA public works owner',
    '3; 0 2 TABLE DATA public works_gallery_lnk owner',
    '4; 0 3 FK CONSTRAINT public works_gallery_lnk gallery_fk owner',
    '5; 0 4 TABLE DATA public admin_users owner',
    '6; 0 5 TABLE DATA public up_users owner',
    '7; 0 6 TABLE DATA public strapi_api_tokens owner',
    '8; 0 7 TABLE DATA public strapi_webhooks owner',
    '9; 0 8 FUNCTION public fn() owner',
    '10; 0 9 TRIGGER public works tg owner',
    '11; 0 10 TABLE DATA private secret owner'];
  assert.equal(restoreList(toc.join('\n')), toc.slice(1, 4).join('\n') + '\n');
  assert.throws(() => restoreList(toc.slice(2).join('\n')));
});

test('strict platform projection strips rich text and suppresses withdrawn Arabic', () => {
  const input = {
    documentId: 'w1', iabCode: 'TEST-1', titleEn: 'Test', titleAr: null,
    earliestDate: null, latestDate: null,
    descriptionEn: '<p>Text &amp; <b>more</b></p><script>private</script><p hidden>secret</p>',
    descriptionAr: 'وصف',
    relations: [{ kind: 'agent', documentId: 'a1', labelEn: 'Maker', labelAr: 'صانع', roleAr: 'خطاط' }],
  };
  const work = projectWork(input);
  assert.equal(work.descriptionEn, 'Text & more');
  assert.ok(!('descriptionAr' in work));
  assert.deepEqual(work.relations, [{ kind: 'agent', documentId: 'a1', labelEn: 'Maker' }]);
  assert.equal(projectWork({ ...input, titleAr: 'مَخطوط' }).relations[0].labelAr, 'صانع');
  assert.throws(() => projectWork({ ...input, reviewNotes: 'private' }));
  assert.throws(() => projectWork({ ...input, relations: [{ ...input.relations[0], url: 'private' }] }));
});
