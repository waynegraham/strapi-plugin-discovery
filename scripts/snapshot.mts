import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';

const digest = z.string().regex(/^[a-f0-9]{64}$/);
const selected = z.object({ id: z.string().regex(/^[0-9A-Za-z-]{1,100}$/), sha256: digest });
const rawFiles = ['manifest.json', 'works.en.jsonl', 'works.ar.jsonl'] as const;
const schemaVersion = z.literal('almadar-search-work-v1');
const manifest = z.object({
  formatVersion: z.literal(1), schemaVersion,
  sourceSnapshot: z.object({
    id: z.string(), localeMode: z.literal('paired-fields'),
    checksums: z.record(z.enum(rawFiles), digest),
  }),
  works: z.object({ file: z.literal('works.jsonl'), count: z.int().positive(), sha256: digest }),
});
const dataset = z.object({ recordCount: z.int().positive() });
const rawManifest = z.object({
  snapshotId: z.string(), schemaVersion: z.literal('almadar-work-v1'),
  extraction: z.object({ status: z.literal('published'), localeMode: z.literal('paired-fields') }),
  datasets: z.object({ 'works.en.jsonl': dataset, 'works.ar.jsonl': dataset }),
});

const required = z.string().max(255).refine(s => s.trim().length > 0);
const plainText = z.object({ en: z.string().nullable(), ar: z.string().nullable() });
const record = z.object({
  dataset: z.enum(['works.en.jsonl', 'works.ar.jsonl']),
  publishedAt: z.iso.datetime({ offset: true }),
});
const row = z.object({
  schemaVersion, documentId: z.string().regex(/^[a-z0-9]{24}$/), iabCode: required,
  titles: z.object({ en: required, ar: required.nullable() }),
  descriptions: z.object({ plainText }),
  dates: z.tuple([z.object({
    earliestYear: z.int32().nullable(), latestYear: z.int32().nullable(),
    state: z.enum(['unknown', 'range', 'single-year-bounds', 'earliest-only', 'latest-only']),
  })]),
  provenance: z.object({ snapshotId: z.string(), records: z.tuple([record, record]) }),
});

// Only this adapter knows the paired AlMadar field names. Do not spread a source row into Strapi.
export function project(value: unknown, id: string) {
  const result = row.safeParse(value);
  if (!result.success) throw new Error('Invalid Work fields or missing publication evidence');
  const { documentId, iabCode, titles, descriptions, dates: [date], provenance } = result.data;
  if (provenance.snapshotId !== id || provenance.records[0].dataset === provenance.records[1].dataset)
    throw new Error('Inconsistent Work provenance');
  if (date.earliestYear !== null && date.latestYear !== null && date.earliestYear > date.latestYear)
    throw new Error('Reversed date range');
  return {
    documentId, iabCode, titleEn: titles.en, titleAr: titles.ar,
    descriptionEn: descriptions.plainText.en,
    descriptionAr: titles.ar ? descriptions.plainText.ar : null,
    earliestDate: date.earliestYear, latestDate: date.latestYear,
  };
}

function checkedFile(file: string, expected: string) {
  const bytes = readFileSync(file);
  if (createHash('sha256').update(bytes).digest('hex') !== expected)
    throw new Error('Snapshot checksum mismatch');
  return bytes;
}

function json(text: string) {
  try { return JSON.parse(text); }
  catch { throw new Error('Invalid JSON in local snapshot'); }
}

export function readSnapshot(root: string) {
  const { id, sha256 } = selected.parse(json(readFileSync(join(root, 'snapshot.json'), 'utf8')));
  const normalized = join(root, 'normalized', id);
  const raw = join(root, 'snapshots', id);
  const meta = manifest.parse(json(checkedFile(join(normalized, 'manifest.json'), sha256).toString()));
  if (meta.sourceSnapshot.id !== id) throw new Error('Snapshot ID mismatch');
  const checks = meta.sourceSnapshot.checksums;
  const expected = rawFiles.map(file => checks[file] + '  ' + file).join('\n');
  if (readFileSync(join(raw, 'checksums.sha256'), 'utf8').trim().replaceAll('\r', '') !== expected)
    throw new Error('Source checksums disagree');
  for (const file of rawFiles) {
    const bytes = checkedFile(join(raw, file), checks[file]);
    if (file === 'manifest.json') {
      const source = rawManifest.parse(json(bytes.toString()));
      if (source.snapshotId !== id ||
          Object.values(source.datasets).some(d => d.recordCount !== meta.works.count))
        throw new Error('Source counts or ID disagree');
    }
  }
  const content = checkedFile(join(normalized, meta.works.file), meta.works.sha256);
  const works = content.toString().trimEnd().split(/\r?\n/).map((line, i) => {
    try { return project(json(line), id); }
    catch { throw new Error('Invalid or unpublished Work at line ' + (i + 1)); }
  });
  if (works.length !== meta.works.count || new Set(works.map(w => w.documentId)).size !== works.length)
    throw new Error('Work count mismatch or duplicate source document ID');
  return works;
}
