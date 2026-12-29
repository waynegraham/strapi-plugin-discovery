import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { auditScreen } from './acceptance/accessibility.mjs';

export async function verifyFieldHelp(page, locale, output, topic) {
  const rtl = locale === 'ar';
  const [panel, title, pattern] = {
    'fields-help': ['sources', rtl ? 'اختيار عوامل التصفية' : 'Choosing search filters', rtl ? /إعادة الضبط/ : /Reset/],
    'term-help': ['controls', rtl ? 'إعداد قائمة القيم' : 'Setting up a list of values', rtl ? /١٠٠/ : /100/],
    'year-help': ['controls', rtl ? 'تحديد نطاق السنوات' : 'Setting the year range', rtl ? /١٤٩٠/ : /1490/],
    'builder-help': ['controls', rtl ? 'إعداد عامل تصفية مخصص' : 'Setting up a custom facet', /Creator/],
    'facet-preview-help': ['sample', rtl ? 'قراءة معاينة التصفية' : 'Reading the filter preview',
      rtl ? /مرة واحدة/ : /once per value/],
  }[topic];
  const trigger = page.locator('.editor .' + panel).getByRole('button', {
    name: (rtl ? 'مساعدة' : 'Help') + ' · ' + title, exact: true,
  });
  assert.equal(await trigger.count(), 1, title);
  await trigger.press(panel === 'controls' ? 'Space' : 'Enter');
  const dialog = page.getByRole('dialog', { name: title, exact: true });
  const close = dialog.getByRole('button', { name: rtl ? 'إغلاق' : 'Close', exact: true });
  await close.and(page.locator(':focus')).waitFor();
  assert.equal(await dialog.getAttribute('lang'), locale);
  assert.equal(await dialog.getAttribute('dir'), rtl ? 'rtl' : 'ltr');
  // The modal hides the trigger from the accessibility tree while open.
  assert.equal(await dialog.getAttribute('id'), await page.locator('.editor .' + panel + ' .helpTrigger').getAttribute('aria-controls'));
  const content = await dialog.innerText();
  assert.match(content, pattern);
  if (topic === 'fields-help') assert.doesNotMatch(content, /Save draft|حفظ المسودة|Add facet|إضافة عامل تصفية/);
  if (topic === 'year-help') assert.doesNotMatch(content, /Maximum values|الحد الأقصى للقيم/);
  if (topic === 'builder-help') {
    assert.deepEqual(await dialog.locator('bdi[dir=ltr]').allTextContents(),
      ['agentCredits.agent', 'agent_role.labelEn', 'Creator']);
  }
  await auditScreen(page, topic, locale, dialog);
  await dialog.screenshot({ path: fileURLToPath(new URL(topic + '-' + locale + '.png', output)), animations: 'disabled' });
  const size = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 480 });
  await page.keyboard.press('Tab');
  const guide = dialog.locator(':focus');
  assert.ok(await guide.evaluate(el => el.scrollWidth <= el.clientWidth));
  if (await guide.evaluate(el => el.scrollHeight > el.clientHeight)) {
    await page.keyboard.press('End');
    await page.waitForFunction(() => document.activeElement.scrollTop > 0);
  }
  await page.keyboard.press('Escape');
  await trigger.and(page.locator(':focus')).waitFor();
  await page.setViewportSize(size);
  console.log(locale, topic, 'keyboard, language, narrow layout and focus return passed');
}

export async function verifyFieldList(page, locale, labels) {
  const editor = page.locator('.editor');
  const picks = editor.locator('.pick');
  const eyes = editor.locator('button.visibility');
  const displayed = editor.locator('.exampleGroup strong');
  const focus = page.locator(':focus');
  assert.equal(await eyes.count(), 7, 'Every approved field has a visibility button');
  assert.ok(await eyes.nth(2).isDisabled(), 'A field outside the snapshot cannot be enabled');
  assert.equal((await picks.first().boundingBox()).x < (await eyes.first().boundingBox()).x, locale === 'en');
  await picks.first().dragTo(picks.nth(1));
  await displayed.first().waitFor();
  assert.deepEqual((await displayed.allTextContents()).slice(0, 2), [labels[1], labels[0]]);
  assert.equal(await picks.nth(1).getAttribute('aria-pressed'), 'true');
  await picks.nth(1).press('Alt+ArrowUp');
  await picks.first().and(focus).waitFor();
  await displayed.first().waitFor();
  assert.deepEqual(await displayed.allTextContents(), labels);
  await page.keyboard.press('Tab');
  await eyes.first().and(focus).waitFor();
  await page.keyboard.press('Space');
  await displayed.first().waitFor();
  assert.equal(await eyes.first().getAttribute('aria-pressed'), 'false');
  assert.equal(await editor.getByRole('switch').isChecked(), false);
  assert.deepEqual(await displayed.allTextContents(), labels.slice(1));
  await eyes.first().press('Enter');
  await displayed.first().waitFor();
  assert.deepEqual(await displayed.allTextContents(), labels);
  console.log(locale, 'D12 drag, keyboard reordering, visibility, unavailable fields and preview passed');
}

