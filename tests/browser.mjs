import { checkDot } from './indicators-browser.mjs';
import { verifyKeywordEdits } from './playground-browser.mjs';
import { confirmDiscard, keepEditing, verifyLeavingFields, verifyNavigation } from './navigation-browser.mjs';
import { verifyAuthority } from './authority-browser.mjs';
import { verifyReleases } from './releases-browser.mjs';
import { verifySetup } from './setup-browser.mjs';
import { verifyProfileHelp } from './profile-browser.mjs';
import { verifyVocabularyImport } from './vocabulary-import-browser.mjs';
import { verifyLabGuidance, verifyLabGrades } from './lab-browser.mjs';
import { verifyFieldHelp, verifyFieldList, verifyFieldSources } from './fields-browser.mjs';
import assert from 'node:assert/strict';
import { auditScreen } from './acceptance/accessibility.mjs';
import { chromium } from 'playwright';
import { login } from './access.mjs';
import { mkdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

async function verifyRuleHelp(page, locale, output) {
  const rtl = locale === 'ar';
  const help = page.locator('.vocabulary .sources').getByRole('button', { name: rtl ? 'مساعدة' : 'Help' });
  const dialog = page.getByRole('dialog', { name: rtl ? 'قواعد توسيع البحث' : 'Search expansion rules' });
  const close = dialog.getByRole('button', { name: rtl ? 'إغلاق' : 'Close', exact: true });
  const focused = page.locator(':focus');
  assert.equal(await help.getAttribute('aria-controls'), null);
  await help.press('Enter');
  await dialog.waitFor();
  assert.equal(await page.locator('.sources .helpTrigger').getAttribute('aria-controls'), await dialog.getAttribute('id'));
  assert.equal(await dialog.getAttribute('aria-describedby'), null, 'Read the headings and examples as structured content');
  assert.equal(await dialog.getAttribute('lang'), locale);
  assert.equal(await dialog.getAttribute('dir'), rtl ? 'rtl' : 'ltr');
  assert.match(await dialog.innerText(), rtl ? /مجموعات مصطلحات البحث/ : /Search Term Groups/);
  assert.doesNotMatch(await dialog.innerText(), /Manage term groups|إدارة مجموعات المصطلحات/);
  assert.deepEqual(await dialog.locator('dt').allTextContents(), rtl
    ? ['مكافئ', 'مرتبط', 'اسم بديل لجهة', 'اسم تاريخي']
    : ['Equivalent', 'Related', 'Authority alias', 'Historical name']);
  assert.equal(await dialog.locator('bdi[dir=ltr]').first().textContent(), 'Mecca');
  await close.and(focused).waitFor();
  assert.equal((await close.boundingBox()).x < (await dialog.locator('h2').boundingBox()).x, rtl);
  for (const key of ['Shift+Tab', 'Tab']) {
    await page.keyboard.press(key);
    assert.ok(await dialog.evaluate(el => el.contains(document.activeElement)));
  }
  await auditScreen(page, 'rule-help', locale, dialog);
  await page.screenshot({ path: fileURLToPath(new URL('rule-help-' + locale + '.png', output)), animations: 'disabled' });
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  await help.and(focused).waitFor();
  assert.equal(await help.getAttribute('aria-controls'), null);
  const size = page.viewportSize();
  await help.press('Space');
  await dialog.waitFor();
  await page.setViewportSize({ width: 390, height: 480 });
  await close.and(focused).waitFor();
  assert.ok(await dialog.evaluate(el => el.offsetWidth <= innerWidth && el.offsetHeight <= innerHeight));
  await page.keyboard.press('Tab');
  await page.keyboard.press('End');
  assert.ok(await dialog.locator(':focus').evaluate(el => el.scrollWidth <= el.clientWidth));
  await page.waitForFunction(() => document.activeElement.scrollTop > 0);
  await close.press('Enter');
  await dialog.waitFor({ state: 'detached' });
  await help.and(focused).waitFor();
  await page.setViewportSize(size);
  console.log(locale, 'D14 rules help, keyboard focus, Escape, Close and narrow layout passed');
}

async function verifyTokenHelp(page, locale, output) {
  const rtl = locale === 'ar';
  const inspector = page.locator('.inspector');
  const help = inspector.getByRole('button', { name: rtl ? /مساعدة/ : /Help/ });
  const dialog = page.getByRole('dialog', { name: rtl ? 'فهم وحدات النص' : 'Understanding tokens' });
  const close = dialog.getByRole('button', { name: rtl ? 'إغلاق' : 'Close', exact: true });
  const focused = page.locator(':focus');
  const tokens = inspector.locator('.lane .token');
  const before = await tokens.allTextContents();
  assert.ok(await help.isVisible(), 'The OpenSearch tokens panel offers help even in preview mode');
  await help.press('Enter');
  await close.and(focused).waitFor();
  assert.equal(await dialog.getAttribute('lang'), locale);
  assert.equal(await dialog.getAttribute('dir'), rtl ? 'rtl' : 'ltr');
  assert.equal((await close.boundingBox()).x < (await dialog.locator('h2').boundingBox()).x, rtl);
  assert.deepEqual(await dialog.locator('dt').allTextContents(), rtl
    ? ['النص الأصلي', 'بعد التطبيع', 'بعد معالجة النقل الحرفي', 'بعد التجذير']
    : ['Original', 'Normalized', 'Transliteration', 'Stemmed']);
  assert.ok(await dialog.locator('bdi[dir=ltr]').filter({ hasText: /Qurʾān.*quran/ }).isVisible());
  assert.ok(await dialog.locator('bdi[dir=rtl]').filter({ hasText: /الكتب.*كتب/ }).isVisible());
  assert.match(await dialog.innerText(), /#0/);
  assert.match(await dialog.innerText(), /على/);
  await auditScreen(page, 'token-help', locale, dialog);
  await page.screenshot({ path: fileURLToPath(new URL('token-help-' + locale + '.png', output)), animations: 'disabled' });
  await page.keyboard.press('Escape');
  await help.and(focused).waitFor();
  await help.press('Space');
  await close.and(focused).waitFor();
  const size = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 480 });
  await page.keyboard.press('Tab');
  await page.keyboard.press('End');
  await page.waitForFunction(() => document.activeElement.scrollTop > 0);
  assert.ok(await dialog.locator(':focus').evaluate(el => el.scrollWidth <= el.clientWidth));
  await close.press('Enter');
  await help.and(focused).waitFor();
  await page.setViewportSize(size);
  assert.deepEqual(await tokens.allTextContents(), before);
  console.log(locale, 'D13 token help, RTL examples, keyboard, focus return and narrow layout passed');
}

