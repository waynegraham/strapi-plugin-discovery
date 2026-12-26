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
        const main = page.locator('main [lang="' + locale + '"]');
        assert.equal(await main.getAttribute('dir'), locale === 'ar' ? 'rtl' : 'ltr');
        assert.equal(await main.locator('bdi[dir=ltr]').textContent(), 'OpenSearch');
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
        console.log(locale, 'passed direction, isolated code, Tab and Enter');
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
