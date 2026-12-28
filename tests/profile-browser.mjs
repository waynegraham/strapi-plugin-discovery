import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { auditScreen } from './acceptance/accessibility.mjs';

export async function verifyProfileHelp(page, locale, output) {
  const rtl = locale === 'ar';
  const editor = page.locator('.profiles');
  const picker = editor.locator('[name=boostField]');
  const add = editor.locator('.addBoost');
  const focused = page.locator(':focus');
  const input = editor.locator('.search input');
  const slider = editor.locator('[data-field=gallery] input[type=range]');
  const override = editor.locator('[name=override-gallery]');
  const group = editor.locator('[name=institution]');
  const present = async () => editor.locator('.signals span').allTextContents();
  assert.equal(await picker.locator('option[value=material]').count(), 0, 'No confirmed medium in this snapshot');
  await picker.selectOption('gallery');
  await picker.press('Tab');
  await add.and(focused).waitFor();
  await page.keyboard.press('Enter');
  await slider.and(focused).waitFor();
  assert.equal(await picker.locator('option[value=gallery]').count(), 0);
  assert.equal(await override.inputValue(), '4');
  await group.fill('5');
  assert.equal(await override.inputValue(), '4');
  await override.fill('21');
  assert.ok(await editor.locator('.search button').isDisabled());
  await override.fill('6');
  await input.fill(rtl ? 'قاعة' : 'Gallery');
  await input.press('Enter');
  await editor.locator('.signals span').first().waitFor();
  const matches = await present();
  assert.match(matches[0], rtl ? /قاعة العرض.*×6/ : /Gallery.*×6/);
  assert.equal((await slider.boundingBox()).x > (await override.boundingBox()).x, rtl);
  const triggers = editor.locator('.helpTrigger');
  assert.equal(await triggers.count(), 3);
  const topics = [
    ['boost-help', rtl ? 'فهم أوزان الحقول' : 'Understanding field boosts'],
    ['ranking-help', rtl ? 'إعدادات الترتيب' : 'Ranking settings'],
    ['results-help', rtl ? 'فهم نتائج الترتيب' : 'Understanding ranking results'],
  ];
  const size = page.viewportSize();
  for (const [i, [topic, title]] of topics.entries()) {
    const trigger = triggers.nth(i);
    await trigger.press(i === 1 ? 'Space' : 'Enter');
    const dialog = page.getByRole('dialog', { name: title, exact: true });
    const close = dialog.getByRole('button', { name: rtl ? 'إغلاق' : 'Close', exact: true });
    await close.and(focused).waitFor();
    assert.equal(await dialog.getAttribute('lang'), locale);
    assert.equal(await dialog.getAttribute('dir'), rtl ? 'rtl' : 'ltr');
    assert.equal(await dialog.getAttribute('id'), await trigger.getAttribute('aria-controls'));
    if (i === 1) assert.equal(await dialog.getByText(rtl ? 'إعداد الدمج' : 'Fusion preset').count(), 0);
    assert.equal((await close.boundingBox()).x < (await dialog.locator('h2').boundingBox()).x, rtl);
    if (i === 0) {
      assert.ok(await dialog.locator('bdi[dir=rtl]').first().isVisible());
      assert.ok(await dialog.locator('bdi[dir=ltr]').first().isVisible());
    }
    await auditScreen(page, topic, locale, dialog);
    await page.screenshot({ path: fileURLToPath(new URL(topic + '-' + locale + '.png', output)), animations: 'disabled' });
    await page.setViewportSize({ width: 390, height: 480 });
    await page.keyboard.press('Tab');
    await page.keyboard.press('End');
    await page.waitForFunction(() => document.activeElement.scrollTop > 0);
    assert.ok(await dialog.locator(':focus').evaluate(el => el.scrollWidth <= el.clientWidth));
    if (i === 1) await close.press('Enter');
    else await page.keyboard.press('Escape');
    await trigger.and(focused).waitFor();
    await page.setViewportSize(size);
    assert.deepEqual(await present(), matches);
    assert.equal(await override.inputValue(), '6');
  }
  await auditScreen(page, 'profile-overrides', locale);
  await page.screenshot({ path: fileURLToPath(new URL('profile-overrides-' + locale + '.png', output)),
    animations: 'disabled', fullPage: true });
  await editor.locator('.removeBoost').press('Enter');
  await picker.and(focused).waitFor();
  assert.deepEqual(await present(), []);
  assert.match(await editor.locator('#boost-source').innerText(), /×5/);
  await picker.selectOption('creator');
  await add.press('Space');
  assert.equal(await editor.locator('[name=override-creator]').inputValue(), '7');
  await input.fill(rtl ? 'سليم' : 'Salim');
  await input.press('Enter');
  await editor.locator('.signals span').first().waitFor();
  assert.match((await present())[0], rtl ? /المبدع.*×7/ : /Creator.*×7/);
  console.log(locale, 'D15 field picker, inheritance, creator opt-in, three help dialogs, RTL, focus and narrow layout passed');
}