async function verifyFilterEditor(page, locale, output) {
  await page.locator('.sections a[href*="view=languages"]').press('Enter');
  const inspector = page.locator('.inspector');
  if (locale === 'en') await inspector.locator('.hero .languages button').last().press('Enter');
  await inspector.locator('.search input').press('Enter');
  await inspector.locator('[data-kind=stemmed]').waitFor();
  const link = inspector.getByRole('link', { name: 'decimal_digit' });
  const toggle = inspector.getByRole('switch', { name: /decimal_digit/ });
  assert.equal((await toggle.boundingBox()).x < (await link.boundingBox()).x, locale === 'ar');
  await auditScreen(page, 'filter-editor', locale);
  await inspector.screenshot({ path: fileURLToPath(new URL('filter-editor-' + locale + '.png', output)), animations: 'disabled' });
  await link.focus();
  await page.keyboard.press('Tab');
  assert.ok(await toggle.evaluate(el => document.activeElement === el));
  await page.keyboard.press('Space');
  assert.ok(!await toggle.isChecked() && await inspector.locator('.apply').isEnabled());
  const help = inspector.getByRole('button', { name: locale === 'ar' ? /مساعدة/ : /Help/ });
  await help.press('Enter');
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: locale === 'ar' ? 'إغلاق' : 'Close' }).and(page.locator(':focus')).waitFor();
  await dialog.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)));
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  await help.and(page.locator(':focus')).waitFor();
  assert.ok(!await toggle.isChecked() && await inspector.locator('.apply').isEnabled());
  await keepEditing(page, locale, page.locator('.sections a').first());
  assert.ok(!await toggle.isChecked());
  await toggle.press('Space');
  assert.ok(await toggle.isChecked() && await inspector.locator('.apply').isDisabled());
}

