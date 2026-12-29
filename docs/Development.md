# Development reference

Start with the [disposable example](../README.md#run-the-disposable-example) or the [macOS walkthrough](macOS.md). The npm workspace loads the compiled plugin exports. Rebuild after every plugin change. To inspect the archive contents locally, run `npm pack --dry-run -w strapi-plugin-discovery`.

The harness creates a fresh Compose project with generated credentials, PostgreSQL 17 and OpenSearch on isolated loopback ports. Engine security is disabled only for these disposable containers. A normal exit removes the project and its volumes. Check the printed project name before any manual cleanup after an interruption. Local uploads may remain in `.tmp/example-*`. Use synthetic content only.

## Feature guides

| Task | Guide |
|---|---|
| Find a published Work, try an identifier or browse with no query | [Search playground](D10a.md), [lexical ranking](D09.md), [public API](D10.md) |
| Approve a source, build a filter and test counts | [Manage approved fields](D12.md#approve-a-field), [Fields & filters](D12.md#build-a-facet) |
| Compare original words and analysis tokens | [Language rules](D13.md) |
| Load equivalent terms or choose a published authority | [Vocabulary](D14.md), [file import](VocabularyImport.md), [authority lookup](AuthorityPicker.md) |
| Compare boosts, grade and export a development baseline | [Ranking](D15.md), [Search Lab](D16.md), [synthetic baseline](lexical-baseline-v1.json) |
| Submit drafts, compare releases and roll back | [Drafts & releases](Releases.md), [API](D11.md), [rebuilds](D08.md) |
| Check the worker, queue age, drift and public traffic | [Health](D23.md), [monitoring](Monitoring.md), [worker](D06.md) |

The editor on [1337](http://127.0.0.1:1337/admin/plugins/discovery) supports saving drafts. The private viewers below are separate opt-in workflows. Both keep Work synchronization and the public API disabled. Port 1339 supports persistent synonym imports, field approvals and local releases.

## Browse and index a restored platform catalog

After the [D01b restore](D01b.md), run `npm run platform:start` and open [Strapi admin on 1339](http://127.0.0.1:1339/admin). Register a local administrator on first use. Select **Content Manager → Work** or browse the related collections. The first start imports published Works and their eligible links into a persistent viewer database. Later starts reuse it. To import without starting the web server, run `npm run platform:import`.

Startup also prepares a [separate playground index](D10a.md#restored-catalog-on-port-1339) from the read-only restore. Work edits stay outside that index. [Import synonym drafts, compare in Lab and activate a local search release](D01b.md#try-synonyms-on-port-1339) against the frozen Works. The public API is disabled on the private viewers. Use the [disposable example](../README.md#run-the-disposable-example) for publication tests.

Run `npm run platform:check` for database checks, the OpenSearch address and counts by relation. Rebuild the separate offline relation index with `npm run platform:reindex`. Run `npm run platform:stop` to shut down Strapi and its Docker services together.

## Open the local snapshot

The [D01a local library](D01a.md) keeps a private Search Lab snapshot in a separate persistent database. Once the data has been imported, run `npm run start:local` and open [Content Manager → Work](http://127.0.0.1:1338/admin). Stop Strapi with Ctrl+C, then use `npm run stop:local` to stop its containers without removing data.

For a new checkout, build the plugin and follow the [snapshot preparation instructions](D01a.md#prepare-another-checkout). The local data and credentials are excluded from Git. Run `npm run import:snapshot -- --dry-run` for an offline preflight, `npm run import:snapshot` to seed the local host and `npm run search:reindex` to rebuild its index.

## Private embeddings

[D17](D17.md) packages multilingual E5 Base as a private CPU service and adds a server-only Strapi client. It is disabled by default. To run the local model test after building the plugin, use `npm run prepare:embedding` (explicit 1.13 GB download), `docker build -t discovery-e5:d17 ./inference` and `npm run test:embedding`. Existing search and the private viewers remain lexical. [D18](D18.md) adds an opt-in vector rebuild for synchronized Works. Existing generations stay unchanged until an operator stages and activates a new one.

[D19](D19.md) adds internal filtered retrieval and an offline comparison of E5 and BGE-M3. After the plugin and inference image builds, run `npm run prepare:semantic` to verify both model exports or download missing artifacts (about 3.4 GB total). Then run `npm run benchmark:semantic` on synthetic Works. Lexical search remains the default.

[D20](D20.md) lets reviewers select **Hybrid** or **Semantic** for the draft in **Discovery → Search Lab** when a synchronized D18 generation matches an enabled D17 query binding. Lexical snapshots show **Keyword only**. Hybrid shows each branch’s rank, weight and contribution. If the embedding service fails during a comparison, Hybrid shows a keyword fallback warning and Semantic returns 503.

[D21](D21.md) adds stable ranked pages and candidate counts to the public API and **Search playground**. Only explicitly published modes appear. The restored viewer stays lexical. See the [English](images/paging-en.png) and [Arabic](images/paging-ar.png) examples from the isolated vector test.

## Platform pilot

[D22](D22.md) connects the platform’s Next.js search page to Discovery behind an opt-in staging flag. Select a specific Work type, then **Discovery**. See the [platform patch](../examples/next/platform.patch), [GET contract](platform-search.openapi.yaml), [typed example](../examples/next/platform.ts) and [Arabic pilot](images/pilot-ar.png).

[D24](D24.md) records bilingual relevance, load, accessibility and role checks. Discovery keeps BM25 as the default. The production platform continues to use PostgreSQL. The local results leave hybrid capacity, independent grading, manual contrast checks and staging approval open.

## Verify

After the build, run these checks independently. Rebuild after changes to plugin or admin code.

| Command | What it checks |
|---|---|
| `npm run lint` | Workspace ESLint rules |
| `npm run typecheck` | Plugin and worker TypeScript |
| `npm run test:bundle` | Rebuild the plugin and example, then scan admin code and build logs for synthetic credentials |
| `npm run package:v1` | Run the bundle checks and create the [local plugin and worker package](D25.md#install-on-a-clean-approved-test-host) with a checksum manifest |
| `npm run test:recovery` | Rehearse [isolated backup, restore, rebuild and reversal](D25.md#database-only-restore-into-isolation) with synthetic records |
| `npm test` | Compiled plugin settings, TLS and credential isolation, both catalogs, import boundaries, the [D04 public Work snapshot](D04.md) and [D05 mapping version](D05.md). Requires the OpenSSL CLI on PATH. |
| `npm run test:embedding` | Opt-in real E5 tokenizer, truncation, pooling and local HTTPS test. See [D17 setup](D17.md). |
| `npm run test:vector-worker` | Real E5, a separate worker, PostgreSQL and OpenSearch in an isolated test with synthetic publications. Requires the same local artifacts as `test:embedding`. |
| `npm run benchmark:semantic` | [D19 evaluation](D19.md) using two network-isolated CPU model runs and four disposable OpenSearch indexes. Writes a report under `test-results/`. |
| `npm run test:acceptance` | Opt-in D24 run with the local E5 image, 1,000 synthetic Works, a separate worker and 15 minutes of warm traffic. See [cold starts, scoring and blind review](D24.md). |
| `npm run test:integration` | Real Strapi, PostgreSQL and OpenSearch, all five admin permissions, [Arabic and English analyzer cases](../tests/fixtures/analysis.json), source preservation, [filtered identifiers and bilingual ranking evidence](D09.md) |
| `npm run test:compat` | [D02 publication and rollback matrix](D02.md), alias and vector checks, [D04 projections](D04.md), [D06 queue and withdrawals](D06.md), [D07 authority updates and repair](D07.md) and [D08 rebuild, crash recovery and rollback](D08.md). Also supports a packed plugin with the platform lockfile. |
| `npm run worker` | Launches a separate worker process, checks real publication and removal in disposable OpenSearch, then exits without opening an HTTP listener |
| `npx playwright install chromium` then `npm run test:e2e` | Keyboard, direction, permissions, setup, import, release and recovery checks with screenshots in `test-results/` |

Set `DISCOVERY_ENGINE_VERSION=3.10.1` to test the staging image locally. The default is 3.9.0. Both versions run in CI. If the engine fails its health check, check Docker memory and the engine’s vm.max_map_count requirement. Reserve port 1337 for interactive startup. Tests use ephemeral HTTP ports.

The worker checks for a due scan at startup and daily at 02:00 UTC. See [operator commands](D07.md#operator-commands) for an on-demand scan, quarantine inspection and retry of one failed version on a configured host.

## Local rollout checks

On 28 December 2026 the macOS checks used Node 24.24.0, npm 11.21.3, Strapi 5.67.0 and disposable PostgreSQL 17 and OpenSearch services. All fixtures were synthetic. The plugin tarball used in the packed checks matched the local candidate’s SHA-256, `f4b32e2df3f42e0b591975522852219b303731281a574e9e0504e947c021cfd8`.

| Run | Result |
|---|---|
| Clean copy with `npm ci` and `npm run build`, workspace lint, type checks, `npm run package:v1` and `npm test` | Build and credential scan passed. All six manifest files matched. 104 tests passed in the final workspace run. |
| Integration on 3.9.0 and 3.10.1 | 328 direct access checks per engine. Concurrent connection selection, initial catalog creation, draft-only imports, conflicting edits, transactional rollback and locale withdrawal passed. |
| Worker, standalone compatibility and recovery on both engines | Passed publication, retries, reordered jobs, withdrawal, database restore, replay and reversal. |
| [Packed compatibility](D02.md#reproduce) on both engines | Passed with the isolated AlMadar `8cdf8710` lockfile, 30 API schemas and 66 component schemas. The tests used a local notification recorder. |
| Chromium with `DISCOVERY_A11Y=1 npm run test:e2e` on 3.9.0 | English and Arabic keyboard checks passed for setup, authority disambiguation, file selection, review links, release reversal and Health. The clean copy also passed the editor checks on 3.10.1. See [screenshots and issue checklists](../GitHub-Issues.md#d32-guide-initial-configuration-and-provisioning). |
| [Isolated Next.js pilot](D22.md#reproduce-locally) with `DISCOVERY_A11Y=1 npm run test:pilot -- <prepared-host>` on 3.9.0 | Bilingual keyboard paging, public withdrawal, PostgreSQL fallback, continued delivery, reconciliation and lexical restart passed with controlled vectors. |
| `npm run acceptance -- accessibility` | 30 Chromium scans across Discovery and the pilot. Zero automated violations. 20 scans require manual color-contrast checks. The aggregate report is in `test-results/acceptance/accessibility.json`. |

The clean install reported 44 dependency vulnerabilities, including one critical. Review the target dependency tree before deployment. The [D24 editorial and performance study](D24.md) and [D25 staging and production approvals](D25.md#release-checklist-and-unresolved-risks) remain open. The real-model benchmarks were outside this run. The ranking profile, model and analyzers are unchanged.
