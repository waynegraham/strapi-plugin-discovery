import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { project, readSnapshot } from '../scripts/snapshot.mts';

const id = 'synthetic';
const schemaVersion = 'almadar-search-work-v1';
const row = {
  schemaVersion, documentId: 'a'.repeat(24), iabCode: 'TEST-001',
  titles: { en: 'Manuscript', ar: 'مَخْطُوط' },
  descriptions: { plainText: { en: null, ar: 'نص' }, original: { ar: '<p>نص</p>' } },
  dates: [{ earliestYear: 1500, latestYear: null, state: 'earliest-only' }],
  provenance: { snapshotId: id, records: ['en', 'ar'].map(lang => ({
    dataset: 'works.' + lang + '.jsonl', publishedAt: '2026-01-01T00:00:00Z',
  })) },
  reviewNotes: 'private', iiif: [{ visible: false }],
};

test('adapter keeps original text and IDs, excludes HTML, relations and private fields', () => {
  assert.deepEqual(project(row, id), {
    documentId: row.documentId, iabCode: 'TEST-001', titleEn: 'Manuscript', titleAr: 'مَخْطُوط',
    descriptionEn: null, descriptionAr: 'نص', earliestDate: 1500, latestDate: null,
  });
  assert.equal(project({ ...row, titles: { en: 'Title', ar: null } }, id).descriptionAr, null);
});

test('rejects missing publication, mismatched source and invalid dates', () => {
  const draft = structuredClone(row);
  draft.provenance.records[0].publishedAt = null;
  assert.throws(() => project(draft, id));
  assert.throws(() => project(row, 'other'));
  assert.throws(() => project({ ...row, dates: [{ earliestYear: 2, latestYear: 1, state: 'range' }] }, id));
});

function fixture(t, rows) {
  const root = mkdtempSync(join(tmpdir(), 'discovery-fixture-'));
  t.after(() => rmSync(root, { recursive: true }));
  const raw = join(root, 'snapshots', id);
  const normalized = join(root, 'normalized', id);
  for (const path of [raw, normalized]) mkdirSync(path, { recursive: true });
  function write(path, content) {
    writeFileSync(path, content);
    return createHash('sha256').update(content).digest('hex');
  }
  const dataset = { recordCount: rows.length };
  const checksums = {
    'manifest.json': write(join(raw, 'manifest.json'), JSON.stringify({
      snapshotId: id, schemaVersion: 'almadar-work-v1',
      extraction: { status: 'published', localeMode: 'paired-fields' },
      datasets: { 'works.en.jsonl': dataset, 'works.ar.jsonl': dataset },
    })),
    'works.en.jsonl': write(join(raw, 'works.en.jsonl'), '{}'),
    'works.ar.jsonl': write(join(raw, 'works.ar.jsonl'), '{}'),
  };
  write(join(raw, 'checksums.sha256'), Object.entries(checksums).map(([k, v]) => v + '  ' + k).join('\n'));
  const sha256 = write(join(normalized, 'works.jsonl'), rows.map(r => JSON.stringify(r)).join('\n'));
  const hash = write(join(normalized, 'manifest.json'), JSON.stringify({
    formatVersion: 1, schemaVersion, sourceSnapshot: { id, localeMode: 'paired-fields', checksums },
    works: { file: 'works.jsonl', count: rows.length, sha256 },
  }));
  write(join(root, 'snapshot.json'), JSON.stringify({ id, sha256: hash }));
  return root;
}

test('offline preflight verifies the canonical and raw files and rejects duplicate IDs', t => {
  const root = fixture(t, [row]);
  assert.equal(readSnapshot(root).length, 1);
  writeFileSync(join(root, 'normalized', id, 'works.jsonl'), '{}');
  assert.throws(() => readSnapshot(root), /checksum/);
  const changed = fixture(t, [row]);
  writeFileSync(join(changed, 'snapshots', id, 'works.ar.jsonl'), 'changed');
  assert.throws(() => readSnapshot(changed), /checksum/);
  assert.throws(() => readSnapshot(fixture(t, [row, row])), /duplicate/);
});
