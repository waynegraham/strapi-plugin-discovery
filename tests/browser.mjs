import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { login } from './access.mjs';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

export async function verifyEditor(origin, token) {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 830 } });
    page.setDefaultTimeout(15000);
    await page.route('**/*', route => new URL(route.request().url()).origin === origin
      ? route.continue() : route.abort());
    await page.addInitScript(token => {
      localStorage.setItem('jwtToken', JSON.stringify(token));
      localStorage.setItem('isLoggedIn', 'true');
      localStorage.setItem('strapi-admin-language', 'en');
    }, token);
    const config = async () => (await fetch(origin + '/api/discovery/config')).json();
    const original = await config();
    await page.goto(origin + '/admin/plugins/discovery?view=fields');
    const editor = page.locator('.editor');
    await editor.locator('.exampleGroup').first().waitFor();
    const commit = editor.locator('.persist');
    assert.equal(await commit.isDisabled(), true);
    await editor.locator('input[lang=en]').fill('Museum');
    await editor.locator('.sort button').last().press('Enter');
    await editor.locator('.exampleGroup strong').filter({ hasText: 'Museum' }).waitFor();
    await commit.click();
    const link = editor.locator('.notice a');
    await link.waitFor();
    const id = await link.textContent();
    assert.match(id, /^[0-9a-f-]{36}$/);
    await link.click();
    await page.waitForURL('**&draft=' + id);
    await editor.locator('.exampleGroup strong').filter({ hasText: 'Museum' }).waitFor();
    await editor.getByRole('button', { name: 'Submit for review' }).click();
    await editor.getByRole('button', { name: 'Submitted for review' }).waitFor();
    assert.deepEqual(await config(), original);
    console.log('D12 live save, reopen, submit and public configuration isolation passed');
    await page.locator('.sections button').nth(1).press('Enter');
    const inspect = page.locator('.inspector');
    const analyze = inspect.locator('.search button');
    await analyze.press('Enter');
    const stems = inspect.locator('[data-kind=stemmed] .token');
    await stems.nth(1).waitFor();
    assert.equal(await stems.nth(1).textContent(), 'كتب');
    await inspect.locator('textarea[lang=ar]').fill('الكتب');
    assert.equal(await analyze.isDisabled(), true);
    assert.equal(await stems.count(), 0);
    await inspect.locator('.apply').press('Enter');
    await inspect.locator('.notice a').waitFor();
    assert.equal(await analyze.isDisabled(), true);
    await inspect.locator('.notice a').click();
    await inspect.getByRole('button', { name: 'Submit for review' }).press('Enter');
    await inspect.getByRole('button', { name: 'Build preview index' }).press('Enter');
    await inspect.locator('.search button:enabled').waitFor();
    await analyze.press('Enter');
    await stems.nth(1).waitFor();
    assert.equal(await stems.nth(1).textContent(), 'الكتب');
    assert.deepEqual(await config(), original);
    console.log('D13 live draft, preview block, submission, generation build and protected Arabic preview passed');
    await page.locator('.sections button').nth(2).press('Enter');
    const vocab = page.locator('.vocabulary');
    await vocab.locator('.import').press('Enter');
    await vocab.getByText(/Published groups loaded/).waitFor();
    await vocab.locator('.sources button.link').press('Enter');
    await vocab.locator('[name=relationship]').selectOption('historical');
    await vocab.locator('[name=from]').fill('Old museum');
    await vocab.locator('[name=to]').fill('i1');
    assert.equal(await vocab.locator('[name=direction]').isDisabled(), true);
    await vocab.getByRole('switch').press('Space');
    await vocab.locator('form input').fill('Old museum');
    await vocab.locator('form input').press('Enter');
    await vocab.getByRole('alert').waitFor();
    assert.match(await vocab.getByRole('alert').innerText(), /historical rules need a note/);
    await vocab.locator('[name=note]').fill('Approved museum name');
    assert.equal(await vocab.getByRole('switch').isChecked(), false);
    await vocab.getByRole('switch').press('Space');
    await vocab.locator('form input').press('Enter');
    await vocab.locator('.addition').waitFor();
    assert.equal(await vocab.locator('.addition .row bdi').first().textContent(), 'i1');
    await vocab.locator('.persist').press('Enter');
    await vocab.locator('.notice a').click();
    await vocab.getByRole('button', { name: 'Submit for review' }).press('Enter');
    await vocab.getByRole('button', { name: 'Submitted for review' }).waitFor();
    assert.equal(await vocab.locator('[name=from]').inputValue(), 'Old museum');
    assert.deepEqual(await config(), original);
    console.log('D14 import, scoped historical rule, validation, draft reopen, submit and public isolation passed');
  } finally { await browser.close(); }
}

