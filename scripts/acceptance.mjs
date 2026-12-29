// Local files only. Keep the coordinator file and both completed ballots private.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { adjudicate, identity, pool, prepare, study } from './study.mts';
import { capture, performanceReport, relevance, startup, workload } from './gates.mts';
import { fixture } from '../tests/acceptance/fixture.mjs';

const [command, path, ...extra] = process.argv.slice(2);
const results = resolve('test-results/acceptance');
const read = path => JSON.parse(readFileSync(path, 'utf8'));
const save = (path, value, flag = 'w') =>
  writeFileSync(path, JSON.stringify(value, null, 2) + '\n', { flag, mode: 0o600 });

function synthetic() {
  const { works, queries, corpusVersion, querySetVersion } = fixture();
  const { rows, codes, ...info } = capture.parse(read(join(results, 'rankings.json')));
  if (info.corpusVersion !== corpusVersion || info.querySetVersion !== querySetVersion ||
      rows.some((q, i) => !Object.entries(queries[i]).every(([k, v]) => q[k] === v)))
    throw new Error('Fixture mismatch');
  const frozen = study.parse({
    ...identity.strip().parse(info),
    works: works.map(({ iabCode, titleAr, titleEn }) => ({ iabCode, titleAr, titleEn })),
    rows: rows.map(q => {
      const { branch, contribution, ...ranked } = q;
      if (q.fallback !== (branch === 'lexical') || (contribution && branch !== 'hybrid'))
        throw new Error('Unexpected retrieval branch');
      return ranked;
    }),
  });
  return { frozen, info, rows, codes };
}

function summarize() {
  const { frozen, info, rows, codes } = synthetic();
  const labels = new Map(frozen.rows.map(q => [q.id, new Map(pool(q).map(id => [id, q.expected === id ? 3 : 0]))]));
  const rank = (order, id) => order.indexOf(id) + 1 || null;
  const heldOut = relevance(frozen, labels, 'blind');
  const details = rows.filter(q => q.split === 'blind').map(q => ({
    id: q.id, target: q.expected, lexicalRank: rank(q.active, q.expected), trialRank: rank(q.draft, q.expected),
    activeEmpty: !q.active.length, trialEmpty: !q.draft.length, fallback: q.fallback,
    ...(q.contribution && { contribution: q.contribution }),
  }));
  const quality = { ...info, evidence: 'synthetic-single-target', codes, heldOut, details,
    development: relevance(frozen, labels, 'dev') };
  save(join(results, 'relevance.json'), quality);
  console.log('Synthetic held-out targets', heldOut.queries, 'regressions', heldOut.regressions.length);
  if (command === 'relevance') return;
  const load = workload.parse(read(join(results, 'load.json')));
  if (Object.keys(info).some(k => !isDeepStrictEqual(info[k], load[k]))) throw new Error('Runs differ');
  const cold = startup.parse(read(join(results, 'cold.json')));
  if (Object.keys(info).some(k => !isDeepStrictEqual(info[k], cold[k]))) throw new Error('Cold run differs');
  const traffic = performanceReport(load);
  const report = { ...quality, traffic, coldProcesses: cold.probes,
    defaultMode: 'lexical', production: 'postgresql', decision: 'hold',
    outstanding: ['independent-judgments', 'staging-load', 'editorial-and-operator-sign-off'] };
  save(join(results, 'report.json'), report);
  console.log('Local performance screen', traffic.meetsLocalScreen, 'default', report.defaultMode, 'decision', report.decision);
}

function makePackets() {
  const input = path ? study.parse(read(path)) : synthetic().frozen;
  const directory = join(results, 'review-' + input.querySetVersion);
  // Avoid replacing live ballots or re-randomizing their key on a second invocation.
  if (existsSync(directory)) throw new Error('Review directory already exists');
  const packets = prepare(input);
  mkdirSync(directory, { mode: 0o700 });
  for (const [name, value] of Object.entries(packets)) save(join(directory, name + '.json'), value, 'wx');
  console.log('Prepared private coordinator.json and two independent packets in', directory);
}

function score() {
  if (!path) throw new Error('Expected a review directory');
  const file = name => join(path, name + '.json');
  const decisions = existsSync(file('decisions')) ? read(file('decisions')) : [];
  const { frozen, labels, missing, disagreements, unresolved } =
    adjudicate(read(file('coordinator')), read(file('a')), read(file('b')), decisions);
  const result = { ...identity.strip().parse(frozen), missing, disagreements, unresolved,
    heldOut: labels ? relevance(frozen, labels, 'blind') : null,
    decision: 'review-required' };
  save(file('consensus'), result);
  if (!labels) process.exitCode = 2;
  console.log('Missing pairs', missing, 'unresolved differences', unresolved.length, 'see consensus.json');
}

function accessibility() {
  const screens = ['playground','unsaved','languages','vocabulary','rule-help','group-help','profiles','lab',
    'releases-help', 'review-help', 'health-help', 'traffic-help',
    'lab-help','grading-help','evaluation-help','fields','fields-help','term-help','year-help','builder-help','facet-preview-help', 'field-sources', 'viewer-sources',
    'setup','authority','vocabulary-import','viewer-import','releases','fusion','paging','health','pilot','pilot-fallback'];
  const issue = z.strictObject({ id: z.string(), impact: z.string().nullable(), nodes: z.int().positive(), elements: z.array(z.string()) });
  const rows = screens.flatMap(screen => ['en','ar'].map(locale => z.strictObject({
    screen: z.literal(screen), locale: z.literal(locale), version: z.literal('4.12.1'),
    direction: z.literal(locale === 'en' ? 'ltr' : 'rtl'), passes: z.int().positive(),
    violations: z.array(issue), incomplete: z.array(issue),
  }).parse(read(resolve('test-results/accessibility', screen + '-' + locale + '.json')))));
  const failures = rows.filter(r => r.violations.length).length;
  const manual = rows.filter(r => r.incomplete.length).length;
  save(join(results, 'accessibility.json'), { failures, manual, rows });
  console.log('Scans', rows.length, 'with violations', failures, 'with incomplete rules', manual);
  if (failures) process.exitCode = 2;
}

try {
  if (extra.length || (path && !['prepare', 'score'].includes(command))) throw new Error();
  mkdirSync(results, { recursive: true });
  if (['relevance','report'].includes(command)) summarize();
  else if (command === 'prepare') makePackets();
  else if (command === 'score') score();
  else if (command === 'accessibility') accessibility();
  else throw new Error();
} catch (error) {
  // Schema errors can contain private judgments or queries. Print field paths only.
  if (error instanceof z.ZodError) console.error('Invalid fields', error.issues.slice(0, 4).map(i => i.path.join('.')));
  console.error('D24 requires valid matching input files. See docs/D24.md for commands and private output paths.');
  process.exitCode = 1;
}