async function verifyBuilder(browser, origin, app) {
  const output = new URL('../test-results/', import.meta.url);
  await mkdir(output, { recursive: true });
  const role = await app.db.query('admin::role').findOne({ where: { code: 'strapi-super-admin' } });
  for (const locale of ['en', 'ar']) {
    const page = await browser.newPage({ viewport: { width: 1480, height: 1230 } });
    page.setDefaultTimeout(15000);
    await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    const token = await login(app, origin, role);
    await page.addInitScript(({ token, locale }) => {
      localStorage.setItem('jwtToken', JSON.stringify(token));
      localStorage.setItem('isLoggedIn', 'true');
      localStorage.setItem('strapi-admin-language', locale);
    }, { token, locale });
    await page.goto(origin + '/admin/plugins/discovery?view=fields');
    const editor = page.locator('.editor');
    await verifyFieldSources(page, locale);
    const add = editor.locator('.addFacet');
    await add.press('Enter');
    const source = editor.locator('.bindingBuilder select').first();
    await source.waitFor();
    await page.waitForFunction(() => document.activeElement === document.querySelector('.bindingBuilder select'));
    assert.equal(await source.getAttribute('dir'), 'ltr');
    await source.selectOption('agentCredits.agent');
    const pair = editor.locator('.bindingBuilder .paired').first().locator('select');
    assert.equal(await pair.first().inputValue(), 'nameEn');
    assert.equal(await pair.last().inputValue(), 'nameAr');
    assert.equal((await pair.first().boundingBox()).x < (await pair.last().boundingBox()).x, locale === 'en');
    await editor.locator('.bindingBuilder select').last().selectOption('agent_role.labelEn');
    await editor.locator('.bindingBuilder input').fill('Creator');
    await page.keyboard.press('Tab');
    assert.ok(await editor.getByRole('switch').evaluate(el => el === document.activeElement));
    await page.keyboard.press('Space');
    assert.equal(await editor.getByRole('switch').isChecked(), false);
    await page.keyboard.press('Space');
    await editor.locator('input[lang=en]').fill('Creator');
    await editor.locator('input[lang=ar]').fill('المبدع');
    await editor.locator('select').filter({ has: page.locator('option[value=label]') }).selectOption('label');
    const choices = editor.locator('.exampleGroup').last().locator('.choices bdi');
    await choices.first().waitFor();
    assert.equal(await choices.count(), 2);
    const find = editor.locator('.findValue');
    await find.fill(locale === 'ar' ? 'مريم' : 'Mary');
    assert.equal(await choices.count(), 1);
    await verifyFieldHelp(page, locale, output, 'builder-help');
    assert.equal(await choices.count(), 1);
    assert.equal(await editor.locator('.bindingBuilder input').inputValue(), 'Creator');
    await find.fill('');
    await editor.locator('.bindingBuilder input').focus();
    await editor.screenshot({ path: fileURLToPath(new URL('builder-' + locale + '.png', output)), animations: 'disabled' });
    await editor.locator('.persist').press('Enter');
    const revision = await editor.locator('.notice a').textContent();
    await editor.locator('.notice a').click();
    await editor.locator('.pick').last().press('Enter');
    assert.equal(await source.inputValue(), 'agentCredits.agent');
    assert.equal(await editor.locator('.bindingBuilder input').inputValue(), 'Creator');
    await editor.locator('.customFoot button').press('Enter');
    assert.equal(await editor.locator('.pick').count(), 7);

    // Exercise the saved version end to end on the disposable editor.
    const release = async (path, data) => {
      const res = await page.request.fetch(origin + '/discovery/' + path, {
        method: data ? 'POST' : 'GET', data, headers: { Authorization: 'Bearer ' + token },
      });
      assert.equal(res.status(), 200, path);
      return res.json();
    };
    const prior = await release('releases');
    await release('revisions/submit', { revision });
    await release('releases/publish', { revision, parent: prior.revision, epoch: prior.epoch, reason: 'Builder check' });
    try {
      await page.goto(origin + '/admin/plugins/discovery');
      const filters = page.locator('.filters');
      const group = filters.locator('fieldset').filter({ has: page.locator('.findValue') });
      await filters.locator('.findValue').fill('No such name');
      await group.locator('.options > small').waitFor();
      await filters.locator('.findValue').fill(locale === 'ar' ? 'مريم' : 'Mary');
      await group.getByRole('checkbox').press('Space');
      const filtered = page.waitForResponse(origin + '/discovery/preview');
      await filters.locator('.apply').press('Enter');
      const results = await (await filtered).json();
      assert.equal(results.meta.total, 1);
      assert.equal(results.items[0].identifier, 'MAP-Mary');
    } finally {
      await release('releases/rollback', { parent: revision, generation: prior.generation, epoch: prior.epoch + 1,
        reason: 'Restore original disposable layout' });
    }
    await verifyFilterEditor(page, locale, output);
    await page.close();
    console.log(locale, 'D12 builder keyboard, source isolation, role filter, value search, draft reopen and removal passed');
  }
}

