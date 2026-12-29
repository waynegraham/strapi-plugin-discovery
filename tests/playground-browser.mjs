import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { auditScreen } from './acceptance/accessibility.mjs';

function playground(page, locale, origin) {
  const matches = page.locator('.matches');
  const filters = page.locator('.filters');
  const input = page.locator('.hero input[type=search]');
  const languages = matches.locator('.languages button');
  const pager = matches.locator('.pager button');
  const discard = matches.getByRole('button', { name: locale === 'ar' ? 'تجاهل التغييرات' : 'Discard changes' });
  const pending = async () => {
    assert.equal(await matches.locator('.pager button:enabled').count(), 0, 'Block paging with pending edits');
    assert.equal(await matches.locator('.languages button:disabled').count(), 2);
    assert.ok(await discard.isVisible());
    assert.match((await matches.getByRole('status').allTextContents()).join(' '),
      locale === 'ar' ? /البحث السابق/ : /previous search/i);
  };
  const submit = async (control, status = 200) => {
    const ready = page.waitForResponse(origin + '/discovery/preview');
    await control.press('Enter');
    const response = await ready;
    assert.equal(response.status(), status);
    await page.locator('.matches[aria-busy=false]').waitFor();
    const request = response.request().postDataJSON();
    if (status === 200 && !request.snapshot) assert.equal(request.page, 1);
    return { request, data: await response.json() };
  };
  return { matches, filters, input, languages, pager, discard, pending, submit };
}

export async function verifyKeywordEdits(page, locale, origin) {
  const { matches, filters, input, languages, pager, discard, pending, submit } = playground(page, locale, origin);
  const years = filters.getByRole('spinbutton');
  const checkbox = filters.getByRole('checkbox').first();
  const apply = filters.locator('.apply');
  await input.fill('MS-1201');
  await pending();
  await input.fill('');
  assert.ok(await pager.last().isEnabled());
  await checkbox.press('Space');
  await pending();
  await checkbox.press('Space');
  assert.ok(await pager.last().isEnabled());
  await years.first().fill('1450');
  await pending();
  await apply.press('Enter');
  await matches.getByRole('alert').waitFor();
  await discard.press('Enter');
  assert.equal(await years.first().inputValue(), '');
  assert.ok(await pager.last().isEnabled());
  await years.last().fill('1500');
  await pending();
  await discard.press('Enter');

  // An unknown token follows the same restart path as an expired keyword snapshot.
  await page.route('**/discovery/preview', route => route.continue({
    postData: JSON.stringify({ ...route.request().postDataJSON(), snapshot: '00000000-0000-4000-8000-000000000000' }),
  }), { times: 1 });
  await submit(pager.last(), 409);
  await matches.locator('.toolbar h3:focus').waitFor();
  assert.equal(await matches.locator('.record').count(), 0);
  const retry = await submit(matches.getByRole('alert').getByRole('button'));
  assert.equal(retry.request.snapshot, undefined);
  assert.equal(retry.request.profile, 'lexical');
  assert.equal(retry.data.meta.total, 13);
  await submit(pager.last());
  await matches.locator('.toolbar h3:focus').waitFor();
  await input.fill('MS-1201');
  await pending();
  assert.ok(await pager.first().isDisabled());
  await checkbox.press('Space');
  const empty = await submit(apply);
  assert.deepEqual(empty.request.filters, { institutionIds: ['i0'] });
  assert.equal(empty.request.snapshot, undefined);
  assert.equal(empty.data.meta.total, 0);
  // The previous label must disappear as soon as it is absent from the response.
  assert.doesNotMatch(await filters.innerText(), /Royal Library|المكتبة الملكية/);
  assert.ok(await filters.getByRole('checkbox', { name: /i0/ }).isChecked());
  const cleared = await submit(filters.locator('.link'));
  assert.deepEqual(cleared.request.filters, {});
  assert.equal(cleared.request.query, 'MS-1201');
  assert.equal(await matches.locator('.code').textContent(), 'MS-1201');
  await input.fill('nonsense99999');
  await submit(input);
  const reset = await submit(matches.locator('.empty button'));
  assert.equal(reset.request.query, '');
  assert.equal(reset.request.profile, 'lexical');
  assert.equal(reset.data.meta.total, 13);
  assert.equal(await languages.first().isEnabled(), true);
  console.log(locale, 'D26/D30 keyword edits, validation, discard, absent label, clear and restart passed');
}

