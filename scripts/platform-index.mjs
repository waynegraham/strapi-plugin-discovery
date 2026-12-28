import { readFileSync } from 'node:fs';
import { Parser } from 'htmlparser2';
import { Client } from '@opensearch-project/opensearch';
import { z } from 'zod';
import { buildIndex } from './reindex.mjs';

export const query = readFileSync(new URL('platform-works.sql', import.meta.url), 'utf8');
const kinds = ['institution', 'gallery', 'edition', 'workType', 'material', 'theme', 'agent', 'story', 'media', 'iiifAsset'];
const id = z.string().min(1).max(255);
const relation = z.strictObject({
  kind: z.enum(kinds), documentId: id, labelEn: z.string().optional(), labelAr: z.string().optional(),
  roleId: id.optional(), roleEn: z.string().optional(), roleAr: z.string().optional(),
  qualifier: z.string().optional(),
});
const work = z.strictObject({
  documentId: id, iabCode: id, titleEn: z.string().refine(s => s.trim().length > 0),
  titleAr: z.string().nullable(), descriptionEn: z.string().nullable(), descriptionAr: z.string().nullable(),
  originEn: z.string().nullish(), originAr: z.string().nullish(),
  earliestDate: z.int32().nullable(), latestDate: z.int32().nullable(), relations: z.array(relation),
});
export const relationFields = {
  relations: { type: 'nested', dynamic: 'strict', properties: {
    kind: { type: 'keyword' }, documentId: { type: 'keyword' }, roleId: { type: 'keyword' },
    labelEn: { type: 'text' }, labelAr: { type: 'text' }, roleEn: { type: 'text' }, roleAr: { type: 'text' },
  } },
};

function plainText(html) {
  if (!html) return null;
  const parts = [];
  let hiddenDepth = 0;
  const blocks = new Set(['p', 'br', 'div', 'li', 'tr', 'td', 'h1', 'h2', 'h3', 'blockquote']);
  const parser = new Parser({
    onopentag(tag, attrs) {
      if (hiddenDepth || ['script','style','noscript','svg','template','iframe'].includes(tag) ||
          'hidden' in attrs || attrs['aria-hidden'] === 'true') hiddenDepth++;
      else if (blocks.has(tag)) parts.push(' ');
    },
    onclosetag(tag) {
      if (hiddenDepth) hiddenDepth--;
      else if (blocks.has(tag)) parts.push(' ');
    },
    ontext(text) { if (!hiddenDepth) parts.push(text); },
  }, { decodeEntities: true });
  parser.end(html);
  return parts.join('').replace(/\s+/gu, ' ').trim() || null;
}

export function projectWork(value, ranking = false) {
  const parsed = work.safeParse(value);
  if (!parsed.success) throw new Error('Unexpected platform Work or relation shape');
  const data = parsed.data;
  // Only the editor snapshot uses the approval evidence. Keep the archive
  // alias and Content Manager import on their original strict contract.
  if (ranking) {
    data.originEn = plainText(data.originEn);
    data.originAr = plainText(data.originAr);
  } else {
    delete data.originEn;
    delete data.originAr;
    for (const link of data.relations) delete link.qualifier;
  }
  data.descriptionEn = plainText(data.descriptionEn);
  if (data.titleAr?.trim()) data.descriptionAr = plainText(data.descriptionAr);
  else {
    delete data.titleAr;
    delete data.descriptionAr;
    delete data.originAr;
    for (const link of data.relations) {
      delete link.labelAr;
      delete link.roleAr;
    }
  }
  return data;
}

const alias = 'discovery-platform-works';

export function engine(stack) {
  stack.compose('up', '-d', '--no-recreate', '--wait', '--wait-timeout', '200', 'opensearch');
  const address = stack.compose('port', 'opensearch', '9200').trim();
  if (!/^127\.0\.0\.1:\d+$/.test(address)) throw new Error('Expected a loopback search engine');
  return 'http://' + address;
}

export async function checkIndex(stack, expected) {
  const node = engine(stack);
  const client = new Client({ node });
  try {
    console.log('Local OpenSearch:', node, 'alias:', alias);
    if (!(await client.indices.existsAlias({ name: alias })).body) {
      console.log('No index yet. Run npm run platform:reindex');
      return;
    }
    const { body } = await client.search({ index: alias, body: {
      size: 0, track_total_hits: true,
      aggs: { links: { nested: { path: 'relations' }, aggs: {
        kinds: { terms: { field: 'relations.kind', size: kinds.length },
          aggs: { works: { reverse_nested: {} } } },
      } } },
    } });
    if (body.hits.total.value !== expected || body._shards.failed || body.timed_out)
      throw new Error('Incomplete index');
    console.log('Indexed Works:', expected, 'with relations:', Object.fromEntries(
      body.aggregations.links.kinds.buckets.map(b => [b.key, b.works.doc_count])));
  } catch {
    throw new Error('Platform index verification failed. Check the engine or rebuild the local index.');
  } finally {
    await client.close();
  }
}

export function readCatalog(stack, expected, ranking = false) {
  const raw = stack.sql('BEGIN READ ONLY;\n' + query + '\nCOMMIT;');
  const works = raw.split('\n').map(line => projectWork(JSON.parse(line), ranking));
  if (works.length !== expected || new Set(works.map(w => w.documentId)).size !== expected)
    throw new Error('Published Work IDs or count disagree with the restore');
  return works;
}

export async function indexCatalog(stack, expected) {
  const works = readCatalog(stack, expected);
  const coverage = Object.fromEntries(kinds.map(kind =>
    [kind, works.filter(w => w.relations.some(link => link.kind === kind)).length]));
  console.log('Published Works with eligible relations:', coverage);
  const node = engine(stack);
  try {
    const result = await buildIndex(works, node, alias, relationFields);
    console.log('Verified and activated published Works:', result.count);
  } catch {
    throw new Error('Local platform index build failed. Check the local engine and mapping.');
  }
}
