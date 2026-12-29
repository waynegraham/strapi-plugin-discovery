# AlMadar integration baseline

Reference checkout [AlMadar-Digital/platform at 8cdf8710](https://github.com/AlMadar-Digital/platform/tree/8cdf8710), branch dev, inspected 26 December 2026. Paths below are relative to that checkout. Discovery must build from its own lockfile without a sibling checkout, production data or secrets.

## Compatibility targets

| Evidence | Decision |
|---|---|
| AGENTS.md, Decision 021, apps/strapi/Dockerfile | Use Node 24, npm 11 and npm ci. Replace the proposed pnpm harness. |
| apps/strapi/package.json and package-lock.json | Strapi 5.67.0, SDK plugin 5.4.0, React 18.3.1, pg 8.20.0, OpenSearch JS 3.10.0. Repeat the [D02 packaged test](D02.md) when dependencies or the pilot schema change. |
| docker-compose.yml | Match local PostgreSQL 17 and OpenSearch 3.9.0 in disposable services. Never reuse platform volumes, ports, credentials or the almadar-search alias. |
| deploy/compose.prod.yml and docs/adr/018-opensearch-on-staging-in-compose.md | ADR-018 describes 3.9 while the staging profile specifies 3.10.1. Exercise both images in CI. Confirm the deployed version and TLS settings with the operator before rollout. Production keeps OpenSearch off. |

## Local review on port 1339

The [D01b viewer](D01b.md#try-synonyms-on-port-1339) can import term group drafts, [approve custom filter sources](D12.md#approve-a-field) and test lexical releases against the published snapshot. The generated host owns its own term groups, configuration history and private index generations. AlMadar's schema, endpoints, permissions and hooks stay separate. A local release grants no platform access. Review the original vocabulary again against the destination inventory before any platform import.

## Publication contract

The Work schema at apps/strapi/src/api/work/content-types/work/schema.json enables Draft & Publish without native i18n. A single documentId owns both languages. The adapter reads only the published version. The disposable host models a subset, substituting plain strings for custom editor fields.

| Host input | [D04 projection](D04.md) |
|---|---|
| iabCode | identifier, preserving punctuation |
| titleEn (required), titleAr (optional) | title.en, title.ar |
| descriptionEn, descriptionAr | approved plain text by language after stripping markup |
| earliestDate, latestDate | dateStart, dateEnd |
| institution, gallery and immediate parent, gallery.biennale_edition | institutionIds, galleryIds, editionIds and published labels |
| materials of type medium, themes, workType with a non-reserved slug | materialIds, themeIds, workTypeIds and published labels |
| originEn, originAr | Optional place of origin labels, enabled by `rankingSources.origin` |
| agentCredits.agent | Optional published names when the role on the same credit matches [the creator policy](D04.md#optional-ranking-sources) |
| reviewStatus, reviewNotes, reviewedAt, importProvenance | private, always excluded |

Example published input and minimal projection after the editor clears Arabic fields and republishes, with no approved relations attached:

```json
{"documentId":"w1","publishedAt":"2026-01-01T00:00:00Z","iabCode":"TEST-001","titleEn":"Sample manuscript","titleAr":null}
```

```json
{"_id":"api::work.work:w1","_source":{"documentId":"w1","identifier":"TEST-001","availableLocales":["en"],"title":{"en":"Sample manuscript"}}}
```

For the pilot, require a nonblank published title for each language. Suppress all associated text, snippets, facet labels derived from that translation and vectors when its title is cleared. A draft edit alone must leave published search unchanged. Republishing with Arabic removed retains English. Unpublishing the Work removes both languages. Editorial confirmation of the title rule and relation list remains an M1 gate. Retain independent locale withdrawal tests for native i18n hosts.

## Reuse and rollout

- [D06](D06.md) captures committed publication changes in the host database. The separate worker uses the Discovery lockfile for pg-boss and the host for Strapi. The packed test keeps the platform lock unchanged. Enable synchronization only with a provisioned D05 generation and a matching worker. The private offline viewers disable it.
- [D07](D07.md) follows published Work relations to the institution, themes, materials, work type, gallery, immediate parent and direct edition. The worker needs scoped read access to the managed generation for reconciliation. Review the cost of synchronous authority changes and complete scans against the deployment catalog before rollout.
- [D08](D08.md) uses a dedicated Discovery namespace, generation-specific aliases and a PostgreSQL release pointer. Keep the original sync configuration stable and upgrade every writer before rebuilding. Leave the platform’s own reindex and alias management separate. Measure publication blocking during final validation and budget for retained indices before rollout.
- [D09](D09.md) reads a Works-only D05 release. Its internal service accepts the projected relation IDs and inclusive year range. [D15](D15.md) lets curators tune individual fields. The server must explicitly approve creator roles or origin and project those labels before either can be enabled. The [D10a viewer](D10a.md) uses a separate D05-compatible snapshot for authenticated searches and keeps the original viewer alias intact. The platform route is unchanged.
- Compare apps/strapi/src/search/documents.ts, index-definition.ts, reindex.ts and tests/opensearch-documents.test.ts with D04–08. The platform indexes Works and listed stories and prunes older indices. Discovery starts with Works only, owns separate generations and retains rollback targets. Never run the platform reindexer against Discovery indices.
- apps/strapi/src/search/synonyms.ts reads published Search Term Groups during rebuild and src/index.ts registers term-group reindexing. This is ahead of the warning in docs/search-term-groups.md. Keep existing curation authoritative. [D14](D14.md) reads published equivalents for comparison when Vocabulary opens. Only **Load published groups** copies their IDs, labels and terms into a proposal. Discovery expands them once at query time on its own D05 index. Keep the platform’s synonym graph and reindex path separate. The December restore has no Search Term Group table. Use the disposable host to test imports.
- apps/frontend/app/api/v1/search/route.ts serves GET /api/v1/search?q=…&locale=ar. PostgreSQL is the default. An explicit backend=opensearch selects the configured comparison backend. Preserve both paths, the existing Next.js interface, filters and listed stories. Use apps/frontend/lib/search/{params,postgres,opensearch-query}.ts as compatibility references. [D22](D22.md) uses the [D10 translation rules](D10.md#platform-translation) to connect eligible Works-only requests to POST /api/discovery/search. See the [GET caller](../examples/next/platform.ts) and [portable patch](../examples/next/platform.patch). Keep mixed results on the existing path until parity is designed.
- D01 changes no platform services. Before production use, require a platform ADR covering cost, ownership, private connectivity, TLS, recovery and worker deployment. The local and staging comparison profiles do not authorize a production rollout.

The [D17 service](D17.md) is opt-in and external to the Strapi process. The client uses built-in Node HTTPS and the existing schema dependency. The private model package has its own Python lock. The platform requires no npm dependency, index or schema change for D17. Operator approval of the regional endpoint, credentials and network policy is still required for rollout.

[D18](D18.md) adds private PostgreSQL checkpoints and a vector cache to the synchronization schema. Explicitly rebuild a new Discovery generation for vector testing. Upgrade all writers first and configure D17 on the worker only. Keep the restored viewer and the platform's existing search index separate.

[D19](D19.md) is server-only. A host using semantic retrieval needs an approved inference binding and scoped read access to the active generation alias, including mapping metadata. The benchmark uses synthetic fixtures, isolated models and disposable indexes. The platform route, existing aliases and viewer data stay unchanged.

[D20](D20.md) adds authenticated Search Lab comparisons. For live hybrid evaluation, configure D17 on the querying Strapi host as well as the worker and use an active D18 vector release. The restored viewer has only lexical data. No configuration or indexing changes are required for the existing platform route.

[D21](D21.md) adds optional ranked profiles to Discovery releases. Read the published profile list first. Show candidate totals and facet counts only with a visible scope label. Retain the opaque page token, locale and original request settings together. Treat 409 as a request to restart. The private snapshot stays lexical. D22 adds a separate staging-only Next.js route selection.

[D25](D25.md) provides local candidate packages and a recovery procedure. [ADR-018](https://github.com/AlMadar-Digital/platform/blob/8cdf8710/docs/adr/018-opensearch-on-staging-in-compose.md) authorizes the staging comparison only. Require an accepted platform ADR covering both production OpenSearch and worker operations before enabling either.

## Frontend parity targets for M7

[M7 Frontend parity](Roadmap.md#m7-frontend-parity) extends the current Works pilot. Use the existing platform filters and Story behavior as the baseline. Research Essay is an additional search result type. Verify it against published research pages and reviewed fixtures.

| Collection | Platform source | Public route and visibility |
|---|---|---|
| Work | `api::work.work` | `/{locale}/objects/{iabCode}` follows the existing publication and language checks. |
| Research Essay | [Research Essay schema](https://github.com/AlMadar-Digital/platform/blob/8cdf8710/apps/strapi/src/api/research-essay/content-types/research-essay/schema.json) | `/{locale}/research/{slug}` requires a published essay. Its publication date describes the essay. |
| Curated Story | [Curated Story schema](https://github.com/AlMadar-Digital/platform/blob/8cdf8710/apps/strapi/src/api/curated-story/content-types/curated-story/schema.json) | `/{locale}/stories/{slug}` may remain accessible when `hideFromListings` is true. Exclude those stories from search, snippets and counts. |

Check `apps/frontend/components/search/search-filter-sidebar.tsx` for the seven visible groups and `apps/frontend/lib/search/postgres.ts` for filter, date and Story eligibility rules. With Work filters applied, joining values from two separate linked Works must never qualify a Story. The existing GET route has no Research Essay result variant. Test that fallback reports unsupported essay requests without broadening the search.

## Compatibility checks for D10 and D22

The platform accepts up to 500 UTF-16 code units and 100 results per page, defaulting to 20. Discovery accepts 256 UTF-16 code units and at most 48 hits. Route out-of-contract requests through the existing backend before issuing a Discovery request. Do the same for unsupported filters, including Hijri ranges until a mapping is approved. Never truncate a query or drop a filter. A failed visibility check must still fail closed.

Preserve the platform's repeated facet parameters and map its institution labels to verified IDs. Compare type, date, hijriDate, place, theme, institution, edition, gallery and medium against the baseline. The current response expects results, an array of facets, total and totalPages. Translate lexical responses only with exact totals. The hybrid pilot needs explicit candidate scope in the UI before offering ranked pagination. Test language fallback, Work URLs and thumbnails as well as result IDs.
