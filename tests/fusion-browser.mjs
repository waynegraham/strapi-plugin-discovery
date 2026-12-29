import { chooseMode } from './select-mode.mjs';
import { verifyRankedEdits } from './playground-browser.mjs';
import assert from 'node:assert/strict';
import { auditScreen } from './acceptance/accessibility.mjs';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';

export async function verifyFusion(origin, token, provider) {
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
      await page.goto(origin + '/admin/plugins/discovery?view=profiles');
      const profile = page.locator('.profiles');
      await profile.locator('[name=preset]').selectOption('custom');
      await profile.locator('[name=semantic]').fill('0.3');
      await profile.getByRole('alert').waitFor();
      assert.equal(await profile.locator('.search button').isDisabled(), true);
      await profile.locator('[name=lexical]').fill('0.7');
      await profile.getByRole('alert').waitFor({ state: 'hidden' });
      await profile.locator('[name=preset]').selectOption('balanced');
      await profile.locator('.rankingSettings .helpTrigger').press('Enter');
      const dialog = page.getByRole('dialog');
      await dialog.getByRole('heading', { name: locale === 'ar' ? 'إعداد الدمج' : 'Fusion preset' }).waitFor();
      await dialog.locator('button:focus').waitFor();
      await dialog.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)));
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'detached' });
      console.log(locale, 'D15 Hybrid preset controls, validation and help passed');
      await page.goto(origin + '/admin/plugins/discovery?view=lab');
      const lab = page.locator('.lab');
      const query = lab.locator('.search input');
      await lab.locator('.retrieval').waitFor();
      await query.fill(locale === 'ar' ? 'مصحف' : 'Gilded');
      await query.press('Tab');
      await page.keyboard.press('Tab');
      const mode = lab.locator('.retrieval');
      assert.ok(await mode.evaluate(el => el === document.activeElement));
      await chooseMode(mode, 'hybrid');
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
      await auditScreen(page, 'fusion', locale);
      await page.screenshot({ path: fileURLToPath(new URL('../test-results/fusion-' + locale + '.png', import.meta.url)),
        animations: 'disabled' });
      await lab.locator('.hideRanks input').press('Space');
      await lab.locator('.pool').waitFor();
      assert.equal(await lab.locator('.contributions').count(), 0);
      // An enabled model can fail after the reviewer has selected a mode.
      const original = provider.query;
      try {
        provider.query = async () => { throw new Error('PRIVATE timeout'); };
        await lab.locator('.search button').press('Enter');
        await lab.locator('.notice[role=status]').waitFor();
        await lab.locator('.actions .reset').last().press('Enter');
        await lab.locator('.baseline .fallback').filter({ hasText: '1 / 1' }).waitFor();
        await chooseMode(mode, 'semantic');
        const unavailable = page.waitForResponse(origin + '/discovery/lab/compare');
        await lab.locator('.search button').press('Enter');
        assert.equal((await unavailable).status(), 503);
        await lab.locator('.warning[role=alert]').waitFor();
        assert.equal(await lab.locator('.lanes').count(), 0);
      } finally { provider.query = original; }
      console.log(locale, 'D20 Hybrid fallback, evaluation warning and Semantic outage passed');
      await page.locator('.sections a').first().press('Enter');
      const selector = page.locator('.profileSelect');
      await selector.waitFor();
      const input = page.locator('input[type=search]');
      await input.fill(locale === 'ar' ? 'لوحة' : 'panel');
      await input.press('Tab');
      assert.ok(await selector.evaluate(el => el === document.activeElement));
      await chooseMode(selector, 'hybrid');
      assert.equal(await selector.inputValue(), 'hybrid');
      await selector.press('Tab');
      await page.keyboard.press('Enter');
      const banner = page.locator('.candidateScope');
      await banner.waitFor();
      assert.match(await banner.innerText(), locale === 'ar' ? /المرشحات/ : /ranked candidates/);
      const matches = page.locator('.matches');
      await matches.locator('.pager').waitFor();
      const counts = await page.locator('.options small').allTextContents();
      const labels = matches.locator('.record .code[dir=ltr]');
      const first = await labels.allTextContents();
      assert.equal(first.length, 10);
      assert.ok(first.some(code => code.startsWith('PAGE-')));
      const filters = await page.locator('.filters').boundingBox();
      assert.equal(filters.x > (await matches.boundingBox()).x, locale === 'ar');
      await auditScreen(page, 'paging', locale);
      await page.screenshot({ path: fileURLToPath(new URL('../test-results/paging-' + locale + '.png', import.meta.url)),
        animations: 'disabled' });
      await matches.locator('.pager button').last().press('Enter');
      await banner.filter({ hasText: locale === 'ar' ? 'نهاية' : 'End of ranked' }).waitFor();
      // Paging moves focus on the next animation frame, including on a
      // rejected continuation. Let that finish before pressing another key.
      const heading = matches.locator('.toolbar h3:focus');
      await heading.waitFor();
      const second = await labels.allTextContents();
      assert.ok(second.length && second.every(code => !first.includes(code)));
      assert.deepEqual(await page.locator('.options small').allTextContents(), counts);
      await matches.locator('.pager button').first().press('Enter');
      await matches.locator('.record').nth(9).waitFor();
      await heading.waitFor();
      assert.deepEqual(await labels.allTextContents(), first);
      // Submit a real continuation with a mismatched page size.
      await page.route('**/discovery/preview', route => route.continue({
        postData: JSON.stringify({ ...route.request().postDataJSON(), pageSize: 9 }),
      }), { times: 1 });
      await matches.locator('.pager button').last().press('Enter');
      const alert = matches.getByRole('alert');
      await alert.waitFor();
      await heading.waitFor();
      assert.match(await alert.innerText(), locale === 'ar' ? /الصفحة الأولى/ : /first page/);
      assert.equal(await labels.count(), 0);
      const restarted = page.waitForRequest(origin + '/discovery/preview');
      await alert.getByRole('button').press('Enter');
      const body = (await restarted).postDataJSON();
      assert.equal(body.page, 1);
      assert.equal(body.snapshot, undefined);
      assert.equal(body.profile, 'hybrid');
      await matches.locator('.record').nth(9).waitFor();
      await verifyRankedEdits(page, locale, origin);
      console.log(locale, 'D21 keyboard paging, count labels, RTL order, isolated codes, focus and restart passed');
      await page.close();
      console.log(locale, 'D20 keyboard mode, contributions, rank hiding, RTL order and isolated codes passed');
    }
  } finally { await browser.close(); }
}