export async function verifyEditor(origin, app) {
  // Keep the editor's request budget independent of the permission matrix.
  const role = await app.db.query('admin::role').findOne({ where: { code: 'strapi-super-admin' } });
  const token = await login(app, origin, role);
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
    await editor.locator('button.visibility').first().press('Space');
    await editor.locator('.exampleGroup strong').filter({ hasText: 'Museum' }).waitFor();
    await commit.click();
    const link = editor.locator('.notice a');
    await link.waitFor();
    const id = await link.textContent();
    assert.match(id, /^[0-9a-f-]{36}$/);
    await link.click();
    await page.waitForURL('**&draft=' + id);
    await editor.locator('.exampleGroup strong').filter({ hasText: 'Museum' }).waitFor();
    assert.equal(await editor.locator('.pick strong').nth(1).textContent(), 'Museum');
    assert.equal(await editor.locator('button.visibility').first().getAttribute('aria-pressed'), 'false');
    await editor.getByRole('button', { name: 'Submit for review' }).click();
    await editor.getByRole('button', { name: 'Submitted for review' }).waitFor();
    assert.deepEqual(await config(), original);
    console.log('D12 live save, reopen, submit and public configuration isolation passed');
    await page.locator('.sections a[href*="view=languages"]').press('Enter');
    const inspect = page.locator('.inspector');
    const analyze = inspect.locator('.search button');
    await analyze.press('Enter');
    const stems = inspect.locator('[data-kind=stemmed] .token');
    await stems.nth(1).waitFor();
    assert.equal(await stems.nth(1).textContent(), 'كتب');
    const languages = inspect.locator('.hero .languages button');
    const filter = code => inspect.getByRole('switch', { name: new RegExp(code) });
    assert.equal(await inspect.getByRole('switch').count(), 5);
    await filter('decimal_digit').press('Space');
    await languages.last().press('Space');
    assert.ok(await filter('decimal_digit').isChecked());
    const normalize = filter('english_normalization');
    const accents = filter('asciifolding');
    await normalize.press('Space');
    assert.ok(!await accents.isChecked() && await accents.isDisabled());
    await normalize.press('Space');
    assert.ok(await accents.isChecked() && await accents.isEnabled());
    await accents.press('Space');
    assert.ok(await normalize.isChecked());
    await normalize.press('Space');
    await languages.first().press('Enter');
    assert.equal(await filter('decimal_digit').isChecked(), false);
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
    assert.equal(await stems.last().textContent(), '١٢٣');
    await languages.last().press('Enter');
    assert.ok(await normalize.isDisabled() && !await normalize.isChecked());
    await analyze.press('Enter');
    const folded = inspect.locator('[data-kind=folded] .token');
    await folded.first().waitFor();
    assert.deepEqual(await folded.allTextContents(), ['Books', 'Musée', 'Qurān', 'مصحف']);
    assert.deepEqual(await config(), original);
    console.log('D13 live draft, preview block, submission, generation build and protected Arabic preview passed');
    await page.locator('.sections a[href*="view=vocabulary"]').press('Enter');
    const vocab = page.locator('.vocabulary');
    await vocab.getByText('No published groups yet.').waitFor();
    assert.ok(await vocab.getByRole('link', { name: /Manage term groups/ }).isVisible());
    assert.ok(await vocab.locator('.persist').isDisabled());
    await app.documents('api::search-term-group.search-term-group').create({ status: 'published',
      data: { label: 'Pages', terms: [{ text: 'Folio' }, { text: 'ورقة' }] } });
    await vocab.locator('.refreshGroups').press('Enter');
    await vocab.getByText('Pages', { exact: true }).waitFor();
    assert.ok(await vocab.locator('.persist').isDisabled());
    await vocab.locator('.import').press('Enter');
    await vocab.getByText(/Published groups loaded/).waitFor();
    await vocab.locator('.sources button.link').press('Enter');
    await vocab.locator('[name=relationship]').selectOption('historical');
    await vocab.locator('[name=from]').fill('Old museum');
    await vocab.locator('.authorityPicker button[data-authority]').first().press('Enter');
    const authorityId = await vocab.locator('[name=to]').inputValue();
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
    assert.equal(await vocab.locator('.addition .row bdi').first().textContent(), authorityId);
    await vocab.locator('.persist').press('Enter');
    await vocab.locator('.notice a').click();
    await vocab.getByRole('button', { name: 'Submit for review' }).press('Enter');
    await vocab.getByRole('button', { name: 'Submitted for review' }).waitFor();
    assert.ok(await vocab.locator('.panels').getByRole('button', { name: 'Save draft' }).isDisabled());
    assert.equal(await vocab.locator('[name=from]').inputValue(), 'Old museum');
    assert.deepEqual(await config(), original);
    console.log('D14 import, scoped historical rule, validation, draft reopen, submit and public isolation passed');
    // Reopen a profile saved while Hybrid was available. Changing keyword
    // settings or restoring their defaults must preserve hidden weights.
    const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
    const { parent, epoch, defaults } = await (await fetch(origin + '/discovery/profiles', { headers })).json();
    const fusion = { preset: 'custom', lexical: 0.7, semantic: 0.3 };
    const seed = await fetch(origin + '/discovery/profiles/drafts', {
      headers, method: 'POST', body: JSON.stringify({ parent, epoch, ranking: { ...defaults, fusion, candidateLimit: 5 } }),
    });
    assert.equal(seed.status, 200);
    await page.goto(origin + '/admin/plugins/discovery?view=profiles&draft=' + (await seed.json()).revision);
    const profile = page.locator('.profiles');
    const persist = profile.locator('.persist');
    await persist.waitFor();
    assert.equal(await profile.locator('.fusion').count(), 0);
    assert.equal(await profile.locator('[name=candidateLimit]').inputValue(), '5');
    await profile.locator('.bar button.link').press('Enter');
    assert.equal(await profile.locator('[name=candidateLimit]').inputValue(), '100');
    await profile.locator('[name=boostField]').selectOption('creator');
    await profile.locator('.addBoost').press('Enter');
    await profile.locator('[name=override-creator]').fill('9');
    await profile.locator('[name=title]').fill('12');
    await profile.locator('[name=candidateLimit]').fill('0');
    await profile.getByRole('alert').waitFor();
    assert.equal(await persist.isDisabled(), true);
    await profile.locator('[name=candidateLimit]').fill('25');
    const saving = page.waitForRequest(origin + '/discovery/profiles/drafts');
    await persist.press('Enter');
    assert.deepEqual((await saving).postDataJSON().ranking.fusion, fusion);
    const profileLink = profile.locator('.notice a');
    await profileLink.waitFor();
    const revision = await profileLink.textContent();
    await profileLink.click();
    await profile.locator('[name=title]').waitFor();
    assert.equal(await profile.locator('[name=title]').inputValue(), '12');
    assert.equal(await profile.locator('[name=override-creator]').inputValue(), '9');
    assert.equal(await profile.locator('[name=candidateLimit]').inputValue(), '25');
    const profileInput = profile.locator('.search input');
    await profileInput.fill('Mary');
    const response = page.waitForResponse(origin + '/discovery/profiles/preview');
    await profileInput.press('Enter');
    assert.equal((await (await response).json()).revision, revision);
    await profile.locator('.signals span').filter({ hasText: /Creator.*×9/ }).waitFor();
    await persist.press('Enter');
    await profile.getByRole('button', { name: 'Submitted for review' }).waitFor();
    assert.deepEqual(await config(), original);
    console.log('D15 candidate validation, immutable draft preview, save, reopen and submit passed');
    await profile.getByRole('button', { name: 'Compare in Lab' }).press('Enter');
    const lab = page.locator('.lab');
    assert.equal(await lab.locator('.uuid').inputValue(), revision);
    const comparing = page.waitForResponse(origin + '/discovery/lab/compare');
    await lab.locator('.search input').press('Enter');
    assert.equal((await (await comparing).json()).revision, revision);
    await lab.locator('.lanes').waitFor();
    await checkDot(lab.locator('.active h3'), 'green');
    await checkDot(lab.locator('.draft h3'), 'amber');
    await lab.locator('.draft .evidence span').filter({ hasText: /Creator.*Mary/ }).waitFor();
    assert.deepEqual(await config(), original);
    console.log('D16 immutable profile handoff passed');
    await verifyBuilder(browser, origin, app);
    await verifySetup(browser, origin, app);
    await verifyAuthority(browser, origin, app);
    await verifyVocabularyImport(browser, origin, app);
    await verifyReleases(browser, origin, app);
  } finally { await browser.close(); }
}

