import type { Core } from '@strapi/strapi';
import type { Context } from 'koa';
import { z } from 'zod';
import { hasBehavior, hasGroups, lockTermGroups, readTermRows, termGroupUid } from '../projection/term-groups';
import { Conflict } from '../sync/revisions';
import { hash } from '../sync/state';
import { parseFile, report, type confirmedFile, type termFile } from './term-file';

export class TermAccessDenied extends Error {}

// Complete collision checks need the entire inventory. A grant scoped to a
// subset of entities or fields cannot authorize either step of this workflow.
export function canCreateGroups(strapi: Core.Strapi, ctx: Context) {
  const { userAbility } = ctx.state;
  if (!userAbility || !hasGroups(strapi)) return false;
  const checker = strapi.plugin('content-manager').service('permission-checker').create({
    userAbility, model: termGroupUid,
  });
  const fields = ['label', 'terms.text'];
  if (hasBehavior(strapi)) fields.push('terms.behavior');
  return ['read', 'create'].every(action => checker.can[action]() && !checker.requiresEntity[action]() &&
    fields.every(field => checker.can[action](undefined, field)));
}

type Input = z.infer<typeof termFile> | z.infer<typeof confirmedFile>;
export async function importGroups(strapi: Core.Strapi, ctx: Context, file: Input) {
  if (!strapi.plugin('discovery').service('publicationSync').hasReleases() || !hasGroups(strapi)) return null;
  if (!canCreateGroups(strapi, ctx)) throw new TermAccessDenied();
  const actor = ctx.state.user.id;
  const classified = hasBehavior(strapi);
  const proposals = parseFile(file);
  return strapi.db.transaction(async ({ trx }) => {
    if ('confirm' in file) await lockTermGroups(strapi, trx);
    else await trx.raw('set transaction isolation level repeatable read');
    const drafts = await readTermRows(strapi, 'draft');
    const published = await readTermRows(strapi, 'published');
    const inventory = [...drafts, ...published];
    const result = report(proposals, inventory, classified);
    const digest = hash([actor, file.format, file.content, classified, inventory, result])!;
    if (!('confirm' in file)) return { ...result, digest };
    if (file.digest !== digest || !result.ready) throw new Conflict();

    const documents = strapi.documents(termGroupUid);
    for (const item of result.groups) {
      if (item.reason !== 'ready') continue;
      const terms = item.terms.map(({ text }) => classified ? { text, behavior: 'equivalent' } : { text });
      const created = await documents.create({
        status: 'draft', data: { label: item.label, terms, createdBy: actor, updatedBy: actor },
      });
      if (created.publishedAt !== null) throw new Error('Expected draft');
    }
    return { created: result.ready };
  });
}