export async function verifyFieldSources(page, locale, local = false) {
  const rtl = locale === 'ar';
  const editor = page.locator('.editor');
  const name = rtl ? 'إدارة الحقول المعتمدة' : 'Manage approved fields';
  const trigger = editor.getByRole('button', { name, exact: true });
  const add = editor.locator('.addFacet');
  await trigger.waitFor();
  assert.equal(await add.isDisabled(), local);
  const dialog = page.getByRole('dialog', { name, exact: true });
  const source = local ? 'agentCredits.agent' : 'titleEn';
  const select = dialog.locator('button[data-path="' + source + '"]');
  await trigger.press('Enter');
  await select.press('Space');
  assert.equal(await dialog.getAttribute('dir'), rtl ? 'rtl' : 'ltr');
  assert.equal(await dialog.getAttribute('lang'), locale);
  assert.equal(await select.getAttribute('aria-pressed'), 'true');
  assert.equal(await select.locator('bdi').getAttribute('dir'), 'ltr');
  if (local) {
    await dialog.locator('.bindingBuilder select').last().selectOption('agent_role.labelEn');
    assert.ok(await dialog.locator('.approveSource').isDisabled());
    await dialog.locator('.bindingBuilder input').fill('Maker');
  }
  await dialog.locator('.sampleSource').press('Enter');
  const values = dialog.locator('.sourceValues');
  await values.waitFor();
  assert.doesNotMatch(await values.innerText(), /PRIVATE/);
  if (local) {
    assert.match(await values.innerText(), /Salīm/);
    assert.match(await values.innerText(), /سليم/);
  }
  const screen = local ? 'viewer-sources' : 'field-sources';
  await auditScreen(page, screen, locale, dialog);
  await dialog.screenshot({ path: fileURLToPath(new URL('../test-results/' + screen + '-' + locale + '.png', import.meta.url)),
    animations: 'disabled' });
  const size = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 480 });
  assert.ok(await dialog.locator('.manageBody').evaluate(el => el.scrollWidth <= el.clientWidth));
  await page.setViewportSize(size);
  await dialog.locator('.approveSource').press('Enter');
  await dialog.locator('.sourceSaved').waitFor();
  await page.keyboard.press('Escape');
  await trigger.and(page.locator(':focus')).waitFor();
  await add.press('Enter');
  const builder = editor.locator('.bindingBuilder');
  await builder.waitFor();
  assert.equal(await builder.locator('select').first().inputValue(), source);
  assert.ok(await builder.locator('.paired select').first().isDisabled());
  if (local) {
    assert.equal(await builder.locator('input').inputValue(), 'Maker');
    assert.ok(await builder.locator('input').isDisabled());
  }
  await editor.locator('input[lang=en]').fill('My filter');
  await editor.locator('input[lang=ar]').fill('عامل التصفية');
  await editor.locator('.exampleGroup strong').last().filter({ hasText: /My filter|عامل التصفية/ }).waitFor();
  await trigger.press('Space');
  await select.press('Enter');
  if (local) {
    await dialog.locator('.bindingBuilder select').last().selectOption('');
    await dialog.getByRole('checkbox').press('Space');
    await dialog.locator('.approveSource').press('Enter');
    await dialog.locator('.sourceSaved').waitFor();
    await page.keyboard.press('Escape');
    await trigger.and(page.locator(':focus')).waitFor();
    await editor.getByRole('alert').waitFor();
    await builder.locator('.link').press('Enter');
    await editor.locator('.exampleGroup strong').last().filter({ hasText: /My filter|عامل التصفية/ }).waitFor();
    assert.equal(await builder.locator('input').count(), 0);
    await trigger.press('Enter');
    await select.press('Space');
  }
  const remove = dialog.locator('.removeSource');
  assert.ok(await remove.isDisabled(), 'Confirm before affecting a pending edit');
  await dialog.getByRole('checkbox').press('Space');
  await remove.press('Enter');
  await dialog.locator('.sourceSaved').waitFor();
  await page.keyboard.press('Escape');
  await trigger.and(page.locator(':focus')).waitFor();
  await editor.getByRole('alert').waitFor();
  assert.ok(await editor.locator('.persist').isDisabled());
  assert.equal(await editor.locator('input[lang=en]').inputValue(), 'My filter');
  await editor.locator('.customFoot button').press('Enter');
  await editor.locator('.exampleGroup').first().waitFor();
  assert.equal(await add.isDisabled(), local);
  console.log(locale, screen, 'approval, bilingual sample, locked settings, removal, focus return and narrow layout passed');
}
