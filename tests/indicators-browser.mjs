import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { auditScreen } from './acceptance/accessibility.mjs';

const colors = { green: 'rgb(20, 128, 74)', amber: 'rgb(183, 121, 7)', red: 'rgb(194, 61, 75)', slate: 'rgb(83, 94, 119)' };

export async function checkDot(badge, color) {
  await badge.waitFor();
  const dot = await badge.evaluate(el => {
    const style = getComputedStyle(el, '::before');
    return { color: style.backgroundColor, content: style.content };
  });
  assert.deepEqual(dot, { color: colors[color], content: '""' }, String(badge));
  assert.ok((await badge.innerText()).trim(), 'The indicator also has a text label');
}

export async function checkHelp(trigger, locale, topic, title) {
  const page = trigger.page();
  const size = page.viewportSize();
  const rtl = locale === 'ar';
  await trigger.press(rtl ? 'Space' : 'Enter');
  const dialog = page.getByRole('dialog', { name: title, exact: true });
  await dialog.getByRole('button', { name: rtl ? 'إغلاق' : 'Close', exact: true }).and(page.locator(':focus')).waitFor();
  assert.equal(await dialog.getAttribute('lang'), locale);
  assert.equal(await dialog.getAttribute('dir'), rtl ? 'rtl' : 'ltr');
  assert.equal(await dialog.getAttribute('id'), await trigger.getAttribute('aria-controls'));
  assert.doesNotMatch(await dialog.innerText(), /discovery\.|PRIVATE|undefined/);
  assert.ok(await dialog.locator('dt').count() >= 3);
  await auditScreen(page, topic, locale, dialog);
  await dialog.screenshot({ path: fileURLToPath(new URL('../test-results/' + topic + '-' + locale + '.png', import.meta.url)),
    animations: 'disabled' });
  await page.setViewportSize({ width: 390, height: 400 });
  await page.keyboard.press('Tab');
  await page.keyboard.press('End');
  await page.waitForFunction(() => document.activeElement.scrollTop > 0);
  assert.ok(await dialog.locator(':focus').evaluate(el => el.scrollWidth <= el.clientWidth));
  await page.keyboard.press('Escape');
  await trigger.and(page.locator(':focus')).waitFor();
  await page.setViewportSize(size);
}