export async function verifyOverview(origin, app) {
  // Each locale exercises a complete editing session with its own admin quota.
  const role = await app.db.query('admin::role').findOne({ where: { code: 'strapi-super-admin' } });
  const arabicToken = await login(app, origin, role);
  const englishToken = await login(app, origin, role);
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
      }, { token: locale === 'ar' ? arabicToken : englishToken, locale });
      await page.goto(origin + '/admin/plugins/discovery');
      const button = page.getByRole('button', { name: action, exact: true });
      try {
        await page.getByRole('heading', { level: 1, name, exact: true }).waitFor();
        await page.getByText(status, { exact: true }).waitFor();
        const main = page.locator('main > [lang="' + locale + '"]');
        const checkIndicator = async (state, color) => {
          const badge = main.getByRole('status', { name: locale === 'ar' ? 'حالة اتصال القراءة' : 'Read connection status' })
            .and(main.locator('.connection .' + state));
          await checkDot(badge, color);
        };
        await checkIndicator('connected', 'green');
        assert.equal(await main.getAttribute('dir'), locale === 'ar' ? 'rtl' : 'ltr');
        assert.equal(await main.locator('header bdi[dir=ltr]').textContent(), 'OpenSearch');
        await main.locator('.record').first().waitFor();
        assert.equal(await main.locator('.record').count(), 10);
        await checkDot(main.locator('.hero .source'), 'amber');
        for (const selector of ['.hero', '.filters .apply']) {
          const background = await main.locator(selector).evaluate(el => getComputedStyle(el).backgroundColor);
          assert.equal(background, 'rgb(34, 45, 100)', selector + ' uses AlMadar blue');
        }
        await page.getByRole('link', { name, exact: true }).waitFor();
        await page.screenshot({ path: fileURLToPath(new URL(locale + '.png', output)), animations: 'disabled' });
        await verifyNavigation(page, locale);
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
        await auditScreen(page, 'playground', locale);
        await page.screenshot({ path: fileURLToPath(new URL('playground-' + locale + '.png', output)), animations: 'disabled' });
        await submit('MS-1200');
        assert.equal(await main.locator('.record').count(), 1);
        await submit('nonsense99999');
        await main.locator('.empty h3').waitFor();
        await submit('');
        await verifyKeywordEdits(page, locale, origin);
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
        const help = main.getByRole('alert');
        assert.match(await help.innerText(), locale === 'ar' ? /الفهرس غير جاهز/ : /catalog is not ready/);
        assert.doesNotMatch(await help.innerText(), /npm|platform:start|127\.0\.0\.1/);
        const probe = Promise.withResolvers();
        await page.route('**/discovery/status', route => probe.promise.then(() =>
          route.fulfill({ json: { status: 'unconfigured' } })), { times: 1 });
        await button.press('Enter');
        try { await checkIndicator('checking', 'slate'); }
        finally { probe.resolve(); }
        await checkIndicator('unconfigured', 'amber');
        await page.route('**/discovery/status', route => route.fulfill({ status: 503, json: {} }), { times: 1 });
        await button.press('Enter');
        await checkIndicator('error', 'red');
        await page.route('**/discovery/status', route => route.fulfill({ json: { status: 'unavailable' } }), { times: 1 });
        await button.press('Enter');
        await checkIndicator('unavailable', 'red');
        const scope = main.locator('#read-scope');
        await scope.filter({ hasText: locale === 'ar' ? 'مشغّل البحث' : 'search operator' }).waitFor();
        assert.equal(await button.getAttribute('aria-describedby'), 'read-scope');
        await main.screenshot({ path: fileURLToPath(new URL('help-' + locale + '.png', output)), animations: 'disabled' });
        await button.press('Enter');
        await main.getByText(status, { exact: true }).waitFor();
        await checkIndicator('connected', 'green');
        await main.locator('.empty button').click();
        await main.locator('.record').first().waitFor();
        await page.setViewportSize({ width: 1280, height: 1170 });
        await main.locator('.sections a[href*="view=languages"]').press('Enter');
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
        async function verifyFilters(expected) {
          assert.equal(await inspector.getByRole('switch', { disabled: true }).count(), expected.length);
          for (const [code, path] of expected) {
            const link = inspector.getByRole('link', { name: new RegExp(code) });
            assert.equal(await link.getAttribute('href'), 'https://docs.opensearch.org/latest/analyzers/token-filters/' + path + '/');
            assert.equal(await link.locator('bdi[dir=ltr]').textContent(), code);
            assert.equal(await link.getAttribute('target'), '_blank');
            await link.focus();
            assert.ok(await link.evaluate(el => el === document.activeElement));
          }
        }
        await verifyFilters([['decimal_digit', 'decimal-digit'], ['arabic_normalization', 'normalization'],
          ['arabic_stop', 'stop'], ['arabic_keywords', 'keyword-marker'], ['arabic_stemmer', 'stemmer']]);
        const [first, second] = await Promise.all([languages.first().boundingBox(), languages.last().boundingBox()]);
        assert.equal(first.x > second.x, locale === 'ar');
        await page.mouse.move(10, 760);
        await page.locator('[role=tooltip]').first().waitFor({ state: 'hidden' });
        await auditScreen(page, 'languages', locale);
        await page.screenshot({ path: fileURLToPath(new URL('languages-' + locale + '.png', output)), animations: 'disabled', fullPage: true });
        await verifyTokenHelp(page, locale, output);
        await languages.last().press('Space');
        await input.press('Enter');
        await inspector.locator('[data-kind=folded]').waitFor();
        assert.deepEqual(await inspector.locator('[data-kind=folded] .token').allTextContents(),
          ['books', 'musee', 'quran', 'مصحف']);
        await verifyFilters([['decimal_digit', 'decimal-digit'], ['arabic_normalization', 'normalization'],
          ['english_normalization', 'lowercase'], ['asciifolding', 'asciifolding'],
          ['english_stop', 'stop'], ['english_keywords', 'keyword-marker'], ['english_stemmer', 'stemmer']]);
        await auditScreen(page, 'languages-english', locale);
        console.log(locale, 'D13 keyboard navigation, RTL order, isolated field paths, Arabic and English tokens passed');
        await page.setViewportSize({ width: 1280, height: 980 });
        await main.locator('.sections a[href*="view=vocabulary"]').press('Enter');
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
        assert.equal(await vocab.locator('.persist,.import,.manage').count(), 0);
        assert.equal(await vocab.getByRole('button', { name: locale === 'ar' ? 'حفظ المسودة' : 'Save draft' }).count(), 0);
        assert.match(await vocab.innerText(), locale === 'ar' ? /لا تحتوي هذه النسخة على مصدر/ : /no published term group source/);
        assert.equal((await from.boundingBox()).x > (await query.boundingBox()).x, locale === 'ar');
        await page.mouse.move(10, 760);
        await page.locator('[role=tooltip]').first().waitFor({ state: 'hidden' });
        await auditScreen(page, 'vocabulary', locale);
        await page.screenshot({ path: fileURLToPath(new URL('vocabulary-' + locale + '.png', output)), animations: 'disabled', fullPage: true });
        await verifyRuleHelp(page, locale, output);
        assert.equal(await from.inputValue(), source);
        assert.equal(await to.inputValue(), target);
        assert.ok(await vocab.getByRole('switch').isChecked());
        assert.equal(await vocab.locator('.addition .row bdi').first().textContent(), target);
        await query.fill(target);
        await query.press('Enter');
        await vocab.locator('.addition').waitFor();
        assert.equal(await vocab.locator('.addition .row bdi').first().textContent(), source);
        await page.setViewportSize({ width: 1280, height: 800 });
        await keepEditing(page, locale, main.locator('.connection a[href*="view=health"]'));
        assert.equal(await from.inputValue(), source);
        await vocab.locator('.remove').press('Enter');
        assert.equal(await vocab.locator('.addition').count(), 0);
        console.log(locale, 'D14 Tab, Space, Enter, bilingual expansion, RTL ordering, isolated weight and removal passed');
        await page.setViewportSize({ width: 1340, height: 1420 });
        await main.locator('.sections a[href*="view=profiles"]').press('Enter');
        const profile = main.locator('.profiles');
        await profile.locator('.modes').waitFor();
        assert.equal(await profile.locator('.modes button:disabled').count(), 2);
        assert.equal(await profile.locator('.persist').count(), 0);
        const slider = profile.locator('input[type=range]').first();
        await slider.focus();
        await page.keyboard.press('ArrowUp');
        assert.equal(await profile.locator('[name=exactTitle]').inputValue(), '10.1');
        await page.keyboard.press('Tab');
        assert.ok(await profile.locator('[name=exactTitle]').evaluate(el => el === document.activeElement));
        assert.equal(await profile.locator('.fusion, [name=preset], [name=semantic], [name=lexical]').count(), 0);
        await profile.locator('[name=exactTitle]').fill('12');
        await profile.locator('[name=candidateLimit]').fill('3');
        const previewInput = profile.locator('.search input');
        await previewInput.fill(locale === 'en' ? 'manuscript' : 'مصحف');
        await previewInput.press('Enter');
        await profile.locator('.signals span').first().waitFor();
        assert.equal(await profile.locator('.record').count(), 3);
        assert.equal(await profile.locator('.record .code[dir=ltr]').count(), 3);
        assert.equal((await slider.boundingBox()).x > (await previewInput.boundingBox()).x, locale === 'ar');
        await page.mouse.move(10, 760);
        await page.locator('[role=tooltip]').first().waitFor({ state: 'hidden' });
        await auditScreen(page, 'profiles', locale);
        await page.screenshot({ path: fileURLToPath(new URL('profiles-' + locale + '.png', output)), animations: 'disabled', fullPage: true });
        await verifyProfileHelp(page, locale, output);
        await page.setViewportSize({ width: 1340, height: 1010 });
        await profile.locator('[name=preference]').selectOption('equal');
        assert.equal(await profile.locator('.record').count(), 0);
        await keepEditing(page, locale, main.locator('.connection a[href$="/settings/discovery"]'));
        assert.equal(await profile.locator('[name=exactTitle]').inputValue(), '12');
        await profile.locator('.bar button.link').press('Enter');
        await confirmDiscard(page, locale);
        assert.equal(await profile.locator('.removeBoost').count(), 0);
        assert.equal(await profile.locator('[name=candidateLimit]').inputValue(), '100');
        assert.equal(await profile.locator('[name=exactTitle]').inputValue(), '10');
        await page.setViewportSize({ width: 1280, height: 800 });
        console.log(locale, 'D15 keyboard, RTL, disabled modes, hidden fusion and explained ranking preview passed');
        await page.setViewportSize({ width: 1440, height: 1420 });
        await profile.locator('[name=exactTitle]').fill('11');
        const comparisonQuery = locale === 'en' ? 'manuscript' : 'مصحف';
        await previewInput.fill(comparisonQuery);
        const compare = locale === 'ar' ? 'مقارنة في المختبر' : 'Compare in Lab';
        await profile.getByRole('button', { name: compare }).press('Enter');
        await page.getByRole('alertdialog').getByRole('button', { name: compare }).press('Enter');
        const lab = main.locator('.lab');
        const mode = lab.locator('select.variant');
        assert.equal(await mode.inputValue(), 'custom');
        const labQuery = lab.locator('.search input');
        assert.equal(await labQuery.inputValue(), comparisonQuery);
        await mode.selectOption('trial');
        await labQuery.fill(locale === 'ar' ? 'حبر' : 'gold');
        await labQuery.press('Tab');
        assert.ok(await lab.locator('.search button').evaluate(el => el === document.activeElement));
        await page.keyboard.press('Enter');
        const firstGrade = lab.locator('.active .grade').first();
        await firstGrade.waitFor();
        const columns = lab.locator('.lanes > section');
        assert.equal((await columns.first().boundingBox()).x > (await columns.last().boundingBox()).x, locale === 'ar');
        assert.match(await lab.locator('.active .record .code[dir=ltr]').first().textContent(), /^MS-/);
        assert.ok(await lab.locator('.move').count() > 0);
        assert.equal(await lab.locator('.hero .helpTrigger').count(), 1, 'Lab setup help is available');
        await lab.locator('.hero').getByText(locale === 'ar' ? /بالكلمات فقط/ : /Keyword only/).waitFor();
        assert.equal(await lab.locator('.retrieval').count(), 0);
        await firstGrade.press('3');
        assert.equal(await firstGrade.inputValue(), '3');
        await keepEditing(page, locale, main.locator('.sections a').first());
        assert.equal(await firstGrade.inputValue(), '3');
        await lab.locator('.actions .reset').first().press('Enter');
        await lab.locator('.feedback').filter({ hasText: locale === 'ar' ? 'تم حفظ' : 'Grades saved' }).waitFor();
        await lab.locator('.hideRanks input').press('Space');
        await lab.locator('.pool').waitFor();
        assert.equal(await lab.locator('.rank').count(), 0);
        assert.equal(await lab.locator('.pool option:checked[value="3"]').count(), 1);
        await lab.locator('.hideRanks input').press('Space');
        await lab.locator('.actions .reset').last().press('Enter');
        await lab.locator('.measures').waitFor();
        await page.mouse.move(12, 770);
        await auditScreen(page, 'lab', locale);
        await page.screenshot({ path: fileURLToPath(new URL('lab-' + locale + '.png', output)), animations: 'disabled', fullPage: true });
        await verifyLabGuidance(page, locale, output);
        const downloading = page.waitForEvent('download');
        await lab.locator('.baseline .link').press('Enter');
        const download = await downloading;
        assert.match(download.suggestedFilename(), /^lexical-manual-v1-.*\.json$/);
        const exported = JSON.parse(await readFile(await download.path(), 'utf8'));
        assert.equal(exported.overall.count, 1);
        assert.ok(exported.overall.unjudged > 0);
        assert.equal(typeof exported.overall.draft.ndcg10, 'number');
        assert.doesNotMatch(JSON.stringify(exported), /"query"|"documentId"|"reviewer"/);
        const example = { id: 'one', query: 'MS-1200', family: 'codes', language: 'en', task: 'known', split: 'dev' };
        const data = { querySetVersion: 'set-v1', corpusVersion: 'snapshot-v1', queries: [example,
          { ...example, id: 'two', query: 'hidden', family: 'other', split: 'blind' }] };
        await lab.locator('input[type=file]').setInputFiles({
          name: 'queries.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)),
        });
        await lab.locator('.search select').waitFor();
        assert.equal(await lab.locator('.search option').count(), 1);
        assert.doesNotMatch(await lab.innerText(), /hidden/);
        await lab.locator('.search button').press('Enter');
        await lab.locator('.active .grade').waitFor();
        await verifyLabGrades(page, locale, data);
        console.log(locale, 'D16 keyboard, mirrored columns, pool, grade, import and download passed');
        await page.setViewportSize({ width: 1280, height: 800 });
        await main.locator('.sections a[href*="view=fields"]').focus();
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
        await verifyFieldList(page, locale, labels);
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
        await auditScreen(page, 'fields', locale);
        await page.screenshot({ path: fileURLToPath(new URL('fields-' + locale + '.png', output)), animations: 'disabled' });
        await verifyFieldHelp(page, locale, output, 'fields-help');
        await verifyFieldHelp(page, locale, output, 'term-help');
        assert.equal(await displayed.first().textContent(), caption);
        assert.equal(await editor.locator('input[type=number]').inputValue(), '2');
        const other = locale === 'ar' ? 'en' : 'ar';
        await editor.locator('.sample button[lang=' + other + ']').press('Enter');
        await displayed.first().waitFor();
        await verifyFieldHelp(page, locale, output, 'facet-preview-help');
        assert.equal(await editor.locator('.example').getAttribute('lang'), other);
        await editor.getByRole('switch').press('Space');
        await displayed.first().waitFor();
        assert.equal(await displayed.count(), 4);
        await picks.last().click();
        await editor.locator('.years input').first().fill('1490');
        await editor.locator('.years input').last().fill('1450');
        await editor.getByRole('alert').waitFor();
        await verifyFieldHelp(page, locale, output, 'year-help');
        assert.equal(await editor.locator('.years input').first().inputValue(), '1490');
        await editor.locator('.years input').last().fill('1550');
        await editor.locator('.extent').waitFor();
        assert.deepEqual(await editor.locator('.extent bdi').allTextContents(), ['1490', '1550']);
        await editor.locator('.sample button[lang=' + locale + ']').press('Enter');
        await keepEditing(page, locale, main.locator('.sections a[href*="view=languages"]'), true);
        assert.equal(await editor.locator('.years input').last().inputValue(), '1550');
        await editor.locator('.reset').click();
        await confirmDiscard(page, locale);
        await displayed.first().waitFor();
        assert.deepEqual(await displayed.allTextContents(), labels);
        console.log(locale, 'D12 keyboard order, labels, visibility, limits, range validation and reset passed');
        await verifyLeavingFields(page, locale);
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
