# Strapi Discovery | Technical specification

Proposed v1 • 26 December 2026 • Pilot collection — AlMadar works

See the [verified platform baseline](Platform.md) for existing code, version differences, publication examples, and the integration boundary. This specification describes the target. D01 provides the isolated harness. [D01a](D01a.md) adds an opt-in persistent library with a private snapshot and offline reindexing. Its flat local mapping is separate from the release contract below.

## 1. Release contract

[D01b](D01b.md) is a private offline projection from an isolated, read-only platform restore. Its nested relation mapping verifies the source data before live integration. An optional Strapi host imports the same published projection once into its own persistent database for browsing in Content Manager. Viewer edits remain local. The generated host also owns a Draft & Publish term group collection and immutable lexical revisions tied to the verified snapshot. D01b does not provide publication synchronization, platform editorial permissions or a production release.

A visitor can find one public work by code, Arabic or English wording, transliteration, a controlled concept or a cross-language description. A curator can compare ranks, change a draft and measure its effect. A publisher can release or revert a tested configuration without redeploying Next.js. An operator can rebuild the entire index from Strapi and PostgreSQL.

Build a standalone TypeScript Strapi 5 plugin. Keep project field paths, vocabularies and site links in an AlMadar adapter. The existing [community implementation](https://github.com/davideddr/strapi-plugin-opensearch) is a reference for synchronization and alias management. Its per-locale indexing model differs from this design. Verify licensing before importing any code.

First release covers works and linked authorities. Defer passage retrieval, IIIF image similarity, OCR, translation, conversational answers, automatic vocabulary enrichment and cross-collection federation. Keep existing PostgreSQL search behind a Next.js feature flag during rollout.

**Planned extension.** [M7 Frontend parity](Roadmap.md#m7-frontend-parity) adds Research Essay and Curated Story as independent result types alongside Work. The mixed result contract must distinguish content types from Work type slugs and identify each result by content type UID and document ID. The Work request and response examples below describe the current pilot.

## 2. Boundaries and state

| Module | Contract |
|---|---|
| admin | React, Strapi Design System, ar/en message catalogs. All preview requests use authenticated admin routes. |
| server | Validate DTOs, permissions and active revision. Assemble public responses. Never accept raw DSL. |
| search-core | Pure TypeScript for script detection, rule expansion, ranking, facet plans and evaluation. No Strapi imports. |
| adapters | Official OpenSearch JS client, Strapi Document Service, pg-boss and a replaceable HTTP embedding client. |
| worker | Separate process bootstrapping the same application services. Coalesce jobs by collection and documentId. |
| model service | Private, approved endpoint in the deployment region. No automatic external fallback. |

Match the platform baseline in the disposable host and verify the packaged plugin against the full host lockfile in D02. Record actual Strapi publish events, TLS setup, vector filtering support and tokenizer versions. Do not assume any production schema paths, installed search extensions or model availability.

PostgreSQL migrations own these logical records. Use UUIDs, UTC timestamps and unique constraints.

- collection(uid, key, activeReleaseId). One active pointer per collection.
- revision(id, collection, parent, schemaVersion, configJSON, digest, author, state). Freeze on submission. Store rules and field selections in the snapshot. Require the expected parent on publish, returning 409 on conflicting edits.
- generation(id, collection, physicalIndex, mappingHash, modelFingerprint, watermark, state). A release binds one revision to one generation. Audit every activation with actor, time, reason and previous release.
- sync(collection, documentId, desiredVersion, appliedVersion, contentHash, dirty, lastError). Unique by work. Track dependencies by related UID and documentId. Maintain an event journal for rebuild replay.
- judgment(queryId, workId, reviewer, grade, corpusVersion) and run(release, corpusVersion, querySetVersion, metrics, timestamp). Store curated test queries separately from public telemetry. [D16](D16.md) keeps query text in curator-managed files and persists scoped judgments and immutable aggregate reports in the host’s private `discovery_lab` schema.

## 3. Projection and publication

Use one document per (content type UID, documentId) with a stable composite _id. For AlMadar, derive availableLocales from the published Work’s paired title fields. Map iabCode, titleAr/titleEn and earliestDate/latestDate through the [D04 adapter](D04.md). Use themeIds for the platform’s themes. The following example shows the source for `api::work.work:w1`.

```json
{
  "documentId":"w1","identifier":"25_OS_01_5014",
  "availableLocales":["ar","en"],
  "title":{"ar":"مصحف مذهب","en":"Illuminated Qur’an"},
  "themeIds":["t1"],"institutionIds":["i1"],
  "authorities":[
    {"kind":"institution","documentId":"i1","label":{"ar":"متحف","en":"Museum"}},
    {"kind":"theme","documentId":"t1","label":{"ar":"فن","en":"Art"}}
  ],
  "dateStart":1500,"dateEnd":1599
}
```

Use strict mappings. IDs, codes and locales are keyword fields, years are integers and each localized text field has its own analyzer. Keep separate vector fields per locale, excluded from returned source. Derive vectors only from allowlisted published text. Store labels by authority ID and locale. Never infer historical equivalence from shared labels. Map only approved relations, strip markup and exclude staff notes, private media and drafts.

1. Document middleware captures old and new relationships and schedules durable invalidation on publication (including removal of a language’s fields), whole-record unpublish, native locale withdrawal, deletion and linked authority changes. [D02](D02.md) verified that Strapi 5.67.0 supports a transactional outbox. Wrap the published lookups, write and invalidation together. Use a savepoint inside a caller's transaction. Include create and update with published status, which bypass a separate publish middleware call. A commit hook may wake the dispatcher. Poll durable rows independently.
2. [D06](D06.md) serializes lexical writes by generation, UID and document ID. The worker reads the current publication, derives eligible languages again, replaces the whole source or deletes when no public locale remains, and ignores superseded jobs. The journal captures previous and current authority IDs for D07. Write lexical data before inference. Attach vectors only if content hash, locale and generation still match.
3. Retry transient faults with jitter up to five attempts, then quarantine with sanitized diagnostics. [D07](D07.md) tracks reverse links by generation, authority UID and document ID. Compare complete published inventories, applied hashes and the exact generation nightly and on demand. Queue repairs through the versioned outbox. Abort incomplete scans, alert on persistent drift and require the current quarantined version for manual replay.
4. Before serving results, verify current public visibility and locale against Strapi in batches. Suppress stale hits when published dependencies or projection hashes differ. Fail closed on verification failure. For withdrawals, invalidate caches and suspend affected counts and suggestions until removals are verified. Exercise bulk actions and missed events before launch.

Rebuild into a new physical index from a recorded watermark. Replay changes through a write barrier, compare IDs, locale sets, sample queries and vector coverage, then activate. Resolve a single immutable release per request with a generation-specific read alias. Switch the PostgreSQL pointer transactionally after creating that alias. Keep the prior generation synchronized during a proposed seven-day rollback window. Validate freshness before reversal. Never assume a database transaction also commits an OpenSearch operation.

[D08](D08.md) implements the lexical subset with a fixed D05 mapping fingerprint, monotonically increasing release epoch and generation tag. The original D06 queue name stays stable. The server resolves `publicationSync.release()` once for each read operation. [D11](D11.md) binds the generation to a submitted configuration UUID. Admin publication and reversal require the expected parent UUID, epoch and an audit reason. The existing stream identifies the collection and the epoch identifies the release within it. The lexical template has no model or vector fields. [D18](D18.md) adds a generation-specific vector mapping and model fingerprint alongside that lexical contract. It checks per-Work progress and actual indexed field coverage before switching to or rolling back to a vector generation.

## 4. Retrieval

[D05 Work template v1](D05.md) indexes unstemmed text at each localized path. Use `.exact` for original whole values, English `.folded` for transliteration, and `.stemmed` only for titles and descriptions. `identifier.normalized` is a single keyword with case and decimal digits normalized, preserving separators. [D09](D09.md) implements the internal `work-bm25-v1` planner on these fields. Creator scoring awaits an approved published creator projection. [D14](D14.md) adds reviewed query-time expansions from the same pinned revision.

**Analysis.** Preserve original text. Index exact, normalized unstemmed and lower-weight stemmed variants. Arabic normalization tests cover أ/إ/ا, tashkil, tatweel and ١٢٣/123. Inspect ى/ي and ة/ه collisions explicitly. Protect names from stemming. English uses lowercase, a separate folded variant and curated apostrophe mappings for Qurʾān, Qur’an and Quran. Use actual _analyze output for previews. Test both beneficial matches and false positives with Arabic reviewers.

**Planning.** Check normalized full identifiers first and respect all filters. Otherwise search both scripts, favor the detected script, and weight mixed queries equally. Display locale is independent. Start boosts at exact title 10, title 8, subjects 5, institution 4 and description 2. Allow individual overrides from the approved field list. Creator and place of origin require projected sources and explicit boosts. Treat 7 and 4 respectively as trial values. Preserve original query terms. Add at most eight approved expansions per query, one hop only. Each rule carries language, scope, direction, type, weight, reviewer and note. Use authority IDs for aliases. Related concepts and historical labels require explicit scope and approval. Never equate calligraphy with illumination by default.

[D17](D17.md) supplies a private TLS adapter and a pinned multilingual E5 Base CPU container. The v1 passage uses the selected published title, sorted unique theme, material and Work type labels, and a bounded description. The optional creator and origin labels are excluded from this passage version. The provider checks the model fingerprint and vector shape before returning anything internally. [D18](D18.md) caches the validated vectors by stream, model fingerprint and passage digest. A leased job rechecks the release, generation, published source and version before writing. [D19](D19.md) adds the internal semantic branch with one immutable release, a query vector and two filtered k-NN requests. It verifies current publication before taking the maximum score per Work. E5 remains the installed provider and BGE-M3 is isolated to the comparison harness.

**Vectors.** Benchmark multilingual E5 Base against BGE-M3. Embed a deterministic localized title, creator, subjects and bounded description. Record tokenizer truncation. For E5 use query and passage prefixes even for Arabic. Pin model revision, dimensions, distance, normalization, template and preprocessing in the fingerprint. Reject nonfinite or incompatible vectors. Cache by fingerprint and text digest. Never mix models in a generation. Retrieve filtered top K per language, combine by maximum comparable similarity for each work, then rank once. Test translation bias against a combined-vector baseline.

**Fusion.** [D20](D20.md) implements weighted reciprocal rank fusion in search-core for authenticated Search Lab comparisons. This permits a single deduplicated semantic contribution and identical admin explanations. Reconsider native pipelines only after rank parity tests. Default K=100 per branch, one-based ranks, missing contribution zero. Score = wL/(60+rL) + wS/(60+rS). Break ties by documentId. A work ranked 1 and 3 with weights .6/.4 scores .016185 approximately. Keyword and semantic modes bypass the other branch. Offer precise .85/.15, balanced .60/.40 and discovery .35/.65. Weights sum to one. Apply identical eligibility filters before candidate selection. On inference timeout hybrid returns lexical with a warning, explicit semantic returns 503. Never silently broaden filters.

## 5. API and facet semantics

The existing Next.js GET /api/v1/search contract stays in place. The [D22 adapter](D22.md) translates explicit `backend=discovery` requests for verified specific Work types on non-production hosts with a matching `DISCOVERY_SEARCH_PROFILE`. Preserve mixed results, stories, unsupported selections and both original backends. See the [platform GET contract](platform-search.openapi.yaml) and [typed caller](../examples/next/platform.ts). The [D10 public API](D10.md) supports lexical search and browse on hosts with synchronization enabled. POST /api/discovery/search accepts this example payload.

```json
{"query":"Ottoman مصحف","locale":"ar","profile":"lexical","filters":{"institutionIds":["i1","i2"],"themeIds":["t1"],"year":[1500,1600]},"facets":["themeIds"],"page":1,"pageSize":20}
```

Example response with one verified Work.

```json
{"items":[{"documentId":"w1","identifier":"MS-01","title":"مصحف عثماني","locale":"ar","snippet":"حبر وذهب على ورق","year":[1510,1560]}],"facets":{"themeIds":[{"id":"t1","label":"الخط","locale":"ar","count":1}]},"meta":{"release":"r2","effectiveMode":"lexical","scope":"all","total":1,"page":1,"pageSize":20,"hasMore":false,"snapshot":"67d18162-98d4-4368-9031-5055b647fa67"}}
```

Allow only published profiles and configured fields. Limit input to 256 characters, 12 facets, 20 values per filter and 48 hits per page. Reject invalid ranges and unknown keys with 400, rate limits with 429 and backend failures with sanitized 503 plus request ID. Do not expose vectors, index names or raw errors. Return selected locale then published fallback with actual language. Never use raw HTML highlights.

Use OR within a facet and AND across facets. Inclusive interval overlap requires dateStart ≤ requested end and dateEnd ≥ requested start. Exclude unknown dates from constrained searches. Count each work once per bucket under all active filters. Empty queries use filtered browse. Browse and lexical totals cover all matching records. For [D21](D21.md) semantic and hybrid modes, counts describe the entire deduplicated candidate window before pagination. The optional published `rankedProfiles` list requires a vector generation. Use `scope: candidates` with a per-branch `candidateLimit` and `exhausted`. Keyword fallback returns `scope: all` and `warning: semantic_unavailable`. Label this limit in both languages. Keep K fixed across pages, flag exhaustion and reset pagination on revision changes. Use a short-lived opaque snapshot token bound to query, filters and release for continued ranked pages. Recheck visibility on every page. D21 freezes ranked IDs and scores for two minutes. Any changed candidate projection or release requires a restart with HTTP 409.

GET /api/discovery/config returns public labels, facet order, modes and limits. For [schema version 2](D12.md), expose only visible filters in order. Request buckets for term keys only. Apply inclusive year bounds through `filters.year`. Reject hidden and out-of-bounds selections before retrieval. Keep suggestions and related works behind separate opt-in routes after v1. See the [OpenAPI contract](discovery.openapi.yaml) and [typed Next.js example](../examples/next/discovery.ts).

## 6. Administrative workflows

The first seven screens below form the primary navigation in reading order. Show only permitted links. Place Health and Search setup beside the connection status. Preserve existing deep links, including the draft ID. Confirm before navigation or a reset discards unsaved settings, grades, release reasons or generation tags. Focus **Keep editing** first and return focus on cancellation. Searches and previews need no confirmation.

| Screen | Behavior |
|---|---|
| [Search playground (D10a)](D10a.md) | Try identifiers and bilingual queries, browse, filter by institution, theme and year, and page through the active release. Show elapsed time, total hits, rank, score when applicable, code, localized title, language and safe highlights. Link to Content Manager subject to Work read permission. |
| [Fields & filters (D12)](D12.md) | Let operators preview and approve eligible published sources for new drafts within the host policy or verified snapshot. Build custom term facets from approved Work fields and relations with optional equality conditions. Choose display fields, bilingual labels, controls, sort order, fallback, bucket limits and visibility. Keep indexed fields and year bounds separate. Flag missing paths. |
| [Language rules (D13)](D13.md) | Compare exact, normalized, folded and stemmed tokens against their original text. Configure digit conversion, Arabic normalization, stop words, keyword protection and stemming per language. English normalization controls lowercasing and accent folding together, with a separate folding option. Require a completed generation bound to the revision for changed analysis. |
| [Vocabulary (D14)](D14.md) | Link to Search Term Group in Content Manager, compare published equivalents with active search on open, load them into a proposal on request, review [draft files](VocabularyImport.md), [verify authority targets](AuthorityPicker.md), manage scoped rules, preview up to eight one-hop expansions and reject cycles and duplicates. |
| [Ranking (D15)](D15.md) | Edit five lexical boosts, up to eight approved individual overrides, language preference and K. Validate preset or custom weights for [hybrid Lab comparisons](D20.md). Preview matched fields and scores by immutable draft ID. |
| [Search Lab (D16)](D16.md) | Compare active and draft top ten, inspect rank changes, matched query terms, rule IDs, branch ranks and timing, grade 0–3 and export development metrics. Lexical failures stop comparison. [D20](D20.md) shows hybrid contributions and reports keyword fallback separately. |
| [Drafts & releases](Releases.md) | List and compare drafts, carry settings between installations, track required builds and review the previous release. Record the publisher’s reason. Independent approvals and test evidence remain external review steps. |
| [Health](D23.md) | Compare published Works, active index and per-language embedding counts. Show queue age, drift, quarantine totals, rebuild progress and aggregate latency. Restrict job identifiers, audit history, repairs, retries and staging to operators. |
| [Search setup](Setup.md) | Require view and operate. Check server-approved profiles and inspect the namespace before confirming the first binding. [Create only the initial generation](Provisioning.md). Enable sync separately on the server. |

[D03](D03.md) registers server-enforced actions for view, judge, edit, publish and operate. The overview uses the read identity and the operations check uses the indexing identity. Apply the corresponding permission directly to every future handler. Editors cannot activate releases. Operators cannot change relevance through retry routes. Admin preview uses published corpus only. Support keyboard operation, focus management, translated errors, RTL layout and bidi isolation for identifiers. Never mirror codes.

D10a requires an authenticated admin handler with `plugin::discovery.view`. Reuse D10 request validation, visibility checks and result ordering. Add scores and timing only to the admin response. Render highlights as escaped text with marked spans. Keep the public contract unchanged.

On the [D01b viewer](D01b.md), build an isolated D05-compatible lexical generation from the allowlisted published snapshot. Preserve Work document IDs for Content Manager links. Label the snapshot and explain that Work edits do not update it. Support local file review, draft creation, Lab comparisons, activation and reversal with the same admin permissions as synchronized hosts. Rebuild analyzer changes only from the verified projection, including after a restart. Keep synchronization disabled, leave `discovery-platform-works` untouched and expose no public snapshot endpoint. If the compatible index is unavailable, show setup guidance instead of silently switching sources.

Profile, query-time expansion and label edits are query-only. Discovery imports published Search Term Groups as query rules. Changes to the separate platform index’s analyzer-bound synonyms still require a rebuild. Changing indexed fields or analysis requires a new generation. Semantic input changes require re-embedding affected text. Model changes require a complete vector generation. A draft requiring a rebuild may only be previewed on its compatible staged generation. Validate imports against schema and environment provider allowlists. Exclude secrets and host addresses from exports.

## 7. Verification and operations

Use private TLS endpoints and separate read and indexing identities. Configure cluster credentials, approved model endpoints, quotas and timeouts outside the admin UI. Record aggregate latency, errors, fallback and zero-result rates by mode and language. [D23](D23.md) retains process-local 15-minute statistics and [shared aggregate counters](Monitoring.md) for 48 hours. The shared report compares successive 24-hour zero-result rates and estimates P95 over 15 minutes. It includes publication and embedding worker heartbeats. Keep job identities separate from aggregate telemetry. Disable raw query logging by default, including proxies. Back up plugin tables with Strapi and test restore into an isolated environment.

The [D24 evidence](D24.md) separates synthetic target metrics from independent judgments, first requests from warm traffic and delivered hybrid results from keyword fallback. The offline coordinator holds blind rankings outside the admin and public APIs. [Roadmap.md](Roadmap.md#evaluation-plan) defines the provisional thresholds. Run integration tests against the pinned engine, including filtered vector recall against exhaustive scoring on small fixtures. Test crash recovery during activation and stale-vector rejection after a withdrawal. Retain a feature-flag rollback to the previous application search independent of plugin rollback.

[D25](D25.md) adds an operator-only `recover` command for a database-only restore into an empty cluster. It requires the current revision, expected epoch, completed replacement generation and confirmed absence of every active and retained index and alias. Replay, validation and alias checks precede an audited cutover that clears missing mirror leases and leaves no rollback target. Establish a new verified predecessor before resuming traffic. Ordinary activation keeps its seven-day retention contract. The independent application rollback keeps ingestion running while PostgreSQL serves requests.

### Implementation references

[Strapi admin extensions](https://docs.strapi.io/cms/plugins-development/admin-panel-api) · [Locale publication](https://docs.strapi.io/cms/api/document-service/locale) · [Arabic analyzer](https://docs.opensearch.org/latest/analyzers/language-analyzers/arabic/) · [RRF](https://docs.opensearch.org/latest/search-plugins/search-pipelines/score-ranker-processor/) · [Hybrid aggregation scope](https://docs.opensearch.org/latest/vector-search/ai-search/hybrid-search/aggregations/) · [E5](https://huggingface.co/intfloat/multilingual-e5-base) · [BGE-M3](https://huggingface.co/BAAI/bge-m3)