export async function verifyRankedEdits(page, locale, origin) {
  const { matches, filters, input, languages, pager, discard, pending, submit } = playground(page, locale, origin);
  const shared = filters.locator('label').filter({ hasText: 'Shared name' });
  const ids = await shared.locator('bdi[dir=ltr]').allTextContents();
  assert.equal(new Set(ids).size, 2, 'Each shared name has a visible ID');
  for (const id of ids) {
    assert.equal(await filters.getByRole('checkbox', { name: new RegExp('Shared name.*' + id) }).count(), 1);
  }
  assert.deepEqual(await shared.locator('small').allTextContents(), Array(2).fill(new Intl.NumberFormat(locale).format(1)));
  assert.equal(await filters.locator('label').filter({ hasText: /Ornament|زخرفة/ }).locator('bdi').count(), 1);
  const selector = page.locator('.profileSelect');
  await selector.selectOption('lexical');
  await pending();
  await discard.press('Enter');
  assert.equal(await selector.inputValue(), 'hybrid');
  await submit(pager.last());
  await matches.locator('.toolbar h3:focus').waitFor();
  const words = locale === 'ar' ? 'مزخرفة' : 'Lacquer';
  await input.fill(words);
  await pending();
  const result = await submit(input);
  assert.equal(result.request.snapshot, undefined);
  assert.equal(result.data.meta.effectiveMode, 'hybrid');
  assert.equal(result.data.meta.page, 1);
  assert.equal(await matches.locator('h4 mark').first().textContent(), words);
  assert.equal(await matches.locator('.toolbar h3 span').textContent(), new Intl.NumberFormat(locale).format(result.data.meta.total));
  const boxes = shared.getByRole('checkbox');
  await boxes.first().press('Space');
  // Other institutions can sort between these two randomly assigned IDs.
  const limit = await filters.getByRole('checkbox').count();
  for (let i = 0; i < limit && !(await boxes.last().evaluate(el => document.activeElement === el)); i++) {
    await page.keyboard.press('Tab');
  }
  assert.ok(await boxes.last().evaluate(el => document.activeElement === el));
  await page.keyboard.press('Space');
  await pending();
  assert.equal(await matches.locator('h4 mark').first().textContent(), words);
  await auditScreen(page, 'playground-edits', locale);
  await page.screenshot({ path: fileURLToPath(new URL('../test-results/playground-edits-' + locale + '.png', import.meta.url)),
    animations: 'disabled' });
  const desktop = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 844 });
  for (const section of [filters, matches]) assert.ok(await section.evaluate(el => el.scrollWidth <= el.clientWidth));
  assert.ok(await shared.evaluateAll(rows => rows.every(row => row.scrollWidth <= row.clientWidth)));
  await page.setViewportSize(desktop);
  const both = await submit(filters.locator('.apply'));
  assert.deepEqual(both.request.filters.institutionIds, ids);
  assert.deepEqual(both.data.items.map(item => item.identifier).sort(), ['VOC-1', 'VOC-2']);
  await boxes.first().press('Space');
  await pending();
  await boxes.first().press('Space');
  assert.equal(await discard.count(), 0, 'The same selection in a different order is already applied');
  const other = await submit(locale === 'ar' ? languages.first() : languages.last());
  assert.equal(other.request.locale, locale === 'ar' ? 'en' : 'ar');
  assert.deepEqual(other.request.filters.institutionIds.sort(), [...ids].sort());
  assert.deepEqual(await shared.locator('bdi[dir=ltr]').allTextContents(), ids);
  assert.equal(await shared.locator('input:checked').count(), 2);
  const works = [];
  for (const id of ids) {
    const cleared = await submit(filters.locator('.link'));
    assert.equal(cleared.request.profile, 'hybrid');
    assert.equal(cleared.request.query, words);
    assert.equal(await filters.locator('input:checked').count(), 0);
    await filters.getByRole('checkbox', { name: new RegExp(id) }).press('Space');
    const single = await submit(filters.locator('.apply'));
    assert.deepEqual(single.request.filters.institutionIds, [id]);
    assert.equal(single.data.meta.total, 1);
    works.push(await matches.locator('.code').textContent());
  }
  assert.deepEqual(works.sort(), ['VOC-1', 'VOC-2']);
  // Neither VOC Work is dated. A year filter gives an empty ranked search.
  const years = filters.getByRole('spinbutton');
  await years.first().fill('1500');
  await years.last().fill('1520');
  const empty = await submit(filters.locator('.apply'));
  assert.deepEqual(empty.request.filters.year, [1500, 1520]);
  assert.equal(empty.data.meta.total, 0);
  const reset = await submit(matches.locator('.empty button'));
  assert.equal(reset.request.query, '');
  assert.deepEqual(reset.request.filters, {});
  assert.equal(reset.request.locale, other.request.locale);
  assert.equal(await selector.inputValue(), 'lexical');
  assert.equal(await matches.locator('.candidateScope, mark').count(), 0);
  console.log(locale, 'D26/D30 distinct fallback labels, independent selections, language, ranked edits and clear passed');
}
