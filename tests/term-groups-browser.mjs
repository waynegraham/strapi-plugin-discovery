import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { login } from './access.mjs';
import { auditScreen } from './acceptance/accessibility.mjs';

async function verifyGroupHelp(page, panel, locale) {
  const rtl = locale === 'ar';
  const help = panel.getByRole('button', { name: rtl ? /مساعدة/ : /Help/ });
  const dialog = page.getByRole('dialog', { name: rtl ? 'فهم التغييرات المعلّقة' : 'How pending changes work' });
  const close = dialog.getByRole('button', { name: rtl ? 'إغلاق' : 'Close', exact: true });
  const focused = page.locator(':focus');
  const list = panel.locator('.groupList');
  const before = await list.innerText();
  await help.press('Enter');
  await close.and(focused).waitFor();
  assert.equal(await dialog.getAttribute('lang'), locale);
  assert.equal(await dialog.getAttribute('dir'), rtl ? 'rtl' : 'ltr');
  assert.equal((await close.boundingBox()).x < (await dialog.locator('h2').boundingBox()).x, rtl);
  assert.deepEqual(await dialog.locator('dt').allTextContents(), rtl
    ? ['المنشورة', 'النشطة في البحث', 'التغييرات المعلّقة', 'في هذه المسودة', 'جديدة', 'معدّلة', 'محذوفة']
    : ['Published', 'Active in search', 'Pending changes', 'In this draft', 'Added', 'Updated', 'Removed']);
  assert.match(await dialog.innerText(), rtl ? /تحميل المجموعات المنشورة/ : /Load published groups/);
  await auditScreen(page, 'group-help', locale, dialog);
  await page.screenshot({ path: fileURLToPath(new URL('../test-results/group-help-' + locale + '.png', import.meta.url)),
    animations: 'disabled' });
  const size = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 480 });
  await page.keyboard.press('Tab');
  assert.ok(await dialog.locator(':focus').evaluate(el => el.scrollWidth <= el.clientWidth));
  await page.keyboard.press('End');
  await page.waitForFunction(() => document.activeElement.scrollTop > 0);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  await help.and(focused).waitFor();
  await page.setViewportSize(size);
  assert.equal(await panel.locator('[data-groups=pending]').getAttribute('aria-pressed'), 'true');
  assert.equal(await list.innerText(), before);
  assert.ok(await page.locator('.vocabulary .persist').isDisabled());
}

