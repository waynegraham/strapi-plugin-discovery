import { checkDot, checkHelp } from './indicators-browser.mjs';
import assert from 'node:assert/strict';
import { keepEditing } from './navigation-browser.mjs';
import { auditScreen } from './acceptance/accessibility.mjs';
import { chromium } from 'playwright';
import { readFile } from 'node:fs/promises';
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
      const initial = page.waitForResponse(origin + '/discovery/health');
      await page.goto(origin + '/admin/plugins/discovery?view=health');
      const report = await (await initial).json();
      const panel = page.locator('.health');
      await panel.locator('.traffic table').waitFor();
      await page.locator('.connection a[aria-current=page][href*="view=health"]').waitFor();
      assert.equal(await page.locator('.connection a[href$="/settings/discovery"]').count(), token === viewer ? 0 : 1);
      assert.equal(await page.locator('.sections a').count(), token === viewer ? 3 : 7);
      const trends = panel.locator('.trends table');
      await trends.waitFor();
      assert.ok(await trends.locator('tbody th[scope=row]').count() > 0);
      assert.equal(await trends.evaluate(el => getComputedStyle(el).direction), locale === 'ar' ? 'rtl' : 'ltr');
      assert.ok(await panel.locator('.healthWarnings li').count() >= 3);
      await checkDot(panel.locator('.source'), 'green');
      await checkDot(panel.locator('.heartbeat').first(), 'red');
      await checkDot(panel.locator('.healthWarnings li[data-indicator=warning]').first(), 'amber');
      assert.doesNotMatch(await panel.innerText(), /discovery\.health|PRIVATE|undefined|NaN/);
      const download = page.waitForEvent('download');
      await panel.locator('.trends').getByRole('link').press('Enter');
      const file = await download;
      assert.equal(file.suggestedFilename(), 'discovery-traffic.json');
      const raw = await readFile(await file.path(), 'utf8');
      const metrics = JSON.parse(raw);
      assert.deepEqual(Object.keys(metrics).sort(), ['traffic', 'trends']);
      assert.ok(metrics.trends.length && metrics.traffic.length);
      assert.ok(!raw.includes(documentId));
      assert.doesNotMatch(raw, /PRIVATE|query|filter|https?:|127\.0\.0\.1|worker|audit|generation|actor|token/i);
      if (token === viewer) {
        assert.equal(await panel.locator('button:not(.helpTrigger)').count(), 1);
        assert.equal(await panel.locator('.helpTrigger').count(), 2);
        // Replay aggregate responses to cover recovery, lag and an unused embedding loop.
        for (const lag of [true, false]) {
          await page.route('**/discovery/health', route => route.fulfill({ json: {
            ...report, warnings: lag ? ['PublicationLag'] : [], embeddings: false,
            publication: { pending: lag ? 1 : 0, age: lag ? 90 : null, quarantined: 0 },
            vector: { pending: 0, age: null, quarantined: 0 },
            monitoring: { ...report.monitoring, workers: { publication: 3, vector: null } },
          } }), { times: 1 });
          await panel.locator('.refresh').press('Enter');
          if (lag) await panel.getByText(/Indexing is behind/).waitFor();
          else await panel.locator('.healthWarnings').waitFor({ state: 'detached' });
          await checkDot(panel.locator('.heartbeat').first(), lag ? 'amber' : 'green');
          await checkDot(panel.locator('.heartbeat').last(), 'slate');
        }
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
        await checkHelp(panel.locator('.hero .helpTrigger'), locale, 'health-help',
          locale === 'ar' ? 'قراءة تقرير الحالة' : 'Reading the health report');
        await checkHelp(panel.locator('.traffic .helpTrigger'), locale, 'traffic-help',
          locale === 'ar' ? 'فهم إحصاءات البحث' : 'Understanding search traffic');
        const refresh = panel.locator('.hero .refresh');
        await refresh.press('Tab');
        assert.ok(await panel.locator('.repair').evaluate(el => el === document.activeElement));
        await page.keyboard.press('Tab');
        assert.ok(await retry.evaluate(el => el === document.activeElement));
        await page.mouse.move(12, 1000);
        await page.screenshot({ path: fileURLToPath(new URL('../test-results/health-' + locale + '.png', import.meta.url)),
          animations: 'disabled' });
        // Strapi scrolls the main content in a fixed-height shell. Expand the
        // viewport to include every row in the operator evidence.
        await page.setViewportSize({ width: 1500, height: Math.ceil((await panel.boundingBox()).height) + 350 });
        await panel.screenshot({ path: fileURLToPath(new URL('../test-results/monitoring-' + locale + '.png', import.meta.url)),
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
          await keepEditing(page, locale, page.locator('.sections a').first());
          assert.equal(await input.inputValue(), 'g23');
          await input.press('Tab');
          const staged = page.waitForResponse(origin + '/discovery/operations/rebuild');
          await page.keyboard.press('Enter');
          assert.equal((await staged).status(), 200);
          await panel.locator('.builds bdi').filter({ hasText: 'g23' }).waitFor();
          await page.setViewportSize({ width: 1500, height: Math.ceil((await panel.boundingBox()).height) + 350 });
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
