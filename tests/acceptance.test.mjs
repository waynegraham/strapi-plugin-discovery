import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { adjudicate, prepare, study, pool } from '../scripts/study.mts';
import { capture, relevance, performanceReport } from '../scripts/gates.mts';
import { fixture } from './acceptance/fixture.mjs';

const config = { activeId: 'bm25', draftId: 'rrf', release: 'r2', corpusVersion: 'v1', querySetVersion: 'q1' };

test('D24 requires bilingual rollout screens and reports failures in the new workflows', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'discovery-scans-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const dir = join(cwd, 'test-results/accessibility');
  mkdirSync(dir, { recursive: true });
  const script = fileURLToPath(new URL('../scripts/acceptance.mjs', import.meta.url));
  const run = () => spawnSync(process.execPath, [script, 'accessibility'], { cwd }).status;
  const save = row => writeFileSync(join(dir, row.screen + '-' + row.locale + '.json'), JSON.stringify(row));
  const historical = JSON.parse(readFileSync(new URL('../docs/d24-accessibility.json', import.meta.url), 'utf8'));
  historical.rows.forEach(save);
  assert.equal(run(), 1, 'historical scans alone are incomplete');
  for (const screen of ['unsaved', 'setup', 'authority', 'rule-help', 'group-help', 'vocabulary-import', 'viewer-import', 'releases',
    'releases-help', 'review-help', 'health-help', 'traffic-help',
    'lab-help', 'grading-help', 'evaluation-help', 'fields-help', 'term-help', 'year-help', 'builder-help', 'facet-preview-help', 'field-sources', 'viewer-sources']) {
    for (const locale of ['en', 'ar']) {
      const violations = screen === 'vocabulary-import' && locale === 'ar'
        ? [{ id: 'label', impact: 'critical', nodes: 1, elements: ['input'] }] : [];
      save({ screen, locale, direction: locale === 'ar' ? 'rtl' : 'ltr',
        version: '4.12.1', passes: 1, violations, incomplete: [] });
    }
  }
  assert.equal(run(), 2);
  const report = JSON.parse(readFileSync(join(cwd, 'test-results/acceptance/accessibility.json'), 'utf8'));
  assert.equal(report.rows.length, 66);
  assert.equal(report.failures, 1);
});

function sample() {
  const { works, queries } = fixture();
  return {
    ...config,
    works: works.map(({ iabCode, titleEn, titleAr }) => ({ iabCode, titleEn, titleAr })),
    rows: queries.map(q => ({ ...q, active: [q.expected], draft: [q.expected], fallback: false })),
  };
}

test('D24 requires balanced tasks, directions, held-out families and valid independent rankings', () => {
  const input = sample();
  assert.equal(input.works.length, 1000);
  const frozen = study.parse(input);
  assert.equal(frozen.rows.filter(q => q.split === 'blind').length, 60);
  for (const change of [
    q => { q.task = 'cross'; }, q => { q.family = 'f2'; }, q => { q.query = input.rows[6].query.toUpperCase(); },
    q => { q.split = 'dev'; }, q => { q.draft = ['missing']; }, q => { q.active.push(q.active[0]); },
    q => { q.expected = undefined; }, q => { q.grade = 3; },
  ]) {
    const copy = structuredClone(input);
    change(copy.rows[0]);
    assert.equal(study.safeParse(copy).success, false);
  }
  const cross = input.rows.find(q => q.direction === 'ar-en');
  cross.language = 'en';
  cross.direction = 'en-ar';
  assert.equal(study.safeParse(input).success, false);
});

test('D24 review packets hide branch and score and require all independent judgments and adjudications', () => {
  const input = sample();
  input.rows[0].draft.push(input.works[1].iabCode);
  const { coordinator, a, b } = prepare(input);
  assert.equal(a.prompts.length, 60);
  assert.equal(a.prompts.reduce((sum, p) => sum + p.candidates.length, 0), 61);
  assert.doesNotMatch(JSON.stringify(a), /"(draft|active|rank|expected|score|family|task|direction|split|branch)"/);
  for (const packet of [a, b]) {
    assert.ok(packet.prompts.every(p => input.rows.find(q => q.query === p.query).split === 'blind'));
    for (const prompt of packet.prompts) for (const answer of prompt.candidates) answer.grade = 3;
  }
  a.reviewer = b.reviewer = 'judge1';
  assert.throws(() => adjudicate(coordinator, a, b));
  b.reviewer = 'judge2';
  const first = a.prompts[0].candidates[0];
  first.grade = null;
  const incomplete = adjudicate(coordinator, a, b);
  assert.equal(incomplete.missing, 1);
  assert.equal(incomplete.labels, null);
  first.grade = 1;
  const conflict = adjudicate(coordinator, a, b);
  assert.equal(conflict.labels, null);
  assert.equal(conflict.disagreements, 1);
  const [{ id, document }] = conflict.unresolved;
  const decision = { id, document, grade: 2, note: 'Panel checked both titles' };
  assert.throws(() => adjudicate(coordinator, a, b, [decision, decision]));
  assert.equal(adjudicate(coordinator, a, b, [decision]).labels.get(id).get(document), 2);
  first.grade = 2;
  assert.equal(adjudicate(coordinator, a, b).labels.get(id).get(document), 2);
  first.titleAr = 'تعديل';
  assert.throws(() => adjudicate(coordinator, a, b), /Candidate changed/);
});

