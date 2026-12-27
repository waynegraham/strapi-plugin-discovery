import assert from 'node:assert/strict';
import { auditScreen } from './acceptance/accessibility.mjs';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';

export async function verifyHealth(origin, operator, viewer, documentId) {
  const browser = await chromium.launch();
  try {
    for (const [token, locale] of [[viewer, 'en'], [operator, 'en'], [operator, 'ar']]) {
      const page = await browser.newPage({ viewport: { width: 1500, height: 1110 } });
      page.setDefaultTimeout(15000);
      const calls = [];
      await page.route('**/*', route => {
        const url = new URL(route.request().url());
        calls.push(url.pathname);
        return url.origin === origin ? route.continue() : route.abort();
      });
      await page.addInitScript(({ token, locale }) => {
        localStorage.setItem('jwtToken', JSON.stringify(token));
        localStorage.setItem('isLoggedIn', 'true');
        localStorage.setItem('strapi-admin-language', locale);
      }, { token, locale });
      await page.goto(origin + '/admin/plugins/discovery?view=health');
      const panel = page.locator('.health');
      await panel.locator('.traffic table').waitFor();
      if (token === viewer) {
        assert.equal(await panel.locator('button').count(), 1);
        assert.ok(!calls.includes('/discovery/operations/recovery'));
        assert.ok(!(await panel.innerText()).includes(documentId));
      } else {
        const retry = panel.locator('.quarantine button');
        await retry.waitFor();
        const code = panel.locator('.quarantine bdi[dir=ltr]');
        assert.ok((await code.innerText()).includes(documentId));
        const cards = panel.locator('.healthGrid article');
        assert.equal((await cards.first().boundingBox()).x > (await cards.last().boundingBox()).x, locale === 'ar');
        assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth));
        await auditScreen(page, 'health', locale);
        const refresh = panel.locator('.hero button').first();
        await refresh.press('Tab');
        assert.ok(await panel.locator('.repair').evaluate(el => el === document.activeElement));
        await page.keyboard.press('Tab');
        assert.ok(await retry.evaluate(el => el === document.activeElement));
        await page.mouse.move(12, 1000);
        await page.screenshot({ path: fileURLToPath(new URL('../test-results/health-' + locale + '.png', import.meta.url)),
          animations: 'disabled' });
        if (locale === 'ar') {
          const response = page.waitForResponse(origin + '/discovery/operations/retry');
          await page.keyboard.press('Enter');
          assert.equal((await response).status(), 200);
          await panel.locator('.history').getByText(documentId, { exact: false }).first().waitFor();
          assert.equal(await retry.count(), 0);
          assert.ok(await panel.locator('.feedback').evaluate(el => el === document.activeElement));
          const input = panel.locator('.builds input');
          await input.fill('g23');
          await input.press('Tab');
          const staged = page.waitForResponse(origin + '/discovery/operations/rebuild');
          await page.keyboard.press('Enter');
          assert.equal((await staged).status(), 200);
          await panel.locator('.builds bdi').filter({ hasText: 'g23' }).waitFor();
          await page.setViewportSize({ width: 1500, height: 1900 });
          await panel.locator('.history .row').first().getByText(/g23/).waitFor();
          await panel.screenshot({ path: fileURLToPath(new URL('../test-results/health-recovery-ar.png', import.meta.url)),
            animations: 'disabled' });
        }
      }
      await page.close();
    }
    console.log('D23 viewer isolation, English and Arabic layout, Tab, Enter, focus return and audit passed');
  } finally { await browser.close(); }
}
