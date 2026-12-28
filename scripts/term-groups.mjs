import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Shared by the disposable example and the private editor. Never added to
// the D01a library or to the restored source database.
export function prepareTermGroups(root) {
  const groups = resolve(root, 'src/api/search-term-group/content-types/search-term-group');
  mkdirSync(groups, { recursive: true });
  mkdirSync(resolve(root, 'src/components/search'), { recursive: true });
  writeFileSync(resolve(root, 'src/components/search/term.json'), JSON.stringify({
    collectionName: 'components_search_terms', info: { displayName: 'Search Term' },
    attributes: { text: { type: 'string', required: true, maxLength: 160 } },
  }));
  writeFileSync(resolve(groups, 'schema.json'), JSON.stringify({
    kind: 'collectionType', collectionName: 'search_term_groups', options: { draftAndPublish: true },
    info: { singularName: 'search-term-group', pluralName: 'search-term-groups', displayName: 'Search Term Group' },
    attributes: { label: { type: 'string', required: true, maxLength: 160 },
      terms: { type: 'component', component: 'search.term', repeatable: true, required: true, min: 2, max: 30 } },
  }));
}
