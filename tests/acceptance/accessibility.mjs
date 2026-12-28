import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import axe from 'axe-core';

// Scan the settled screen reached by keyboard, preserving the current focus.
// Keep rule identifiers, counts and element types. No page text or form data in reports.
export async function auditScreen(page, screen, locale, scope) {
  if (process.env.DISCOVERY_A11Y !== '1') return;
  const pilot = screen.startsWith('pilot');
  const root = scope ?? page.locator(pilot ? '.search-page__results' : 'main > [lang]');
  await root.waitFor();
  await page.evaluate(async () => {
    await document.fonts.ready;
    const finite = document.getAnimations().filter(a =>
      a.playState === 'running' && a.effect?.getComputedTiming().endTime <= 5000);
    await Promise.allSettled(finite.map(a => a.finished));
  });
  if (!await page.evaluate(() => Boolean(window.axe))) await page.evaluate(axe.source);
  const result = await root.evaluate(async (element, pilot) => {
    const region = pilot ? element.closest('main') ?? element.parentElement : element;
    const tags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
    const report = await window.axe.run(region, { elementRef: true, runOnly: { type: 'tag', values: tags } });
    const contrast = report.violations.find(item => item.id === 'color-contrast');
    const details = contrast?.nodes.map(node => ({
      selector: node.target, ratio: node.any.find(check => check.id === 'color-contrast')?.data?.contrastRatio,
    }));
    const issues = rows => rows.map(({ id, impact, nodes }) => {
      const elements = nodes.map(({ element }) => {
        const container = element.closest('[class]');
        const token = container && [...container.classList].find(name => /^[a-z][a-z0-9_-]*$/.test(name));
        return element.localName + (token ? ' in .' + token : '');
      });
      return { id, impact, nodes: nodes.length, elements: [...new Set(elements)].sort() };
    });
    return { details, version: report.testEngine.version, direction: getComputedStyle(region).direction,
      passes: report.passes.length, violations: issues(report.violations), incomplete: issues(report.incomplete) };
  }, pilot);
  if (result.details) console.log(screen, locale, 'contrast', result.details);
  delete result.details;
  assert.ok(result.passes > 0);
  assert.equal(result.direction, locale === 'ar' ? 'rtl' : 'ltr');
  const output = new URL('../../test-results/accessibility/', import.meta.url);
  mkdirSync(output, { recursive: true });
  writeFileSync(new URL(screen + '-' + locale + '.json', output), JSON.stringify({ screen, locale, ...result }, null, 2));
  console.log('D24', screen, locale, 'axe rules passed', result.passes, 'violations', result.violations);
}