test('D24 reports paired regressions, guards zero denominators and isolates fallback from healthy trials', () => {
  const input = sample();
  const [code, morphology, spelling] = input.rows;
  code.draft = [];
  morphology.draft = [];
  spelling.fallback = true;
  for (const q of input.rows) if (['thematic','cross'].includes(q.task)) q.active = [];
  const labels = new Map(input.rows.map(q => [q.id, new Map(pool(q).map(id => [id, 3]))]));
  const report = relevance(input, labels, 'blind');
  assert.equal(report.fallback.count, 1);
  assert.equal(report.overall.count, 59);
  assert.deepEqual(report.missingKnown, [code.id]);
  assert.equal(report.discovery.relativeGain, null);
  assert.equal(report.meetsRelevanceScreen, false);
  assert.deepEqual(report.discovery.delta95, [1, 1]);
  assert.equal(report.byDirection['ar-en'].count, 5);
  assert.equal(report.byDirection['en-ar'].count, 5);
  assert.deepEqual(report.regressions.map(r => r.id), [code.id, morphology.id]);
  assert.deepEqual(report, relevance(input, labels, 'blind'));
  labels.delete(morphology.id);
  assert.throws(() => relevance(input, labels, 'blind'));
});

test('D24 p95 uses nearest rank per mode, errors and fallback never improve a passing result', () => {
  const make = (profile, ms) => ({ id: 'q1', profile, ms, outcome: 'ok' });
  const data = { ...config, node: 'v24', engine: '3.9.0', model: 'a'.repeat(64), mappingHash: 'b'.repeat(64),
    generation: 'g24', hardware: { cpu: 'local', logical: 12, memoryGiB: 64 },
    coverage: { total: 1000, en: 980, ar: 980, vectorEn: 980, vectorAr: 980 },
    scan: { scanned: 1000, pending: 0, queued: 0, drift: 0, quarantined: 0, edges: 0, persistent: false },
    elapsedMs: 900000, clients: 10, intervalMs: 12000, cold: [make('lexical', 10000), make('hybrid', 10000)],
    changes: Array(25).fill(60000),
    samples: Array.from({ length: 375 }, (_, i) => [make('lexical', i < 357 ? 300 : 301), make('hybrid', 900)]).flat() };
  data.changes[0] = null;
  assert.equal(performanceReport(data).lexical.p95, 300);
  assert.ok(performanceReport(data).meetsLocalScreen);
  for (const change of [
    r => { r.changes[1] = 60001; }, r => { r.scan.pending++; }, r => { r.coverage.vectorEn--; },
    r => { r.samples[0].ms++; }, r => { r.samples[1].outcome = 'fallback'; },
    r => { r.samples[0].outcome = 'limited'; }, r => { r.elapsedMs--; },
  ]) {
    const copy = structuredClone(data);
    change(copy);
    assert.equal(performanceReport(copy).meetsLocalScreen, false);
  }
});

test('D24 frozen evidence reconciles the synthetic targets, timings and release decision', async () => {
  const read = async name => (await import('../docs/d24-' + name + '.json', { with: { type: 'json' } })).default;
  const load = await read('load');
  const report = await read('report');
  const { rows, codes, ...info } = capture.parse(await read('rankings'));
  const { works, queries, corpusVersion, querySetVersion } = fixture();
  assert.equal(info.corpusVersion, corpusVersion);
  assert.equal(info.querySetVersion, querySetVersion);
  for (const [key, value] of Object.entries(info)) {
    assert.deepEqual(report[key], value);
    assert.deepEqual(load[key], value);
  }
  assert.deepEqual(codes, { first: works.length, total: works.length });
  assert.deepEqual(report.codes, codes);
  const frozen = sample();
  frozen.rows = rows.map((q, i) => {
    const { active, draft, fallback, ...metadata } = q;
    for (const [key, value] of Object.entries(queries[i])) assert.equal(metadata[key], value);
    return { ...queries[i], active, draft, fallback };
  });
  const labels = new Map(frozen.rows.map(q => [q.id, new Map(pool(q).map(id => [id, q.expected === id ? 3 : 0]))]));
  for (const split of ['dev','blind'])
    assert.deepEqual(relevance(study.parse(frozen), labels, split), split === 'dev' ? report.development : report.heldOut);
  assert.equal(report.heldOut.queries, 60);
  assert.deepEqual(performanceReport(load), report.traffic);
  assert.equal(report.traffic.paired, true);
  assert.equal(report.traffic.complete, true);
  assert.equal(report.traffic.meetsLocalScreen, false);
  assert.equal(report.defaultMode, 'lexical');
  assert.equal(report.decision, 'hold');
});
