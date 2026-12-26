import { randomUUID } from 'node:crypto';
import { Client } from '@opensearch-project/opensearch';
import { readWorks } from './library.mjs';

const mappings = {
  dynamic: 'strict',
  properties: {
    documentId: { type: 'keyword' }, iabCode: { type: 'keyword' },
    titleEn: { type: 'text' }, titleAr: { type: 'text' },
    descriptionEn: { type: 'text' }, descriptionAr: { type: 'text' },
    earliestDate: { type: 'integer' }, latestDate: { type: 'integer' },
  },
};

// Offline local rebuild. Keep the old generation, and only move the alias after validation.
export async function reindex(app, node, alias) {
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(node) ||
      !/^discovery-(library|[0-9a-f]{16})-works$/.test(alias))
    throw new Error('Expected an isolated local engine and index prefix');
  const client = new Client({ node });
  const index = alias + '-' + randomUUID();
  try {
    const works = await readWorks(app, 'published');
    for (const work of works) {
      if (!work.titleAr?.trim()) {
        delete work.titleAr;
        delete work.descriptionAr;
      }
    }
    await client.indices.create({
      index, body: { settings: { number_of_replicas: 0 }, mappings },
    });
    for (let i = 0; i < works.length; i += 100) {
      const body = works.slice(i, i + 100).flatMap(work => [
        { index: { _id: work.documentId } }, work,
      ]);
      if ((await client.bulk({ index, body })).body.errors)
        throw new Error('Local bulk indexing failed before cutover');
    }
    await client.indices.refresh({ index });
    const count = (await client.count({ index })).body.count;
    if (count !== works.length) throw new Error('Local index count mismatch');
    for (let i = 0; i < works.length; i += 100) {
      const ids = works.slice(i, i + 100).map(w => w.documentId);
      const { body } = await client.mget({ index, body: { ids }, _source: false });
      if (body.docs.some((doc, j) => !doc.found || doc._id !== ids[j]))
        throw new Error('Local index ID verification failed');
    }
    const previous = (await client.indices.existsAlias({ name: alias })).body
      ? Object.keys((await client.indices.getAlias({ name: alias })).body) : [];
    if (previous.some(name => !name.startsWith(alias + '-')))
      throw new Error('Unexpected index backing the local alias');
    await client.indices.updateAliases({ body: { actions: [
      ...previous.map(name => ({ remove: { index: name, alias } })),
      { add: { index, alias } },
    ] } });
    return { index, count };
  } finally {
    await client.close();
  }
}
