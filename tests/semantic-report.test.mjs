import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import plugin from 'strapi-plugin-discovery/strapi-server';
import fixture from './fixtures/semantic.json' with { type: 'json' };
import first from '../docs/d19-3.9.0.json' with { type: 'json' };
import second from '../docs/d19-3.10.1.json' with { type: 'json' };
import e5 from '../inference/model.json' with { type: 'json' };
import bge from '../inference/bge.json' with { type: 'json' };

const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const fingerprint = value => digest(Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])));

test('frozen D19 evidence matches the fixture, models, exhaustive sample and per-query ranks', () => {
  assert.deepEqual(first.targets, second.targets);
  assert.deepEqual(first.comparisons, second.comparisons);
  const { evaluate } = plugin.services.evaluation();
  const { corpusVersion, querySetVersion, groups } = fixture;
  for (const report of [first, second]) {
    assert.equal(report.fixtureSha256, digest(fixture));
    assert.equal(report.models.e5.fingerprint, fingerprint(e5));
    assert.equal(report.models.bge.fingerprint, fingerprint({ ...e5, ...bge }));
    assert.equal(report.targets.length, groups.flat().length);
    for (const trial of Object.values(report.trials)) {
      assert.equal(trial.filteredRecall5, 1);
      assert.equal(trial.worstRecall5, 1);
      assert.equal(trial.searchMs.n, report.targets.length);
    }
    // With exactly one relevant target, its rank fully determines these metrics.
    for (const pair of report.comparisons) {
      const queries = report.targets.map(({ id, language, ranks }, i) => {
        const [en, ar, expected, query] = groups.flat()[i];
        assert.equal(language, expected);
        const order = key => ranks[key] ? Array.from({ length: ranks[key] },
          (_, n) => n + 1 === ranks[key] ? id : 'other' + n) : [];
        const direction = !en ? 'en-ar' : !ar ? 'ar-en' : undefined;
        return { id, language, query, family: id, split: 'dev', direction,
          task: direction ? 'cross-language' : language === 'mixed' ? 'mixed-script' : 'thematic',
          active: order(pair.first), draft: order(pair.second), judgments: [{ documentId: id, grade: 3 }] };
      });
      const result = evaluate({ corpusVersion, querySetVersion, release: 'd19',
        activeId: pair.first, draftId: pair.second, queries });
      for (const side of ['active', 'draft', 'delta']) assert.deepEqual(result.overall[side], pair.overall[side]);
      for (const key of ['byLanguage', 'byDirection', 'byTask']) {
        for (const [i, row] of result[key].entries()) {
          const original = pair[key][i];
          assert.equal(row.value, original.value);
          for (const side of ['active', 'draft', 'delta']) assert.deepEqual(row[side], original[side]);
        }
      }
    }
  }
});
