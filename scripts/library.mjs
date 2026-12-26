import { isDeepStrictEqual } from 'node:util';

export const uid = 'api::work.work';
export const fields = [
  'iabCode', 'titleEn', 'titleAr', 'descriptionEn', 'descriptionAr', 'earliestDate', 'latestDate',
];

export async function readWorks(app, status) {
  const records = await app.documents(uid).findMany({ status, fields: [...fields], limit: -1 });
  return records.map(({ documentId, ...data }) => ({
    documentId, ...Object.fromEntries(fields.map(key => [key, data[key] ?? null])),
  }));
}

// A frozen seed is either empty or already an exact match. Do not merge local editorial changes.
export async function importWorks(app, works) {
  const expected = new Map(works.map(w => [w.documentId, w]));
  async function verify() {
    for (const status of ['draft', 'published']) {
      const records = await readWorks(app, status);
      if (records.length !== expected.size || new Set(records.map(r => r.documentId)).size !== expected.size ||
          records.some(record => !isDeepStrictEqual(record, expected.get(record.documentId))))
        throw new Error('Local Works differ from this snapshot. No changes applied.');
    }
  }
  return app.db.transaction(async () => {
    if (await app.db.query(uid).count()) {
      await verify();
      return 0;
    }
    for (const data of works) {
      const saved = await app.documents(uid).create({ data: { ...data }, status: 'published' });
      if (saved.documentId !== data.documentId) throw new Error('Source identity was not preserved');
    }
    await verify();
    return works.length;
  });
}
