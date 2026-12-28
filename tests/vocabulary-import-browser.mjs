import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { login } from './access.mjs';
import { auditScreen } from './acceptance/accessibility.mjs';

export async function verifyVocabularyImport(browser, origin, app, local = false) {
  const output = new URL('../test-results/', import.meta.url);
  await mkdir(output, { recursive: true });
  const admin = await app.db.query('admin::role').findOne({ where: { code: 'strapi-super-admin' } });
  const source = app.documents('api::search-term-group.search-term-group');
  await source.create({ status: 'draft', data: { label: 'PRIVATE', terms: [{ text: 'Knife' }, { text: 'سكين' }] } });
  const published = await source.count({ status: 'published' });
  for (const locale of ['en', 'ar']) {
    const rtl = locale === 'ar';
    const page = await browser.newPage({ viewport: { width: 1420, height: 1080 } });
    page.setDefaultTimeout(15000);
    try {
      const token = await login(app, origin, admin);
      await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
      await page.addInitScript(({ token, locale }) => {
        localStorage.setItem('jwtToken', JSON.stringify(token));
        localStorage.setItem('isLoggedIn', 'true');
        localStorage.setItem('strapi-admin-language', locale);
      }, { token, locale });
      await page.goto(origin + '/admin/plugins/discovery?view=vocabulary');
      if (local) {
        const scope = page.locator('.localScope');
        await scope.waitFor();
        assert.match(await scope.innerText(), rtl ? /البحث المحلي/ : /Local search/);
        assert.equal(await scope.evaluate(el => getComputedStyle(el).direction), rtl ? 'rtl' : 'ltr');
      }
      const panel = page.locator('.termImport');
      await panel.waitFor();
      const manage = page.getByRole('link', { name: rtl ? /إدارة مجموعات المصطلحات/ : /Manage term groups/ });
      await manage.waitFor();
      assert.equal(await manage.count(), 1, 'Content Manager should be reachable before choosing a file');
      assert.ok((await manage.boundingBox()).y < (await panel.boundingBox()).y);
      const before = await source.count({ status: 'draft' });
      await panel.locator('.toggleImport').press('Enter');
      await page.keyboard.press('Tab');
      const picker = panel.locator('.chooseFile');
      assert.ok(await picker.evaluate(node => document.activeElement === node));
      const [chooser] = await Promise.all([page.waitForEvent('filechooser'), picker.press('Enter')]);
      const label = rtl ? 'أدوات الكتابة' : 'Inks';
      const words = rtl ? ['Pen', 'قلم'] : ['Ink', 'حبر'];
      const term = (text, behavior = 'equivalent') => ({ text, behavior });
      const file = rtl ? JSON.stringify({ source: 'test', sha256: '1'.repeat(64), groups: [
        { label, terms: words.map(text => term(text)) },
        { label: 'أدوات', terms: [term('Knife'), term('شفرة')] },
        { label: 'الرسم', terms: [term('Drawing'), term('Sketch', 'related')] },
      ] }) : [
        'label,text,behavior', 'Inks,Ink,equivalent', 'Inks,حبر,equivalent',
        'Tools,Knife,equivalent', 'Tools,Blade,equivalent', 'Drawing,Drawing,equivalent', 'Drawing,Sketch,related',
      ].join('\n');
      await chooser.setFiles({ name: rtl ? 'groups.json' : 'groups.csv',
        mimeType: rtl ? 'application/json' : 'text/csv', buffer: Buffer.from(file) });
      await panel.locator('.previewFile:enabled').waitFor();
      await page.keyboard.press('Tab');
      assert.ok(await panel.locator('.previewFile').evaluate(node => document.activeElement === node));
      await page.keyboard.press('Enter');
      const report = panel.locator('.reportTitle');
      await report.waitFor();
      await page.waitForFunction(() => document.activeElement?.classList.contains('reportTitle'));
      assert.equal(await source.count({ status: 'draft' }), before);
      assert.equal(await panel.locator('tbody tr').count(), 3);
      assert.equal(await panel.locator('bdi.fileName').getAttribute('dir'), 'ltr');
      const cells = panel.locator('thead th');
      assert.equal((await cells.first().boundingBox()).x > (await cells.last().boundingBox()).x, rtl);
      assert.doesNotMatch(await panel.innerText(), /PRIVATE/);
      const screen = local ? 'viewer-import' : 'vocabulary-import';
      await auditScreen(page, screen, locale);
      await page.screenshot({ path: fileURLToPath(new URL(screen + '-' + locale + '.png', output)),
        animations: 'disabled', fullPage: true });
      for (let i = 0; i < 3; i++) await page.keyboard.press('Tab');
      await page.keyboard.press('Space');
      assert.equal(await panel.locator('tbody tr').count(), 2);
      await panel.locator('.filtersImport button').first().press('Space');
      const create = panel.getByRole('button', { name: rtl ? /إنشاء المسودات/ : /Create drafts/ });
      await create.press('Enter');
      await panel.locator('.creationResult').waitFor();
      assert.equal(await create.count(), 0);
      assert.equal(await source.count({ status: 'draft' }), before + 1);
      assert.equal(await source.count({ status: 'published' }), published);
      const record = await source.findFirst({ status: 'draft', filters: { label }, populate: { terms: true } });
      assert.deepEqual(record.terms.map(t => t.text), words);
      await panel.locator('input[type=file]').setInputFiles({ name: 'invalid.csv', mimeType: 'text/csv', buffer: Buffer.from('bad') });
      await panel.locator('.previewFile').press('Enter');
      await panel.getByRole('alert').waitFor();
      assert.equal(await panel.locator('tbody').count(), 0);
      assert.equal(await source.count({ status: 'draft' }), before + 1);
      console.log(locale, 'Vocabulary import keyboard, direction, conflict review, draft-only creation and errors passed');
    } finally { await page.close(); }
  }
}
