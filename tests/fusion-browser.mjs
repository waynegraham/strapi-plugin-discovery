import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';

export async function verifyFusion(origin, token) {
  const browser = await chromium.launch();
  try {
    for (const locale of ['en', 'ar']) {
      const page = await browser.newPage({ viewport: { width: 1500, height: 1110 } });
      page.setDefaultTimeout(15000);
      await page.route('**/*', route => new URL(route.request().url()).origin === origin
        ? route.continue() : route.abort());
      await page.addInitScript(({ token, locale }) => {
        localStorage.setItem('jwtToken', JSON.stringify(token));
        localStorage.setItem('isLoggedIn', 'true');
        localStorage.setItem('strapi-admin-language', locale);
      }, { token, locale });
      await page.goto(origin + '/admin/plugins/discovery?view=lab');
      const lab = page.locator('.lab');
      const query = lab.locator('.search input');
      await query.fill(locale === 'ar' ? 'مصحف' : 'Gilded');
      await query.press('Tab');
      await page.keyboard.press('Tab');
      const mode = lab.locator('.retrieval');
      assert.ok(await mode.evaluate(el => el === document.activeElement));
      await mode.press('ArrowDown');
      assert.equal(await mode.inputValue(), 'hybrid');
      await mode.press('Shift+Tab');
      await page.keyboard.press('Enter');
      const breakdown = lab.locator('.draft .contributions').first();
      await breakdown.waitFor();
      assert.equal(await breakdown.locator('div').count(), 2);
      assert.match(await breakdown.innerText(), /0\.6 \/ \(60 \+ 1\)/);
      assert.match(await breakdown.innerText(), /0\.4 \/ \(60 \+ \d+\)/);
      const lanes = lab.locator('.lanes > section');
      assert.equal((await lanes.first().boundingBox()).x > (await lanes.last().boundingBox()).x, locale === 'ar');
      assert.match(await lab.locator('.draft .record .code[dir=ltr]').first().textContent(), /^D18-/);
      await page.mouse.move(12, 1000);
      await page.screenshot({ path: fileURLToPath(new URL('../test-results/fusion-' + locale + '.png', import.meta.url)),
        animations: 'disabled' });
      await lab.locator('.hideRanks input').press('Space');
      await lab.locator('.pool').waitFor();
      assert.equal(await lab.locator('.contributions').count(), 0);
      await page.close();
      console.log(locale, 'D20 keyboard mode, contributions, rank hiding, RTL order and isolated codes passed');
    }
  } finally { await browser.close(); }
}
