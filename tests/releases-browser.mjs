import { checkDot, checkHelp } from './indicators-browser.mjs';
import { keepEditing } from './navigation-browser.mjs';
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { login } from './access.mjs';
import { auditScreen } from './acceptance/accessibility.mjs';

export async function verifyReleases(browser, origin, app) {
  const output = new URL('../test-results/', import.meta.url);
  await mkdir(output, { recursive: true });
  const sync = app.plugin('discovery').service('publicationSync');
  const base = await sync.release();
  const url = origin + '/admin/plugins/discovery?view=releases';
  const admin = await app.db.query('admin::role').findOne({ where: { code: 'strapi-super-admin' } });
  async function role(name, permission) {
    const result = await app.admin.services.role.create({ name });
    await app.admin.services.role.assignPermissions(result.id,
      ['view', permission].map(key => ({ action: 'plugin::discovery.' + key })));
    return result;
  }
  async function open(role, locale, address) {
    const page = await browser.newPage({ viewport: { width: 1480, height: 1120 } });
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin });
    page.setDefaultTimeout(15000);
    await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await page.addInitScript(({ token, locale }) => {
      localStorage.setItem('jwtToken', JSON.stringify(token));
      localStorage.setItem('isLoggedIn', 'true');
      if (!localStorage.getItem('strapi-admin-language')) localStorage.setItem('strapi-admin-language', locale);
    }, { token: await login(app, origin, role), locale });
    await page.goto(address);
    await page.locator('.releases .queue').waitFor();
    return page;
  }
  // Each author exercises four complete draft workflows. Keep the two
  // authors and the release reviewer within their own admin request quotas.
  const clipboard = page => page.evaluate(() => navigator.clipboard.readText());
  for (const locale of ['en', 'ar']) {
    const editor = await open(admin, locale, url);
    for (const view of ['fields', 'languages', 'profiles', 'vocabulary']) {
      await editor.goto(origin + '/admin/plugins/discovery?view=' + view);
      const form = editor.locator('.editor');
      await checkDot(form.locator('.source'), 'green');
      if (view === 'fields') await form.locator('input[lang=en]').fill('Holding institution');
      if (view === 'languages') await form.locator('textarea[lang=ar]').fill('الرسائل');
      if (view === 'profiles') await form.locator('[name=title]').fill('11');
      if (view === 'vocabulary') await form.locator('.import').press('Enter');
      await checkDot(form.locator('.source'), 'amber');
      await keepEditing(editor, locale, editor.locator('.sections a[href*="view=releases"]'));
      await form.locator(view === 'languages' ? '.apply:enabled' : '.persist:enabled').press('Enter');
      const notice = form.locator('.draftHandoff');
      const link = notice.locator('a');
      const draft = await link.textContent();
      assert.equal(await editor.locator('main > [lang]').getAttribute('lang'), locale);
      const address = origin + '/admin/plugins/discovery?view=' + view + '&draft=' + draft;
      assert.equal(editor.url(), address);
      const active = editor.locator('.sections a[aria-current=page]');
      assert.equal(await active.evaluate(link => link.href), address);
      await active.press('Enter');
      assert.equal(editor.url(), address);
      assert.equal(await link.locator('bdi').getAttribute('dir'), 'ltr');
      await link.press('Tab');
      assert.ok(await notice.locator('.copyLink').evaluate(el => el === document.activeElement));
      await editor.keyboard.press('Enter');
      await notice.locator('.copied:not(:empty)').waitFor();
      assert.equal(await clipboard(editor), address);
      await editor.keyboard.press('Tab');
      assert.ok(await notice.locator('.copyId').evaluate(el => el === document.activeElement));
      await editor.keyboard.press('Enter');
      await editor.waitForFunction(async id => await navigator.clipboard.readText() === id, draft);
      await notice.locator('.copyReview').press('Enter');
      await editor.waitForFunction(async link => await navigator.clipboard.readText() === link, url + '&draft=' + draft);
      await editor.goto(address);
      assert.equal(await link.textContent(), draft);
      await checkDot(form.locator('.source'), 'amber');
      if (view === 'languages') {
        await form.locator('.apply').press('Enter');
        await notice.locator('.requiresBuild').waitFor();
        await notice.screenshot({ path: fileURLToPath(new URL('handoff-' + locale + '.png', output)), animations: 'disabled' });
        await notice.locator('.reviewDraft').press('Enter');
        await editor.locator('.releases .stage input').waitFor();
        assert.equal(new URL(editor.url()).searchParams.get('draft'), draft);
        assert.equal(await editor.locator('.releases button.activate').count(), 0);
        if (locale === 'en') {
          await editor.locator('.stage input').fill('g2701');
          await editor.locator('.stage button').press('Enter');
          const step = editor.waitForResponse(origin + '/discovery/releases/step');
          await editor.locator('button.stage').press('Enter');
          assert.equal((await step).status(), 200);
          await editor.locator('.review .code').filter({ hasText: 'g2701' }).waitFor();
        }
      }
    }
    await editor.close();
  }
  const editor = await open(admin, 'en', url);
  const releases = editor.locator('.releases');
  const button = (name) => releases.getByRole('button', { name, exact: true });
  const download = editor.waitForEvent('download');
  await button('Export active settings').press('Enter');
  const config = JSON.parse(await readFile(await (await download).path(), 'utf8'));
  const portable = { ...base.config };
  delete portable.vocabulary;
  assert.deepEqual(config, portable);
  assert.doesNotMatch(JSON.stringify(config), /password|https?:\/\/|_index|credentials|token/i);
  const upload = async data => {
    const file = releases.locator('input[type=file]');
    await file.setInputFiles({ name: 'release.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) });
    await file.press('Tab');
    assert.ok(await button('Import as draft').evaluate(el => el === document.activeElement));
    await editor.keyboard.press('Enter');
  };
  await upload({ ...config, provider: 'unsupported' });
  await releases.getByRole('alert').waitFor();
  assert.equal((await sync.release()).epoch, base.epoch);
  await upload({ ...config, vocabulary: { rules: [], groups: [] } });
  await releases.getByRole('alert').filter({ hasText: /Vocabulary/ }).waitFor();
  assert.equal((await sync.release()).epoch, base.epoch);
  const length = base.config.snippetLength === 80 ? 81 : 80;
  await upload({ ...config, snippetLength: length });
  await button('Submit for review').waitFor();
  const id = new URL(editor.url()).searchParams.get('draft');
  assert.match(id, /^[0-9a-f-]{36}$/);
  const saved = await sync.revisions.read(id);
  assert.equal(saved.config.snippetLength, length);
  assert.deepEqual(saved.config.vocabulary, base.config.vocabulary);
  assert.equal(saved.submitted_at, null);
  await button('Submit for review').press('Enter');
  await releases.getByRole('heading', { name: 'Submitted for review' }).waitFor();
  assert.equal((await sync.release()).epoch, base.epoch);
  await button('Copy draft link').press('Enter');
  await releases.getByText('Draft link copied.', { exact: true }).waitFor();
  const link = await clipboard(editor);
  assert.equal(link, url + '&draft=' + id);
  await button('Copy draft ID').press('Enter');
  await releases.getByText('Draft ID copied.', { exact: true }).waitFor();
  assert.equal(await clipboard(editor), id);
  const reviewer = await open(await role('Release reviewer', 'judge'), 'en', link);
  const review = reviewer.locator('.releases');
  await review.getByRole('button', { name: 'Compare in Lab' }).waitFor();
  assert.equal(await review.locator('input[type=file],textarea,.stage,.submitDraft').count(), 0);
  await review.getByRole('button', { name: 'Compare in Lab' }).press('Enter');
  assert.equal(await reviewer.locator('.lab .uuid').inputValue(), id);
  await reviewer.locator('.lab .uuid').fill('');
  await reviewer.locator('.draftPicker select[name=revision]').selectOption(id);
  assert.equal(await reviewer.locator('.lab .uuid').inputValue(), id);
  await reviewer.locator('.lab .search input').fill('manuscript');
  const compared = reviewer.waitForResponse(origin + '/discovery/lab/compare');
  await reviewer.locator('.lab .search input').press('Enter');
  assert.equal((await (await compared).json()).revision, id);
  await reviewer.close();

  const publisher = await role('Release publisher', 'publish');
  for (const locale of ['en', 'ar']) {
    const page = await open(publisher, locale, url);
    const panel = page.locator('.releases');
    const entry = panel.locator('.queue button').filter({ hasText: id });
    await entry.press('Enter');
    await page.waitForURL(link);
    const reason = panel.locator('textarea');
    await reason.waitFor();
    assert.equal(await panel.locator('input[type=file],.stage,.submitDraft').count(), 0);
    const cells = panel.locator('tbody tr').first().locator('td');
    assert.equal(await cells.first().innerText(), String(base.config.snippetLength));
    assert.equal(await cells.last().innerText(), String(length));
    assert.equal((await cells.first().boundingBox()).x > (await cells.last().boundingBox()).x, locale === 'ar');
    assert.equal(await panel.locator('.review bdi[dir=ltr]').filter({ hasText: id }).count() > 0, true);
    const action = panel.locator('button.activate');
    assert.ok(await action.isDisabled());
    await reason.fill('    ');
    assert.ok(await action.isDisabled());
    await reason.fill(locale === 'ar' ? 'مراجعة طول المقتطفات' : 'Reviewed shorter excerpts');
    const text = await reason.inputValue();
    await checkDot(panel.locator('.source'), 'green');
    await checkDot(panel.locator('.review h3'), 'amber');
    await checkHelp(panel.locator('.hero .helpTrigger'), locale, 'releases-help',
      locale === 'ar' ? 'إدارة المسودات والإصدارات' : 'Managing drafts and releases');
    await checkHelp(panel.locator('.review .helpTrigger'), locale, 'review-help',
      locale === 'ar' ? 'مقارنة الإعدادات' : 'Comparing settings');
    await keepEditing(page, locale, panel.locator('.hero .reset').first());
    assert.equal(await reason.inputValue(), text);
    await reason.press('Tab');
    assert.ok(await action.evaluate(el => el === document.activeElement));
    assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth));
    await auditScreen(page, 'releases', locale);
    await panel.screenshot({ path: fileURLToPath(new URL('releases-' + locale + '.png', output)), animations: 'disabled' });
    if (locale === 'ar') {
      await page.keyboard.press('Enter');
      await panel.locator('.activeId').filter({ hasText: id }).waitFor();
      assert.equal((await sync.release()).revisionId, id);
      await panel.locator('button.reviewRollback').press('Enter');
      await panel.locator('.review').getByText(base.revisionId, { exact: true }).first().waitFor();
      await checkDot(panel.locator('.review h3'), 'amber');
      assert.equal(await reason.inputValue(), '');
      await reason.fill('استعادة الإعدادات السابقة');
      await reason.press('Tab');
      assert.ok(await panel.locator('button.rollback').evaluate(el => el === document.activeElement));
      await page.keyboard.press('Enter');
      await panel.locator('.activeId').filter({ hasText: base.revisionId }).waitFor();
      assert.equal((await sync.release()).epoch, base.epoch + 2);
    }
    await page.close();
  }
  // The same parent UUID after rollback still has a different epoch.
  await editor.goto(link);
  await releases.getByText(/This draft is out of date/).waitFor();
  await checkDot(releases.locator('.review h3'), 'red');
  assert.equal(await releases.locator('button.activate,.submitDraft,.stage').count(), 0);
  await editor.close();
  console.log('Releases import, submit, clipboard handoff, independent roles, keyboard activation, reversal and stale links passed');
}