export async function verifyOverview(origin, token, app) {
  // Each locale exercises a complete editing session with its own admin quota.
  const role = await app.db.query('admin::role').findOne({ where: { code: 'strapi-super-admin' } });
  const arabicToken = await login(app, origin, role);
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
      }, { token: locale === 'ar' ? arabicToken : token, locale });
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
        await main.locator('.sections button').nth(1).press('Enter');
        const inspector = main.locator('.inspector');
        const input = inspector.locator('.search input');
        const languages = inspector.locator('.hero .languages button');
        await languages.last().focus();
        await page.keyboard.press('Tab');
        assert.ok(await input.evaluate(el => el === document.activeElement));
        await page.keyboard.press('Enter');
        const original = inspector.locator('[data-kind=exact] .token');
        await original.waitFor();
        assert.equal(await original.textContent(), await input.inputValue());
        assert.deepEqual(await inspector.locator('[data-kind=normalized] .token').allTextContents(),
          ['اوقاف', 'الكتب', 'علي', 'علي', '123']);
        assert.equal(await inspector.locator('.lane .code[dir=ltr]').count(), 3);
        assert.equal(await inspector.locator('textarea:disabled').count(), 2);
        assert.equal(await inspector.locator('.apply').count(), 0);
        const [first, second] = await Promise.all([languages.first().boundingBox(), languages.last().boundingBox()]);
        assert.equal(first.x > second.x, locale === 'ar');
        await page.mouse.move(10, 760);
        await page.locator('[role=tooltip]').first().waitFor({ state: 'hidden' });
        await page.screenshot({ path: fileURLToPath(new URL('languages-' + locale + '.png', output)), animations: 'disabled', fullPage: true });
        await languages.last().press('Space');
        await input.press('Enter');
        await inspector.locator('[data-kind=folded]').waitFor();
        assert.deepEqual(await inspector.locator('[data-kind=folded] .token').allTextContents(),
          ['books', 'musee', 'quran', 'مصحف']);
        console.log(locale, 'D13 keyboard navigation, RTL order, isolated field paths, Arabic and English tokens passed');
        await page.setViewportSize({ width: 1280, height: 980 });
        await main.locator('.sections button').nth(2).press('Enter');
        const vocab = main.locator('.vocabulary');
        await vocab.locator('.sources button.link').press('Enter');
        const from = vocab.locator('[name=from]');
        const to = vocab.locator('[name=to]');
        const [source, target] = locale === 'ar' ? ['ورقة', 'Folio'] : ['Folio', 'ورقة'];
        await from.fill(source);
        await page.keyboard.press('Tab');
        assert.equal(await to.evaluate(el => document.activeElement === el), true);
        await to.fill(target);
        await vocab.locator('[name=direction]').selectOption('both');
        await vocab.locator('[name=note]').fill(locale === 'ar' ? 'وصف المخطوطات' : 'Manuscript descriptions');
        await vocab.getByRole('switch').press('Space');
        assert.ok((await vocab.getByRole('switch').boundingBox()).width <= 40);
        const query = vocab.locator('form input');
        await query.fill(source);
        await query.press('Enter');
        await vocab.locator('.addition').waitFor();
        assert.equal(await vocab.locator('.addition .row bdi').first().textContent(), target);
        assert.equal(await vocab.locator('.addition .code').getAttribute('dir'), 'ltr');
        assert.equal(await vocab.locator('.persist,.import').count(), 0);
        assert.equal((await from.boundingBox()).x > (await query.boundingBox()).x, locale === 'ar');
        await page.mouse.move(10, 760);
        await page.locator('[role=tooltip]').first().waitFor({ state: 'hidden' });
        await page.screenshot({ path: fileURLToPath(new URL('vocabulary-' + locale + '.png', output)), animations: 'disabled', fullPage: true });
        await query.fill(target);
        await query.press('Enter');
        await vocab.locator('.addition').waitFor();
        assert.equal(await vocab.locator('.addition .row bdi').first().textContent(), source);
        await page.setViewportSize({ width: 1280, height: 800 });
        await vocab.locator('.remove').press('Enter');
        assert.equal(await vocab.locator('.addition').count(), 0);
        console.log(locale, 'D14 Tab, Space, Enter, bilingual expansion, RTL ordering, isolated weight and removal passed');
        await main.locator('.sections button').last().focus();
        await page.keyboard.press('Enter');
        const editor = main.locator('.editor');
        await editor.locator('.exampleGroup').first().waitFor();
        assert.equal(await editor.locator('.persist').count(), 0);
        assert.equal(await editor.locator('.binding bdi').first().getAttribute('dir'), 'ltr');
        const displayed = editor.locator('.exampleGroup strong');
        const labels = await displayed.allTextContents();
        assert.equal(labels.length, 5);
        const picks = editor.locator('.pick');
        assert.equal(await picks.count(), 7);
        await picks.first().focus();
        await page.keyboard.press('Tab');
        await page.keyboard.press('Enter');
        assert.equal(await picks.nth(1).getAttribute('aria-pressed'), 'true');
        await editor.locator('.sort button').first().press('Enter');
        await displayed.first().waitFor();
        assert.deepEqual((await displayed.allTextContents()).slice(0, 2), [labels[1], labels[0]]);
        const caption = locale === 'ar' ? 'موضوع العمل' : 'Work theme';
        await editor.locator('input[lang=' + locale + ']').fill(caption);
        await editor.locator('input[type=number]').fill('2');
        await displayed.filter({ hasText: caption }).first().waitFor();
        assert.equal(await editor.locator('.choices').first().locator('div').count(), 2);
        await page.mouse.move(10, 760);
        await page.locator('[role=tooltip]').first().waitFor({ state: 'hidden' });
        await page.screenshot({ path: fileURLToPath(new URL('fields-' + locale + '.png', output)), animations: 'disabled' });
        await editor.getByRole('switch').press('Space');
        await displayed.first().waitFor();
        assert.equal(await displayed.count(), 4);
        await picks.last().click();
        await editor.locator('.years input').first().fill('1490');
        await editor.locator('.years input').last().fill('1450');
        await editor.getByRole('alert').waitFor();
        await editor.locator('.years input').last().fill('1550');
        await editor.locator('.extent').waitFor();
        assert.deepEqual(await editor.locator('.extent bdi').allTextContents(), ['1490', '1550']);
        await editor.locator('.reset').click();
        await displayed.first().waitFor();
        assert.deepEqual(await displayed.allTextContents(), labels);
        console.log(locale, 'D12 keyboard order, labels, visibility, limits, range validation and reset passed');
        await main.locator('.sections button').first().click();
        await main.locator('.record').first().waitFor();
        await submit('MS-1200');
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