export async function verifyTermGroups(browser, origin, app, api, admin) {
  const url = origin + '/admin/plugins/discovery?view=vocabulary';
  const uid = 'api::search-term-group.search-term-group';
  const collection = app.documents(uid);
  const data = (label, ...terms) => ({ label, terms: terms.map(text => ({ text })) });
  const pages = await collection.findFirst({ status: 'published', filters: { label: 'Pages' } });
  const books = await collection.create({ status: 'published', data: data('Books', 'Book', 'كتاب') });
  const { parent, epoch } = await api('vocabulary');
  const { digest } = await api('vocabulary/groups');
  const draft = await api('vocabulary/drafts', { parent, epoch, rules: [], importDigest: digest });
  await api('revisions/submit', draft);
  await api('releases/publish', { parent, epoch, ...draft, reason: 'Synthetic group comparison' });
  await collection.unpublish({ documentId: books.documentId });
  await collection.update({ documentId: pages.documentId, status: 'published',
    data: data('Pages', 'Folio', 'Leaf', 'ورقة') });
  const maps = await collection.create({ status: 'published', data: data('Maps', 'Map', 'خريطة') });

  async function open(token, locale) {
    const page = await browser.newPage({ viewport: { width: 1420, height: 1080 } });
    page.setDefaultTimeout(12000);
    await page.context().route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await page.addInitScript(({ token, locale }) => {
      localStorage.setItem('jwtToken', JSON.stringify(token));
      localStorage.setItem('isLoggedIn', 'true');
      localStorage.setItem('strapi-admin-language', locale);
    }, { token, locale });
    await page.goto(url);
    return page;
  }
  for (const locale of ['en', 'ar']) {
    const rtl = locale === 'ar';
    const page = await open(admin, locale);
    try {
      const panel = page.locator('.termGroups');
      const list = panel.locator('.groupList');
      const filter = key => panel.locator('[data-groups="' + key + '"]:enabled');
      const manage = panel.getByRole('link', { name: rtl ? /إدارة مجموعات المصطلحات/ : /Manage term groups/ });
      const save = page.locator('.vocabulary .persist');
      await list.getByText('Maps', { exact: true }).waitFor();
      assert.doesNotMatch(await list.innerText(), /Books|PRIVATE/);
      const help = page.locator('.vocabulary .sources').getByRole('button', { name: rtl ? 'مساعدة' : 'Help' });
      await help.click();
      const dialog = page.getByRole('dialog');
      assert.match(await dialog.innerText(), rtl ? /إدارة مجموعات المصطلحات/ : /Manage term groups/);
      await dialog.getByRole('button', { name: rtl ? 'إغلاق' : 'Close', exact: true }).click();
      await dialog.waitFor({ state: 'detached' });
      await help.and(page.locator(':focus')).waitFor();
      assert.ok(await save.isDisabled());
      assert.equal(await manage.getAttribute('href'), '/admin/content-manager/collection-types/' + uid);
      assert.equal((await manage.boundingBox()).x < (await panel.locator('h3').boundingBox()).x, rtl);
      if (!rtl) {
        const [manager] = await Promise.all([page.context().waitForEvent('page'), manage.press('Enter')]);
        try {
          await manager.locator('main').getByText('Pages', { exact: true }).first().waitFor({ timeout: 12000 });
          assert.equal(new URL(manager.url()).pathname, '/admin/content-manager/collection-types/' + uid);
        } finally { await manager.close(); }
      }
      await filter('active').press('Space');
      assert.match(await list.innerText(), /Books/);
      assert.doesNotMatch(await list.innerText(), /Maps|ورقة/);
      await filter('pending').press('Enter');
      for (const word of rtl ? ['جديدة', 'معدّلة', 'محذوفة'] : ['Added', 'Updated', 'Removed'])
        assert.match(await list.innerText(), new RegExp(word));
      assert.match(await list.innerText(), /ورقة/);
      await page.screenshot({ path: fileURLToPath(new URL('../test-results/term-groups-' + locale + '.png', import.meta.url)),
        animations: 'disabled', fullPage: true });
      await verifyGroupHelp(page, panel, locale);
      await panel.locator('.import').press('Enter');
      assert.ok(await save.isEnabled());
      const groupHelp = panel.getByRole('button', { name: rtl ? /مساعدة/ : /Help/ });
      await groupHelp.press('Space');
      await page.getByRole('dialog').getByRole('button', { name: rtl ? 'إغلاق' : 'Close', exact: true }).click();
      await page.getByRole('dialog').waitFor({ state: 'detached' });
      // Strapi restores focus to the trigger asynchronously after closing a modal.
      await groupHelp.and(page.locator(':focus')).waitFor();
      assert.equal(await filter('draft').getAttribute('aria-pressed'), 'true');
      assert.ok(await save.isEnabled());
      const rules = page.locator('.vocabulary .panels');
      await rules.locator('.sources .link').press('Enter');
      const [from, to] = rtl ? ['ورق', 'Paper'] : ['Paper', 'ورق'];
      await rules.locator('[name=from]').fill(from);
      await rules.locator('[name=to]').fill(to);
      const approve = rules.getByRole('switch');
      await approve.press('Space');
      assert.ok(await approve.isChecked());
      assert.ok(await approve.evaluate(el => el === document.activeElement));
      await page.keyboard.press('Tab');
      const saveRules = rules.getByRole('button', { name: rtl ? 'حفظ المسودة' : 'Save draft', exact: true });
      assert.equal(await saveRules.count(), 1);
      assert.ok(await saveRules.evaluate(el => el === document.activeElement));
      assert.ok((await saveRules.boundingBox()).y > (await approve.boundingBox()).y);
      await rules.screenshot({ path: fileURLToPath(new URL('../test-results/rule-save-' + locale + '.png', import.meta.url)),
        animations: 'disabled' });
      await page.keyboard.press('Enter');
      await page.locator('.draftHandoff').waitFor();
      assert.equal(await rules.locator('[name=from]').inputValue(), from);
      assert.equal(await rules.locator('[name=to]').inputValue(), to);
      assert.ok(await approve.isChecked());
      assert.ok(await saveRules.isDisabled());
      assert.equal(await save.innerText(), rtl ? 'إرسال للمراجعة' : 'Submit for review');
      await filter('draft').press('Enter');
      assert.match(await list.innerText(), /Maps/);
      assert.doesNotMatch(await list.innerText(), /Books/);
      await filter('active').press('Space');
      assert.match(await list.innerText(), /Books/);
      assert.doesNotMatch(await list.innerText(), /Maps/);
      await page.route('**/discovery/vocabulary/groups', route => route.fulfill({ status: 503, json: {} }), { times: 1 });
      await panel.locator('.refreshGroups:enabled').press('Enter');
      await panel.getByRole('alert').waitFor();
      assert.match(await list.innerText(), /Books/);
      assert.equal(await panel.locator('.import:enabled').count(), 0);
      await panel.locator('.refreshGroups:enabled').press('Enter');
      await filter('pending').press('Enter');
      assert.equal(await filter('pending').getAttribute('aria-pressed'), 'true');
      await list.getByText('Maps', { exact: true }).waitFor();
      if (rtl) {
        await panel.locator('.import:enabled').press('Enter');
        assert.ok(await saveRules.isEnabled());
        await collection.update({ documentId: maps.documentId, status: 'published',
          data: data('Maps', 'Map', 'خريطة', 'Chart') });
        await panel.locator('.refreshGroups:enabled').press('Enter');
        await panel.getByText(/تغيّرت المجموعات المنشورة/).waitFor();
        assert.doesNotMatch(await list.innerText(), /Chart/);
        await filter('published').press('Space');
        assert.match(await list.innerText(), /Chart/);
        const response = page.waitForResponse(origin + '/discovery/vocabulary/drafts');
        await save.press('Enter');
        assert.equal((await response).status(), 409, 'A refresh must preserve the reviewed draft digest');
      }
      console.log(locale, 'D14 automatic group preview, Content Manager link, change comparison, draft isolation and retry passed');
    } finally { await page.close(); }
  }
  const role = await app.db.query('admin::role').findOne({ where: { name: 'Without Content Manager grants' } });
  const limited = await open(await login(app, origin, role), 'en');
  try {
    await limited.locator('.termGroups .groupList').getByText('Maps', { exact: true }).waitFor();
    assert.equal(await limited.locator('.termGroups a, .termImport').count(), 0);
    assert.match(await limited.locator('.termGroups').innerText(), /ask.*administrator/i);
  } finally { await limited.close(); }
}
