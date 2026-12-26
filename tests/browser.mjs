import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

export async function verifyOverview(origin, token) {
  const output = new URL('../test-results/', import.meta.url);
  await mkdir(output, { recursive: true });
  const browser = await chromium.launch();
  try {
    for (const [locale, name, status, action] of [
      ['en', 'Discovery', 'Connected', 'Check again'],
      ['ar', 'الاكتشاف', 'متصل', 'إعادة التحقق'],
    ]) {
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      page.setDefaultTimeout(15000);
      await page.route('**/*', route => new URL(route.request().url()).origin === origin
        ? route.continue() : route.abort());
      await page.addInitScript(({ token, locale }) => {
        localStorage.setItem('jwtToken', JSON.stringify(token));
        localStorage.setItem('isLoggedIn', 'true');
        localStorage.setItem('strapi-admin-language', locale);
      }, { token, locale });
      await page.goto(origin + '/admin/plugins/discovery');
      const button = page.getByRole('button', { name: action, exact: true });
      try {
        await page.getByRole('heading', { level: 1, name, exact: true }).waitFor();
        await page.getByText(status, { exact: true }).waitFor();
        const main = page.locator('main > [lang="' + locale + '"]');
        assert.equal(await main.getAttribute('dir'), locale === 'ar' ? 'rtl' : 'ltr');
        assert.equal(await main.locator('header bdi[dir=ltr]').textContent(), 'OpenSearch');
        await main.locator('.record').first().waitFor();
        assert.equal(await main.locator('.record').count(), 10);
        await page.getByRole('link', { name, exact: true }).waitFor();
        await page.screenshot({ path: fileURLToPath(new URL(locale + '.png', output)), animations: 'disabled' });
        for (let i = 0; i < 40 && !(await button.evaluate(el => el === document.activeElement)); i++) {
          await page.keyboard.press('Tab');
        }
        assert.ok(await button.evaluate(el => el === document.activeElement), 'Tab reaches refresh');
        const request = page.waitForResponse(origin + '/discovery/status');
        await page.keyboard.press('Enter');
        assert.equal((await request).status(), 200);
        await page.getByText(status, { exact: true }).waitFor();
        await page.keyboard.press('Tab');
        const search = main.locator('input[type=search]');
        assert.ok(await search.evaluate(el => el === document.activeElement), 'Tab reaches search');
        const submit = async value => {
          await search.fill(value);
          const pending = page.waitForResponse(origin + '/discovery/preview');
          await search.press('Enter');
          await pending;
          await main.locator('[aria-busy=false]').waitFor();
        };
        await submit(locale === 'ar' ? 'مصحف' : 'manuscript');
        await main.locator('h4 mark').first().waitFor();
        // Wait for Strapi navigation tooltips from the Tab sequence to close.
        await page.locator('[role=tooltip]').first().waitFor({ state: 'hidden' });
        assert.equal(await main.locator('.score').count(), 5);
        assert.equal(await main.locator('.code').first().getAttribute('dir'), 'ltr');
        assert.match(await main.locator('h4 a').first().getAttribute('href'), /collection-types\/api::work.work\/sample/);
        await page.screenshot({ path: fileURLToPath(new URL('playground-' + locale + '.png', output)), animations: 'disabled' });
        await submit('MS-1200');
        assert.equal(await main.locator('.record').count(), 1);
        await submit('nonsense99999');
        await main.locator('.empty h3').waitFor();
        await submit('');
        await main.locator('.pager button').last().click();
        await page.waitForFunction(() => document.querySelectorAll('.record').length === 3);
        assert.equal(await main.locator('.rank').first().textContent(), new Intl.NumberFormat(locale).format(11));
        assert.equal(await main.locator('.record').count(), 3);
        await main.locator('input[type=checkbox]').first().check();
        await main.locator('.apply').click();
        await page.waitForFunction(() => document.querySelectorAll('.record').length === 7);
        await main.locator('.filters .link').click();
        await main.locator('.pager').waitFor();
        await page.route('**/discovery/preview', route => route.fulfill({ status: 503,
          json: { error: { code: 'missing_index' } } }), { times: 1 });
        await submit('MS-1200');
        await main.getByRole('alert').waitFor();
        assert.match(await main.getByRole('alert').innerText(), /platform:start/);
        await main.locator('.empty button').click();
        await main.locator('.record').first().waitFor();
        await main.locator('h4 a').first().click();
        await page.waitForURL('**/content-manager/collection-types/api::work.work/sample00**');
        await page.waitForFunction(() => Array.from(document.querySelectorAll('input')).some(el => el.value === 'MS-1200'));
        console.log(locale, 'passed Tab, Enter, highlights, RTL, isolated code, paging, filters, recovery and opening the Work');
      } catch (error) {
        await page.screenshot({ path: fileURLToPath(new URL('failure.png', output)) });
        throw error;
      }
      await page.close();
    }
  } finally {
    await browser.close();
  }
}
