import { checkDot } from './indicators-browser.mjs';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { login } from './access.mjs';
import { auditScreen } from './acceptance/accessibility.mjs';

const output = new URL('../test-results/', import.meta.url);
const path = name => fileURLToPath(new URL(name + '.png', output));

async function open(browser, origin, token, locale) {
  const page = await browser.newPage({ viewport: { width: 1400, height: 980 } });
  page.setDefaultTimeout(12000);
  await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await page.addInitScript(({ token, locale }) => {
    localStorage.setItem('jwtToken', JSON.stringify(token));
    localStorage.setItem('isLoggedIn', 'true');
    localStorage.setItem('strapi-admin-language', locale);
  }, { token, locale });
  return page;
}

export async function verifyInitialSetup(origin, token) {
  await mkdir(output, { recursive: true });
  const browser = await chromium.launch();
  const page = await open(browser, origin, token, 'en');
  try {
    await page.goto(origin + '/admin/settings/discovery');
    const setup = page.locator('.setup');
    await setup.locator('.probe').press('Enter');
    await setup.locator('[data-state=empty]').waitFor();
    const input = setup.locator('input');
    const create = setup.getByRole('button', { name: 'Initialize catalog' });
    await input.fill('discovery-wrong');
    assert.ok(await create.isDisabled());
    await input.fill(await setup.locator('.prefix').innerText());
    await input.press('Tab');
    assert.ok(await create.evaluate(el => el === document.activeElement));
    await page.keyboard.press('Enter');
    await setup.locator('[data-state=ready]').waitFor();
    assert.equal(await input.count(), 0);
    await setup.screenshot({ path: path('setup-initial'), animations: 'disabled' });
  } catch (error) {
    await page.screenshot({ path: path('setup-failure') });
    throw error;
  } finally { await browser.close(); }
}

export async function verifySetup(browser, origin, app) {
  const role = await app.admin.services.role.create({ name: 'Setup operator' });
  await app.admin.services.role.assignPermissions(role.id,
    ['view', 'operate'].map(key => ({ action: 'plugin::discovery.' + key })));
  for (const locale of ['en', 'ar']) {
    const page = await open(browser, origin, await login(app, origin, role), locale);
    try {
      await page.goto(origin + '/admin/plugins/discovery');
      await page.locator('.connection a[href$="/settings/discovery"]').press('Enter');
      await page.waitForURL(origin + '/admin/settings/discovery');
      const setup = page.locator('.setup');
      const select = setup.locator('select');
      const probe = setup.locator('.probe');
      await select.press('Tab');
      assert.ok(await probe.evaluate(el => el === document.activeElement));
      await page.keyboard.press('Enter');
      await setup.locator('[data-state=synchronized]').waitFor();
      assert.equal(await select.getAttribute('dir'), 'ltr');
      assert.equal(await setup.locator('dd.connected').count(), 2);
      for (const access of await setup.locator('dd.connected').all()) await checkDot(access, 'green');
      await checkDot(setup.locator('.controls span'), 'green');
      assert.equal(await setup.locator('input').count(), 0);
      assert.equal(await setup.getAttribute('dir'), locale === 'ar' ? 'rtl' : 'ltr');
      const fields = setup.locator('dl div');
      assert.equal((await fields.first().boundingBox()).x > (await fields.last().boundingBox()).x, locale === 'ar');
      assert.doesNotMatch(await setup.innerText(), /127\.0\.0\.1|https?:|password|undefined|discovery\./i);
      await probe.focus();
      await auditScreen(page, 'setup', locale);
      await setup.screenshot({ path: path('setup-' + locale), animations: 'disabled' });
      await page.route('**/discovery/setup/check', route => route.fulfill({ json: {
        read: 'unconfigured', indexing: 'unavailable', version: null, compatible: false, state: 'unavailable',
      } }), { times: 1 });
      await probe.press('Enter');
      await checkDot(setup.locator('dd.unconfigured'), 'amber');
      await checkDot(setup.locator('dd.unavailable'), 'red');
      await checkDot(setup.locator('.controls span'), 'red');
      await setup.locator('a[href*="view=health"]').press('Enter');
      await page.locator('.health .totals').waitFor();
    } catch (error) {
      await page.screenshot({ path: path('setup-failure') });
      throw error;
    } finally { await page.close(); }
  }
  console.log('Setup keyboard confirmation, bilingual operator checks, RTL and Health handoff passed');
}
