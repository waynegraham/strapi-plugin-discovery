import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { auditScreen } from './acceptance/accessibility.mjs';

export async function verifyNavigation(page, locale) {
  const rtl = locale === 'ar';
  const navigation = page.getByRole('navigation', { name: rtl ? 'الاكتشاف' : 'Discovery', exact: true });
  const links = navigation.getByRole('link');
  const labels = rtl
    ? ['تجربة البحث', 'الحقول وعوامل التصفية', 'قواعد اللغة', 'المفردات', 'ترتيب النتائج', 'مختبر البحث', 'المسودات والإصدارات']
    : ['Search playground', 'Fields & filters', 'Language rules', 'Vocabulary', 'Ranking', 'Search Lab', 'Drafts & releases'];
  assert.deepEqual(await links.allTextContents(), labels);
  const active = navigation.locator('[aria-current=page]');
  assert.equal(await active.textContent(), labels[0]);
  assert.equal(await active.evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(34, 45, 100)');
  assert.equal((await links.first().boundingBox()).x > (await links.last().boundingBox()).x, rtl);
  await links.first().focus();
  for (const link of (await links.all()).slice(1)) {
    await page.keyboard.press('Tab');
    assert.ok(await link.evaluate(el => el === document.activeElement));
  }
  await page.keyboard.press('Tab');
  await page.locator('.connection a[href*="view=health"]:focus').waitFor();
  await page.keyboard.press('Tab');
  await page.locator('.connection a[href$="/settings/discovery"]:focus').waitFor();
  const size = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 720 });
  assert.ok(await navigation.evaluate(el => el.scrollWidth <= el.clientWidth &&
    [...el.children].every(item => item.getBoundingClientRect().left >= 0 &&
      item.getBoundingClientRect().right <= window.innerWidth)));
  await page.setViewportSize(size);
}

export async function keepEditing(page, locale, trigger, capture = false) {
  const rtl = locale === 'ar';
  const original = page.url();
  await trigger.press('Enter');
  const dialog = page.getByRole('alertdialog', { name: rtl ? 'تجاهل التغييرات غير المحفوظة؟' : 'Discard unsaved changes?' });
  const stay = dialog.getByRole('button', { name: rtl ? 'متابعة التعديل' : 'Keep editing' });
  const discard = dialog.getByRole('button', { name: rtl ? 'تجاهل التغييرات' : 'Discard changes' });
  await stay.and(page.locator(':focus')).waitFor();
  assert.equal(await dialog.getAttribute('dir'), rtl ? 'rtl' : 'ltr');
  assert.equal((await stay.boundingBox()).x > (await discard.boundingBox()).x, rtl);
  if (capture) {
    await auditScreen(page, 'unsaved', locale, dialog);
    assert.ok((await dialog.boundingBox()).width <= 440, 'Use the standard compact Strapi dialog on desktop');
    await page.screenshot({ path: fileURLToPath(new URL('../test-results/unsaved-' + locale + '.png', import.meta.url)),
      animations: 'disabled' });
    const size = page.viewportSize();
    await page.setViewportSize({ width: 390, height: 720 });
    assert.ok(await dialog.evaluate(el => el.getBoundingClientRect().left >= 0 &&
      el.getBoundingClientRect().right <= window.innerWidth && el.scrollWidth <= el.clientWidth));
    await page.setViewportSize(size);
  }
  await page.keyboard.press(capture ? 'Escape' : 'Enter');
  await dialog.waitFor({ state: 'detached' });
  await trigger.and(page.locator(':focus')).waitFor();
  assert.equal(page.url(), original);
}

export async function confirmDiscard(page, locale) {
  await page.getByRole('alertdialog').getByRole('button', {
    name: locale === 'ar' ? 'تجاهل التغييرات' : 'Discard changes',
  }).press('Enter');
  await page.getByRole('alertdialog').waitFor({ state: 'detached' });
}

export async function verifyLeavingFields(page, locale) {
  const original = page.url();
  const caption = page.locator('.fields input[lang=en]');
  const clean = await caption.inputValue();
  const unloadBlocked = () => page.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true })));
  await caption.fill('Updated heading');
  assert.ok(await unloadBlocked());
  await caption.fill(clean);
  assert.equal(await unloadBlocked(), false);
  await caption.fill('New heading');
  const reload = page.waitForEvent('dialog');
  await page.evaluate(() => setTimeout(() => location.reload(), 0));
  const prompt = await reload;
  await prompt.dismiss();
  assert.equal(prompt.type(), 'beforeunload');
  assert.equal(await caption.inputValue(), 'New heading');
  await page.evaluate(() => history.back());
  const dialog = page.getByRole('alertdialog');
  await dialog.getByRole('button').first().and(page.locator(':focus')).waitFor();
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  await page.waitForURL(original);
  assert.equal(await caption.inputValue(), 'New heading');
  await page.locator('.sections a').first().press('Enter');
  await confirmDiscard(page, locale);
  await page.locator('.record').first().waitFor();
  assert.equal(new URL(page.url()).search, '');
  assert.equal(await unloadBlocked(), false);
  console.log(locale, 'Unsaved edits, revert, reload, Back, Escape and confirmed navigation passed');
}
