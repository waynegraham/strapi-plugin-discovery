import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { login } from './access.mjs';
import { auditScreen } from './acceptance/accessibility.mjs';
import { withAuthorities } from './authority.mjs';

export async function verifyAuthority(browser, origin, app) {
  const output = new URL('../test-results/', import.meta.url);
  await mkdir(output, { recursive: true });
  const role = await app.db.query('admin::role').findOne({ where: { code: 'strapi-super-admin' } });
  await withAuthorities(app, async ({ pairs, label, works }) => {
    for (const locale of ['en', 'ar']) {
      const page = await browser.newPage({ viewport: { width: 1480, height: 1220 } });
      try {
        const rtl = locale === 'ar';
        const term = rtl ? 'المتحف القديم' : 'Old museum';
        page.setDefaultTimeout(15000);
        await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
        await page.addInitScript(({ token, locale }) => {
          localStorage.setItem('jwtToken', JSON.stringify(token));
          localStorage.setItem('isLoggedIn', 'true');
          localStorage.setItem('strapi-admin-language', locale);
        }, { token: await login(app, origin, role), locale });
        await page.goto(origin + '/admin/plugins/discovery?view=vocabulary');
        const editor = page.locator('.vocabulary');
        await editor.locator('.sources button.link').press('Enter');
        await editor.locator('[name=relationship]').selectOption(rtl ? 'historical' : 'alias');
        await editor.locator('[name=from]').fill(term);
        const picker = editor.locator('.authorityPicker');
        const input = picker.locator('[name=to]');
        const choices = picker.locator('button[data-authority]');
        const approve = editor.getByRole('switch');
        await input.fill('D28-1');
        await picker.locator('[aria-invalid=true]').waitFor();
        assert.equal(await approve.isDisabled(), true);
        assert.equal(await choices.count(), 0);
        await input.fill(label[locale]);
        await choices.nth(1).waitFor();
        const ids = pairs.map(row => row.documentId).sort();
        assert.deepEqual(await choices.locator('bdi[dir=ltr]').allTextContents(), ids);
        assert.deepEqual(await choices.locator('bdi[lang=' + locale + ']').allTextContents(), [label[locale], label[locale]]);
        assert.equal(await picker.evaluate(el => getComputedStyle(el).direction), rtl ? 'rtl' : 'ltr');
        assert.equal((await input.boundingBox()).x > (await editor.locator('.sample').boundingBox()).x, rtl);
        await input.press('Tab');
        assert.ok(await choices.first().evaluate(el => el === document.activeElement));
        await page.keyboard.press('Tab');
        assert.ok(await choices.last().evaluate(el => el === document.activeElement));
        await auditScreen(page, 'authority', locale);
        const capture = name => editor.screenshot({ path: fileURLToPath(new URL(name + '-' + locale + '.png', output)),
          animations: 'disabled' });
        await capture('authority');
        await page.keyboard.press('Enter');
        await picker.locator('[data-selected]').waitFor();
        assert.equal(await input.inputValue(), ids[1]);
        assert.equal(await input.getAttribute('dir'), 'ltr');
        assert.match(await picker.innerText(), new RegExp(label[locale]));
        if (rtl) await editor.locator('[name=note]').fill('اسم سابق للمتحف');
        await approve.press('Space');
        const query = editor.locator('.sample form input');
        await query.fill(term);
        await query.press('Enter');
        assert.equal(await editor.locator('.addition .row bdi').first().textContent(), ids[1]);
        await capture('authority-selected');
        await editor.locator('[name=scope]').selectOption('theme');
        assert.equal(await input.inputValue(), '');
        assert.equal(await approve.isChecked(), false);
        assert.equal(await editor.locator('.addition').count(), 0);
        await input.fill(ids[1]);
        await picker.locator('[aria-invalid=true]').waitFor();
        assert.doesNotMatch(await picker.innerText(), /PRIVATE|Museum of Glass|متحف الزجاج/);
        if (rtl) {
          // Withdraw the final selected Work between the lookup and preview.
          await editor.locator('[name=scope]').selectOption('institution');
          await input.fill(ids[1]);
          await picker.locator('[data-selected]').waitFor();
          await works.unpublish({ documentId: pairs.find(row => row.documentId === ids[1]).work });
          await query.press('Enter');
          await editor.locator('.notice[role=alert]').waitFor();
          await picker.locator('[aria-invalid=true]').waitFor();
          assert.doesNotMatch(await picker.innerText(), /Museum of Glass|متحف الزجاج/);
          await input.fill(label.ar);
          assert.ok(await input.evaluate(el => el === document.activeElement));
          await choices.first().waitFor();
          assert.deepEqual(await choices.locator('bdi[dir=ltr]').allTextContents(), [ids[0]]);
        }
        console.log(locale, 'D28 keyboard disambiguation, approval, expansion, ID direction and scope reset passed');
      } finally {
        await page.close();
      }
    }
  });
}
