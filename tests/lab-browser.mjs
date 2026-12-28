import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { auditScreen } from './acceptance/accessibility.mjs';

export async function verifyLabGuidance(page, locale, output) {
  const rtl = locale === 'ar';
  const lab = page.locator('.lab');
  const report = lab.locator('.baseline');
  const cards = report.locator('.measures > div');
  assert.equal(await cards.count(), 4);
  assert.match(await report.locator('.incomplete').innerText(), rtl ? /غير مكتمل/ : /Incomplete/);
  assert.deepEqual(await cards.locator('.direction').allTextContents(), rtl
    ? ['الأعلى أفضل', 'الأعلى أفضل', 'الأعلى أفضل', 'الأقل أفضل']
    : ['Higher is better', 'Higher is better', 'Higher is better', 'Lower is better']);
  const pair = cards.first().locator('dt');
  assert.deepEqual(await pair.allTextContents(), rtl ? ['النشط', 'المسودة'] : ['Active', 'Draft']);
  assert.equal((await pair.first().boundingBox()).x > (await pair.last().boundingBox()).x, rtl);
  assert.equal(await cards.locator('dd bdi[dir=ltr]').count(), 8);
  const triggers = lab.locator('.helpTrigger');
  assert.equal(await triggers.count(), 3);
  const size = page.viewportSize();
  const topics = [
    ['lab-help', rtl ? 'استخدام مختبر البحث' : 'Using Search Lab', /240/],
    ['grading-help', rtl ? 'تقييم نتائج البحث' : 'Grading search results', rtl ? /صلة ضعيفة/ : /Marginal/],
    ['evaluation-help', rtl ? 'قراءة تقرير التقييم' : 'Reading the evaluation report', /nDCG@10/],
  ];
  for (const [i, [topic, title, pattern]] of topics.entries()) {
    const trigger = triggers.nth(i);
    await trigger.press(i === 1 ? 'Space' : 'Enter');
    const dialog = page.getByRole('dialog', { name: title, exact: true });
    const close = dialog.getByRole('button', { name: rtl ? 'إغلاق' : 'Close', exact: true });
    await close.and(page.locator(':focus')).waitFor();
    assert.equal(await dialog.getAttribute('lang'), locale);
    assert.equal(await dialog.getAttribute('dir'), rtl ? 'rtl' : 'ltr');
    assert.equal(await dialog.getAttribute('id'), await trigger.getAttribute('aria-controls'));
    assert.match(await dialog.innerText(), pattern);
    if (i === 2) {
      assert.equal(await dialog.locator('dt').count(), 4);
      assert.equal(await dialog.locator('bdi[dir=ltr]').filter({ hasText: 'MRR' }).count(), 1);
    }
    await auditScreen(page, topic, locale, dialog);
    await dialog.screenshot({ path: fileURLToPath(new URL(topic + '-' + locale + '.png', output)), animations: 'disabled' });
    await page.setViewportSize({ width: 390, height: 480 });
    await page.keyboard.press('Tab');
    await page.keyboard.press('End');
    await page.waitForFunction(() => document.activeElement.scrollTop > 0);
    assert.ok(await dialog.locator(':focus').evaluate(el => el.scrollWidth <= el.clientWidth));
    await page.keyboard.press('Escape');
    await trigger.and(page.locator(':focus')).waitFor();
    await page.setViewportSize(size);
  }
  assert.equal(await lab.locator('.active .grade').first().inputValue(), '3');
}

export async function verifyLabGrades(page, locale, data) {
  const lab = page.locator('.lab');
  const report = lab.locator('.baseline');
  const evaluate = lab.locator('.actions .reset').last();
  const first = lab.locator('.active .grade').first();
  assert.equal(await lab.locator('.gradingHint.warning').count(), 1);
  await first.press('3');
  assert.ok(await evaluate.isDisabled());
  await lab.locator('.actions .reset').first().press('Enter');
  await lab.locator('.feedback').filter({ hasText: locale === 'ar' ? 'تم حفظ' : 'Grades saved' }).waitFor();
  await evaluate.press('Enter');
  await report.waitFor();
  assert.equal(await report.locator('.incomplete').count(), 0);
  assert.deepEqual(await report.locator('dd bdi').allTextContents(),
    ['1.000', '1.000', '1.000', '1.000', '1.000', '1.000', '0.000', '0.000']);
  const empty = { ...data.queries[0], id: 'empty', family: 'missing', query: 'Zzznonexistent123', task: 'empty' };
  await lab.locator('input[type=file]').setInputFiles({
    name: 'mixed.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ ...data, queries: [data.queries[0], empty] })),
  });
  const picker = lab.locator('.search select');
  await picker.locator('option').nth(1).waitFor({ state: 'attached' });
  await picker.selectOption('1');
  await lab.locator('.search button').press('Enter');
  await lab.locator('.active .example').waitFor();
  await evaluate.press('Enter');
  await report.locator('.incomplete').waitFor();
  assert.match(await report.locator('.incomplete').innerText(), locale === 'ar' ? /بلا نتائج/ : /no results/i);
  assert.deepEqual(await report.locator('.measures').first().locator('dd bdi').allTextContents(), Array(8).fill('0.500'));
  await report.locator('summary').press('Enter');
  assert.equal(await report.locator('details .measures').count(), 2);
  assert.equal(await report.locator('details dt').count(), 16);
  await lab.locator('.hero .reset').last().press('Enter');
  const manual = lab.locator('.search input');
  await manual.fill(empty.query);
  await manual.press('Enter');
  await lab.locator('.active .example').waitFor();
  await evaluate.press('Enter');
  await report.locator('.incomplete').waitFor();
  assert.match(await report.locator('.incomplete').innerText(), /100%|١٠٠٪/);
  assert.deepEqual(await report.locator('dd bdi').allTextContents(), [...Array(6).fill('0.000'), '1.000', '1.000']);
  console.log(locale, 'D29 keyboard help, partial and full grading, zero results and batch evaluation passed');
}
