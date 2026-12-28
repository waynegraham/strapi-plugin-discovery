# Strapi Discovery

**For editors and reviewers** · [Using Discovery](docs/Staff-guide.md) · [دليل استخدام الاكتشاف](docs/Staff-guide.ar.md)

Start with the staff guide to find a Work, change filters, test spelling and ranking, submit a draft, grade results or report a search problem. Both editions include screenshots and examples.

Strapi Discovery is a Strapi 5 plugin for searching published Works in Arabic and English. In **Discovery → [Search Playground](docs/D10a.md)**, try a title or identifier, browse with an empty query, filter by institution, theme or year and open a Work in Content Manager. For the restored catalog, [open the playground on port 1339](http://127.0.0.1:1339/admin/plugins/discovery).

**Developing on a Mac?** [Set up macOS and run your first search](docs/macOS.md) with the disposable Strapi host on port 1337. It starts empty and needs no private data or platform checkout.

The [D10 public API](docs/D10.md) and authenticated playground share [D09 identifier and bilingual BM25 search](docs/D09.md). The [D06 worker](docs/D06.md) synchronizes published Works and [D07](docs/D07.md) propagates authority changes and repairs drift. [D08](docs/D08.md) supports resumable rebuilds and rollback. The [roadmap](docs/Roadmap.md) reserves comparisons and grading for D16.

[D11 drafts and releases](docs/D11.md) adds authenticated admin endpoints to save, submit, stage, publish and reverse configuration changes. Use the disposable host on port 1337 to try the workflow. The snapshot viewers remain read-only for releases.

In [Fields & facets on port 1337](http://127.0.0.1:1337/admin/plugins/discovery?view=fields), choose **Add facet** to build filters such as Place or Creator from approved Work fields and related collections. Preview bilingual labels and counts, choose sorting and searchable lists, then save a draft for review. See the [D12 builder guide](docs/D12.md#build-a-facet). The [restored viewer on 1339](http://127.0.0.1:1339/admin/plugins/discovery?view=fields) previews built-in filters only.

Open [Languages on port 1339](http://127.0.0.1:1339/admin/plugins/discovery?view=languages) and select **Analyze** to compare OpenSearch tokens with the original text. Use [Languages on port 1337](http://127.0.0.1:1337/admin/plugins/discovery?view=languages) to save protected terms and normalization settings, then build a separate preview index. See the [D13 guide](docs/D13.md).

Use **Discovery → Vocabulary** to add approved rules and preview one-hop expansions. The [restored viewer on port 1339](http://127.0.0.1:1339/admin/plugins/discovery?view=vocabulary) supports temporary examples. The [disposable editor on port 1337](http://127.0.0.1:1337/admin/plugins/discovery?view=vocabulary) can import published Search Term Groups, save an immutable draft and submit it for review. See the [D14 guide](docs/D14.md).

Use **Discovery → Relevance** to adjust field boosts, language preference and candidate limit. Try a query on the [restored Works](http://127.0.0.1:1339/admin/plugins/discovery?view=profiles) to see scores and matched fields. The [disposable editor](http://127.0.0.1:1337/admin/plugins/discovery?view=profiles) also saves and submits drafts. See [D15](docs/D15.md) for the ranking example and release procedure.

Open **Discovery → Search Lab** on the [restored viewer](http://127.0.0.1:1339/admin/plugins/discovery?view=lab) or [disposable editor](http://127.0.0.1:1337/admin/plugins/discovery?view=lab) with View Discovery and Judge search results. Compare the active ranking with a trial or a draft, grade Works and export a development baseline. Choose **Download template** for a bilingual query file. See [D16](docs/D16.md) for the [frozen synthetic baseline](docs/lexical-baseline-v1.json) and offline scoring.

## Rehearse recovery and package v1

Run `npm run package:v1` for the local plugin archive, separately installable worker and checksum manifest. Run `npm run test:recovery` for a disposable PostgreSQL backup, empty-cluster restore, rebuild under edits and verified release rollback. See [D25](docs/D25.md) for installation, the independent Next.js fallback and the release checklist. The candidate remains on hold pending [D24](docs/D24.md) and platform approval. Keep production on PostgreSQL.

## Browse and index a restored platform catalog

After the [D01b restore](docs/D01b.md), run `npm run platform:start` and open [Strapi admin on 1339](http://127.0.0.1:1339/admin). Register a local administrator on first use. Select **Content Manager → Work** or browse the related collections. The first start imports published Works and their eligible links into a persistent viewer database. Later starts reuse it. To import without starting the web server, run `npm run platform:import`.

Startup also prepares a [separate playground index](docs/D10a.md#restored-catalog-on-port-1339) from the read-only restore. Viewer edits stay local and do not change those results. The public API is disabled on the private viewers. Use the disposable example below for live publication tests.

Run `npm run platform:check` for database checks, the OpenSearch address and counts by relation. Rebuild the original viewer index with `npm run platform:reindex`. Run `npm run platform:stop` to shut down Strapi and its Docker services together.

## Open the local snapshot

The [D01a local library](docs/D01a.md) keeps a private Search Lab snapshot in a separate persistent database. Once the data has been imported, run `npm run start:local` and open [Content Manager → Work](http://127.0.0.1:1338/admin). Stop Strapi with Ctrl+C, then use `npm run stop:local` to stop its containers without removing data.

For a new checkout, build the plugin and follow the [snapshot preparation instructions](docs/D01a.md#prepare-another-checkout). The local data and credentials are excluded from Git. Run `npm run import:snapshot -- --dry-run` for an offline preflight, `npm run import:snapshot` to seed the local host and `npm run search:reindex` to rebuild its index.

## Run the disposable example

Use Node 24 with npm 11, Docker Engine with Linux containers, and Docker Compose with health checks and `--wait`. See the [macOS setup guide](docs/macOS.md) for Homebrew, Docker Desktop and troubleshooting. Run these commands from the repository root.

The platform's build dependency `@strapi/sdk-plugin@5.4.0` declares support through Node 22. npm 11 warns about this on Node 24. D01 uses the platform pin and tests the generated plugin in Strapi. See [D02](docs/D02.md) for the results with the platform lockfile.

```sh
npm ci
npm run build
npm start
```

Open [Strapi admin](http://127.0.0.1:1337/admin), register a **disposable** first administrator and choose **Discovery**. Switch the interface language to Arabic in your profile to view **الاكتشاف**. Use Tab and Enter to check the connection again. Stop with Ctrl+C. The example uses a new database on each start. It runs from an isolated `.tmp/example-*` directory with Work, Institution and Theme schemas. Local uploads can remain in that directory, so use synthetic material only.

The disposable example also starts a separate worker and prints its local OpenSearch endpoint and release alias. In **Content Manager → Work**, publish a synthetic bilingual Work, clear the Arabic title and republish, then unpublish. The worker updates a single search document and finally removes it. Run `npm run worker` for an automated demonstration in its own fresh stack. Synchronization is disabled for the private viewers on ports 1338 and 1339.

The harness creates its own Compose project with a fresh password, isolated PostgreSQL 17 and OpenSearch data, and automatically assigned loopback ports. It never needs a platform checkout or an .env file. Use a local Docker context. The local OpenSearch security plugin is off for disposable tests only. The harness removes just its own project and temporary volumes on exit. An interrupted Docker startup or forced process exit may leave a project behind. Check the exact discovery project name printed at startup before any manual cleanup.

## Private embeddings

[D17](docs/D17.md) packages multilingual E5 Base as a private CPU service and adds a server-only Strapi client. It is disabled by default. To run the local model test after building the plugin, use `npm run prepare:embedding` (explicit 1.13 GB download), `docker build -t discovery-e5:d17 ./inference` and `npm run test:embedding`. Existing search and the private viewers remain lexical. [D18](docs/D18.md) adds an opt-in vector rebuild for synchronized Works. Existing generations stay unchanged until an operator stages and activates a new one.

[D19](docs/D19.md) adds internal filtered retrieval and an offline comparison of E5 and BGE-M3. After the plugin and inference image builds, run `npm run prepare:semantic` to verify both model exports or download missing artifacts (about 3.4 GB total). Then run `npm run benchmark:semantic` on synthetic Works. Lexical search remains the default.

[D20](docs/D20.md) lets reviewers select **Hybrid** or **Semantic** for the draft in **Discovery → Search Lab**. Hybrid shows each branch’s rank, weight and contribution. With a lexical-only snapshot or an unavailable embedding service, Hybrid shows a keyword fallback warning and Semantic returns 503. Use a synchronized D18 generation and a D17 query binding for live comparisons.

[D21](docs/D21.md) adds stable ranked pages and candidate counts to the public API and **Search playground**. Only explicitly published modes appear. The restored viewer stays lexical. See the [English](docs/images/paging-en.png) and [Arabic](docs/images/paging-ar.png) examples from the isolated vector test.

Open **Discovery → [Health](http://127.0.0.1:1337/admin/plugins/discovery?view=health)** in the disposable example after `npm start`. Check published and indexed counts, English and Arabic vector coverage, queue age, drift and public search latency. Operators can retry quarantined jobs, run a scan and stage a rebuild. The restored viewer on port 1339 has publication sync disabled. See [D23](docs/D23.md) for recovery steps and the audit history.

[D22](docs/D22.md) connects the platform’s Next.js search page to Discovery behind an opt-in staging flag. Select a specific Work type, then **Discovery**. See the [platform patch](examples/next/platform.patch), [GET contract](docs/platform-search.openapi.yaml), [typed example](examples/next/platform.ts) and [Arabic pilot](docs/images/pilot-ar.png).

[D24](docs/D24.md) records bilingual relevance, load, accessibility and role checks. Discovery keeps BM25 as the default. The production platform continues to use PostgreSQL. The local results leave hybrid capacity, independent grading, manual contrast checks and staging approval open.

## Verify

After the build, run these checks independently. Rebuild after changes to plugin or admin code.

| Command | What it checks |
|---|---|
| `npm run lint` | Workspace ESLint rules |
| `npm run typecheck` | Plugin and worker TypeScript |
| `npm run test:bundle` | Rebuild the plugin and example, then scan admin code and build logs for synthetic credentials |
| `npm test` | Compiled plugin settings, TLS and credential isolation, both catalogs, import boundaries, the [D04 public Work snapshot](docs/D04.md) and [D05 mapping version](docs/D05.md). Requires the OpenSSL CLI on PATH. |
| `npm run test:embedding` | Opt-in real E5 tokenizer, truncation, pooling and local HTTPS test. See [D17 setup](docs/D17.md). |
| `npm run test:vector-worker` | Real E5, a separate worker, PostgreSQL and OpenSearch in an isolated test with synthetic publications. Requires the same local artifacts as `test:embedding`. |
| `npm run benchmark:semantic` | [D19 evaluation](docs/D19.md) using two network-isolated CPU model runs and four disposable OpenSearch indexes. Writes a report under `test-results/`. |
| `npm run test:acceptance` | Opt-in D24 run with the local E5 image, 1,000 synthetic Works, a separate worker and 15 minutes of warm traffic. See [cold starts, scoring and blind review](docs/D24.md). |
| `npm run test:integration` | Real Strapi, PostgreSQL and OpenSearch, all five admin permissions, [Arabic and English analyzer cases](tests/fixtures/analysis.json), source preservation, [filtered identifiers and bilingual ranking evidence](docs/D09.md) |
| `npm run test:compat` | [D02 publication and rollback matrix](docs/D02.md), alias and vector checks, [D04 projections](docs/D04.md), [D06 queue and withdrawals](docs/D06.md), [D07 authority updates and repair](docs/D07.md) and [D08 rebuild, crash recovery and rollback](docs/D08.md). Also supports a packed plugin with the platform lockfile. |
| `npm run worker` | Launches a separate worker process, checks real publication and removal in disposable OpenSearch, then exits without opening an HTTP listener |
| `npx playwright install chromium` then `npm run test:e2e` | Integration checks plus keyboard navigation, direction and screenshots in test-results/ |

Set `DISCOVERY_ENGINE_VERSION=3.10.1` to test the staging image locally. The default is 3.9.0. Both versions run in CI. If the engine fails its health check, check Docker memory and the engine’s vm.max_map_count requirement. Stop any process using port 1337 before interactive startup. Tests use ephemeral HTTP ports.

The worker checks for a due scan at startup and daily at 02:00 UTC. See [operator commands](docs/D07.md#operator-commands) for an on-demand scan, quarantine inspection and retry of one failed version on a configured host.

## Plugin boundary

The example consumes the npm workspace package `strapi-plugin-discovery` through its compiled strapi-admin and strapi-server exports. Inspect the distributable with `npm pack --dry-run -w strapi-plugin-discovery`. The host supplies server-only `discovery.config.endpoint` in config/plugins.js. Leave it unset to show an unconfigured state. The plugin accepts an HTTPS origin without user information, query or path, or an HTTP origin on 127.0.0.1 for local tests.

The authenticated admin route `GET /discovery/status` requires `plugin::discovery.view` and checks the read connection. `GET /discovery/operations/status` requires `operate` and checks the indexing connection. Both return only `{"status":"connected"}`, `{"status":"unavailable"}`, or `{"status":"unconfigured"}`. See [D03](docs/D03.md) for the five permissions, HTTPS configuration, separate identities and verification steps. A successful ping says nothing about document freshness. The smoke test writes an explicit allowlist of three fields to its own synthetic index. It does not synchronize host content.

See the [platform baseline](docs/Platform.md), [technical specification](docs/Technical-Specification.md) and [issue checklist](GitHub-Issues.md). No production deployment, platform migration or live index operation is part of this setup.
