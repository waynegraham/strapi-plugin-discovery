# Strapi Discovery | GitHub backlog

D-numbers are stable planning references. Each heading is a separate issue. Apply the [platform baseline](docs/Platform.md) to AlMadar tasks.

## [D01] Bootstrap plugin and disposable Strapi host

Milestone M1 · Depends on no earlier issue

Build the standalone TypeScript plugin, disposable Strapi 5.67.0 host, worker entry point and Node 24/npm 11 CI scripts. Include an authenticated bilingual connection overview.

### Acceptance criteria

- [x] Fresh locked install builds both admin and server.
- [x] Compose boots isolated PostgreSQL and OpenSearch and the CI workflow includes a real smoke query.
- [x] Attach reproducible evidence and update affected documentation per AGENTS.md.

See [D01 verification](docs/D01.md) for the local runs and CI runner requirements, [hosted checks](https://github.com/waynegraham/strapi-plugin-discovery/actions/workflows/ci.yml) for current results and [macOS development setup](docs/macOS.md) for a first bilingual search.

See Technical-Specification.md and Roadmap.md for contracts and release gates.

## [D01a] Import a frozen Search Lab snapshot for local development

Milestone M1 · Depends on D01

Seed a separate persistent Discovery host from a verified local Search Lab copy. Keep source files, state and derived data out of Git and CI.

### Acceptance criteria

- [x] Offline validation checks digests, publication evidence, fields and unique source IDs before writing.
- [x] Preserve source document IDs and bilingual text. Reimport without duplicates or overwriting edits.
- [x] Rebuild a local index from published allowlisted fields and verify counts and withdrawal using synthetic tests.
- [x] Document the persistent host, isolation, rollback and verification in [docs/D01a.md](docs/D01a.md).

## [D01b] Restore an isolated AlMadar catalog for relation-aware indexing

Milestone M1 · Depends on D01a

Restore a verified local PostgreSQL dump for offline indexing. Keep the Search Lab library intact. The full editorial host and live event checks remain separate.

### Acceptance criteria

- [x] Verify the archive and restore into an isolated project with account, session, token and webhook data excluded.
- [x] Verify foreign keys, index validity, publication counts and read-only defaults.
- [x] Index published Works with allowlisted published relations and verify document contents before alias activation.
- [x] Import that projection into a separate persistent Strapi Content Manager and verify Work links and agent credits.
- [x] Verify [expanded ranking sources and legacy draft recovery](tests/viewer-editor.mjs) in separate snapshot histories.
- [x] Exercise draft and hidden relations and Arabic search with synthetic fixtures. Document [operation and rollback](docs/D01b.md).
- [x] Extend the private viewer with [local lexical releases](docs/D01b.md#try-synonyms-on-port-1339) while preserving the original restore and public API boundary. Exercise [restart, comparison, analyzer copy and reversal](tests/viewer-editor.mjs) on disposable Works.

## [D02] Validate host compatibility and event delivery

Milestone M1 · Depends on D01

Check OpenSearch 3.9.0 and 3.10.1 and the full platform lockfile. Trace Document Service and transaction behavior using the pilot schema.

### Acceptance criteria

- [x] Matrix covers paired-field removal on republish, full unpublish, native locale publish, bulk withdrawal, deletion and related edits.
- [x] Forced rollback test documents outbox strategy and missed-event recovery.
- [x] Attach reproducible evidence and update affected documentation per AGENTS.md.

See [D02 results and reproduction steps](docs/D02.md) for the event matrix, forced failures, platform dependency check and D06 outbox decision.

## [D03] Establish server permissions and connection policy

Milestone M1 · Depends on D01

Implement typed deployment settings, private clients and five admin actions.

### Acceptance criteria

- [x] Tests deny each unauthorized operation directly at its route.
- [x] Invalid certificates fail and credentials never reach admin bundles or logs.
- [x] Attach reproducible evidence and update affected documentation per AGENTS.md.

See [D03 access matrix and connection tests](docs/D03.md). Judge, edit and publish have read-only capability checks. Their future write handlers require independent authorization tests.

See Technical-Specification.md and Roadmap.md for contracts and release gates.

## [D04] Define public work adapter and fixtures

Milestone M1 · Depends on D02, D03

Create strict allowlisted projections and a reusable schema adapter. Map paired title and description fields, iabCode, years and approved relations in the AlMadar adapter. Compare with platform documents.ts.

### Acceptance criteria

- [x] A bilingual fixture produces one logical record with stable IDs.
- [x] Draft translations, restricted fields and private relations are absent from snapshots.
- [x] Gate [optional origin and creator labels](docs/D04.md#optional-ranking-sources) by language, schema and publication. Verify [role and agent changes](tests/compat/ranking-sources.mjs).
- [x] Attach reproducible evidence and update affected documentation per AGENTS.md.

See [D04 projection rules and verification](docs/D04.md) and the [expected public snapshot](tests/fixtures/work.public.json). Editorial review of language eligibility and linked authorities remains an M1 release gate.

See Technical-Specification.md and Roadmap.md for contracts and release gates.

## [D05] Build Arabic and English mappings

Milestone M2 · Depends on D04

Generate versioned templates for exact, normalized and stemmed text, codes, IDs and years.

### Acceptance criteria

- [x] Real analyzer tests cover أوقاف, اوقاف, ١٢٣, Qurʾān and Quran.
- [x] Reviewer records a collision case and verifies original text survives.
- [x] Attach reproducible evidence and update affected documentation per AGENTS.md.

See [D05 engineering review and verification](docs/D05.md#collision-review) and the [analyzer fixtures](tests/fixtures/analysis.json). Arabic editorial review of the recorded collisions remains open before ranking sign-off.

See Technical-Specification.md and Roadmap.md for contracts and release gates.

## [D06] Implement publication synchronization

Milestone M2 · Depends on D04, D05

Queue durable per-work invalidations and idempotent worker writes with pg-boss.

### Acceptance criteria

- [x] Duplicate and reordered jobs converge on latest publication.
- [x] Republishing without Arabic removes its text and preserves English. Full withdrawal deletes the work. Also test native locale withdrawals.
- [x] Attach reproducible evidence and update affected documentation per AGENTS.md.

See [D06 synchronization, migration and verification](docs/D06.md) and the [pg-boss publication tests](tests/compat/sync.mjs). The worker targets one generation. Authority invalidation and reconciliation follow in D07.

See Technical-Specification.md and Roadmap.md for contracts and release gates.

## [D07] Propagate authority edits and reconcile drift

Milestone M2 · Depends on D06

Track reverse edges, retry failures and compare source hashes nightly.

### Acceptance criteria

- [x] Rename and unlink fixtures refresh all affected works only.
- [x] Missed deletion is repaired and poison job can be quarantined and retried.
- [x] Attach reproducible evidence and update affected documentation per AGENTS.md.

See [D07 verification and operator commands](docs/D07.md), the [authority and drift tests](tests/compat/repair.mjs) and [quarantine replay](tests/compat/sync.mjs). D08 covers switching generations under concurrent writes.

See Technical-Specification.md and Roadmap.md for contracts and release gates.

## [D08] Rebuild generations under concurrent edits

Milestone M2 · Depends on D06, D07

Add watermark replay, write barrier, validation and generation aliases.

### Acceptance criteria

- [x] Writes during backfill survive cutover including deletes.
- [x] Crash before activation leaves old generation readable and resumable.
- [x] Attach reproducible evidence and update affected documentation per AGENTS.md.

See [D08 verification and operator commands](docs/D08.md), the [concurrent rebuild and rollback tests](tests/compat/rebuild.mjs) and the [separate worker probe](scripts/example-worker.mjs). The release is lexical only. D09 adds bilingual BM25 planning.

See Technical-Specification.md and Roadmap.md for contracts and release gates.

## [D09] Implement bilingual BM25 planning

Milestone M2 · Depends on D05, D06

Route codes to exact lookup, detect script and boost fields with stable ties.

### Acceptance criteria

- [x] Filtered exact code ranks first only when eligible.
- [x] Mixed and single-script fixtures retrieve expected works once each.
- [x] Attach reproducible evidence and update affected documentation per AGENTS.md.

See [D09 ranking evidence and internal contract](docs/D09.md), the [synthetic judgments](tests/fixtures/lexical.json) and [engine comparison](tests/lexical.mjs). D10 adds the public API and visibility checks.

See Technical-Specification.md and Roadmap.md for contracts and release gates.

## [D10] Deliver public search and browse API

Milestone M2 · Depends on D03, D07, D09

Implement validated request and response schemas, visibility checks, localized results and facets.

### Acceptance criteria

- [x] OR, AND, unknown dates and interval overlap pass integration fixtures.
- [x] Invalid fields fail and withdrawn works cannot leak through results or counts.
- [x] Document translation of the existing platform request and response, including limits, unsupported filters and exact totals.
- [x] Attach reproducible evidence and update affected documentation per AGENTS.md.

See the [API and platform translation](docs/D10.md), [OpenAPI contract](docs/discovery.openapi.yaml) and [verification results](docs/D10a.md#verification).

## [D10a] Basic Search Playground

Milestone M2 · Depends on D01b, D10

Add a read-only **Discovery → Search Playground** screen in Strapi Admin so editors can try the active lexical search on published Works before D16.

### Acceptance criteria

- [x] Search by full identifier, Arabic, English, transliteration or mixed text. Support empty-query browse, institution and theme filters, an inclusive year range, clearing filters and paging.
- [x] Show total matches, elapsed time and ranked results with identifier, localized title, actual language, safely highlighted matches and relevance score where applicable. Link to the correct Content Manager Work when permitted.
- [x] Require authenticated `plugin::discovery.view` access on the server. Reuse D10 validation, filtering and visibility checks. Verify that withdrawn text, labels and counts stay hidden. Keep scores and timing in the admin preview and keep raw engine details out of the browser.
- [x] Support the disposable example and the [D01b viewer](docs/D01b.md) on port 1339. Provide a separate D05-compatible index of the published snapshot for D09 and document setup, refresh and rollback. Preserve the viewer alias, local edits and read-only restore.
- [x] Cover loading, no results, missing index and recoverable error states. Verify keyboard use, RTL layout and isolated Latin codes. Attach bilingual screenshots and synthetic integration, access and browser test results per AGENTS.md.
- [x] [Verify](tests/browser.mjs) AlMadar blue (`#222D64`) on the playground banner and Apply filters button in [English](docs/images/playground-en.png) and [Arabic](docs/images/playground-ar.png).
- [x] [Check the connection indicator](tests/browser.mjs) for success, missing configuration, outage, failed checks and recovery. Keep a visible status label in [English](docs/images/help-en.png) and [Arabic](docs/images/help-ar.png).
- [x] Group the permitted links in workflow order and move Health beside Search setup. [Check keyboard navigation](tests/navigation-browser.mjs), preserve draft links from [D27 / GitHub #2](https://github.com/waynegraham/strapi-plugin-discovery/issues/2) and warn before discarding edits in [English](docs/images/unsaved-en.png) and [Arabic](docs/images/unsaved-ar.png).

See [setup, screenshots and verification](docs/D10a.md), [administrative workflows](docs/Technical-Specification.md#6-administrative-workflows) and the [roadmap](docs/Roadmap.md). D16 adds draft comparisons, judgments and evaluation.

## [D11] Version drafts and releases

Milestone M3 · Depends on D08, D10

Persist snapshots, validate configuration imports and bind revisions to compatible generations.

### Acceptance criteria

- [x] Stale publish returns 409 and unauthorized activation fails.
- [x] Test query-only release, staged rebuild and audited rollback with concurrent reads.
- [x] Attach reproducible evidence and update affected documentation per AGENTS.md.

See the [D11 contract, migration and evidence](docs/D11.md), [release tests](tests/releases.mjs) and [admin permission matrix](tests/access.mjs).

## [D12] Build field and facet editor

Milestone M3 · Depends on D11

Expose approved paths, term and range settings, localized labels and ordering.

### Acceptance criteria

- [x] Schema drift blocks unsafe changes and explains the path.
- [x] Draft preview updates facet order while public config stays unchanged.
- [x] Add, configure and remove custom facets from approved Work scalars and published relations, including a role condition on the same agent credit.
- [x] Check bilingual labels, searchable lists, count and label sorting, source privacy, withdrawal and pagination in the builder extension.
- [x] Reorder approved fields by drag, keyboard or arrow buttons and change visibility from the list. Reopen a draft with the edited order and visibility intact.
- [x] Explain approved fields, term lists, year bounds, custom sources and preview counts in English and Arabic. Keep focus and edits when Help closes.
- [x] Let operators preview bilingual values, approve eligible sources, require exact settings and confirm changes affecting drafts or active filters. Enforce approvals when saving, submitting and publishing.
- [x] Support custom filters in the restored viewer using only verified published values. Keep approvals separate by snapshot and preserve active filters across approval changes.
- [x] Attach reproducible evidence and update affected documentation per AGENTS.md.

See the [D12 editor, API, screenshots and results](docs/D12.md), [schema and publication checks](tests/fields.mjs), [browser tests](tests/browser.mjs), [bilingual approval and help checks](tests/fields-browser.mjs), and [viewer checks](tests/viewer-editor.mjs).

## [D13] Build analyzer inspection and language settings

Milestone M3 · Depends on D05, D11

Show engine tokens, protected terms, normalization options and rebuild impact.

### Acceptance criteria

- [x] Arabic tokens match engine output and original forms remain visible.
- [x] Unbuilt analyzer draft cannot preview against incompatible generation.
- [x] Configure [per-language filters](docs/D13.md#analysis-rules) in one draft with OpenSearch links, combined English normalization and separate accent control. Preserve existing fingerprints and revision digests.
- [x] Explain token rows, positions and filter effects in [English and Arabic help](docs/D13.md#understanding-tokens). Verify keyboard access, RTL examples and focus return.
- [x] Attach reproducible evidence and update affected documentation per AGENTS.md.

See the [D13 guide, screenshots and results](docs/D13.md), [engine comparisons](tests/languages.mjs), [worker checks](tests/compat/rebuild.mjs) and [browser tests](tests/browser.mjs).

## [D14] Implement scoped vocabulary editor

Milestone M3 · Depends on D09, D11

Snapshot approved Search Term Groups without double expansion. Persist approved aliases, directional rules, relationship type, notes and weighted expansions.

### Acceptance criteria

- [x] One-hop expansion preserves original terms and caps additions at eight.
- [x] Cycle, scope and historical label cases prevent unintended equivalence.
- [x] Link to Content Manager from [Vocabulary](docs/D14.md#manage-term-groups), show published and active groups, and compare changes before explicitly loading a draft. Check [English](docs/images/term-groups-en.png) and [Arabic](docs/images/term-groups-ar.png) keyboard navigation, access guidance and [draft isolation](tests/term-groups-browser.mjs).
- [x] Explain when to use a group or each rule type in [English](docs/images/rule-help-en.png) and [Arabic](docs/images/rule-help-ar.png) help. Check keyboard focus and preservation of unsaved edits, approval and preview in the [browser tests](tests/browser.mjs).
- [x] Explain pending counts, all four group tabs and activation in [English](docs/images/group-help-en.png) and [Arabic](docs/images/group-help-ar.png). [Check](tests/term-groups-browser.mjs) that Help preserves the comparison, selected tab and draft.
- [x] Save the whole vocabulary draft beneath Rule settings in [English](docs/images/rule-save-en.png) and [Arabic](docs/images/rule-save-ar.png). [Verify](tests/term-groups-browser.mjs) keyboard access and saved contents. Keep submission in the header and [hide saving on preview-only hosts](tests/browser.mjs).
- [x] Attach reproducible evidence and update affected documentation per AGENTS.md.

See the [D14 editor, API, screenshots and ranking evidence](docs/D14.md), [rule tests](tests/vocabulary.test.mjs), [integration fixture](tests/vocabulary.mjs) and [browser tests](tests/browser.mjs).

## [D15] Create relevance profile controls

Milestone M3 · Depends on D11, D14

Add boosts, language preference, candidate limit and validated ranking presets.

### Acceptance criteria

- [x] Invalid weights and unknown fields are rejected server-side.
- [x] Draft tuning changes explained order without altering live results and unsupported modes stay disabled.
- [x] Hide fusion controls and preset help on keyword-only hosts, preserve saved weights and [verify controls with Hybrid available](tests/fusion-browser.mjs).
- [x] Offer approved individual boosts and explain inheritance, settings and results with [bilingual keyboard-accessible help](tests/profile-browser.mjs).
- [x] Verify [per-field Preview and Lab signals, ranking deltas, locale withdrawal and rollback](tests/field-ranking.mjs) against disposable OpenSearch.
- [x] Attach reproducible evidence and update affected documentation per AGENTS.md.

See the [D15 controls, API, screenshots and ranking evidence](docs/D15.md), [schema tests](tests/releases.test.mjs), [integration fixture](tests/profiles.mjs) and [browser tests](tests/browser.mjs).

## [D16] Build Search Lab and freeze lexical baseline

Milestone M3 · Depends on D12, D13, D15

Compare top ten, collect grades, import query sets and calculate offline metrics.

### Acceptance criteria

- [x] Hand-scored fixture verifies nDCG, MRR and recall including empty results.
- [x] Export versioned baseline by language and task with blind split isolated.
- [x] Attach reproducible evidence and update affected documentation per AGENTS.md.

See the [D16 Lab, contracts and screenshots](docs/D16.md), [frozen lexical baseline](docs/lexical-baseline-v1.json), [offline metric tests](tests/evaluation.test.mjs), [reviewer integration](tests/lab.mjs) and [browser tests](tests/browser.mjs).

## [D17] Implement private embedding provider

Milestone M4 · Depends on D03, D16

Package inference endpoint with pinned tokenizer, templates, model fingerprint and bounded requests.

### Acceptance criteria

- [x] Arabic and English prefix and truncation fixtures pass for E5.
- [x] Reject incompatible dimensions, nonfinite outputs and unapproved destinations.
- [x] Attach reproducible evidence and update affected documentation per AGENTS.md.

See the [D17 setup, contract and evidence](docs/D17.md), [provider tests](tests/embedding.test.mjs), [transport checks](tests/embedding-transport.mjs), [tokenizer fixtures](inference/test_encoder.py) and [local E5 test](tests/embedding-live.mjs).

## [D18] Backfill vectors and handle stale jobs

Milestone M4 · Depends on D08, D17

Generate separate locale vectors asynchronously with digest caching and resumable progress.

### Acceptance criteria

- [x] Identical text skips inference and edits invalidate affected vectors.
- [x] Delayed inference cannot restore withdrawn text or overwrite newer generation.
- [x] Attach reproducible evidence and update affected documentation per AGENTS.md.

See the [D18 operator guide and evidence](docs/D18.md), [operator tests](tests/vectors.test.mjs), [publication and recovery tests](tests/vectors.mjs) and [real model worker probe](scripts/example-worker.mjs).

## [D19] Evaluate semantic retrieval and select model

Milestone M4 · Depends on D16, D18

Implement prefiltered vector retrieval and compare E5 Base and BGE-M3 with a combined-text baseline.

### Acceptance criteria

- [x] Report filtered recall against exhaustive sample, latency, memory and cross-language scores.
- [x] One work receives one semantic rank and decision record documents tradeoffs.
- [x] Attach reproducible evidence and update affected documentation per AGENTS.md.

See the [D19 decision and measurements](docs/D19.md), [fixture](tests/fixtures/semantic.json), [retrieval tests](tests/semantic.test.mjs), [frozen report checks](tests/semantic-report.test.mjs) and [real worker probe](scripts/example-worker.mjs).

## [D20] Implement weighted rank fusion and fallback

Milestone M5 · Depends on D15, D19

Fuse deduplicated lexical and semantic lists and expose per-branch contributions in Search Lab.

### Acceptance criteria

- [x] Golden tests cover ties, missing ranks, weights and duplicate locales.
- [x] Timeout returns declared lexical fallback for hybrid and 503 for semantic.
- [x] Attach reproducible evidence and update affected documentation per AGENTS.md.

See the [D20 contract and evidence](docs/D20.md), [golden cases](tests/fusion.test.mjs), [Lab integration](tests/fusion.mjs), [English screenshot](docs/images/fusion-en.png) and [Arabic screenshot](docs/images/fusion-ar.png).

## [D21] Implement bounded facets and ranked paging

Milestone M5 · Depends on D10, D20

Count unique candidates and issue opaque short-lived snapshots tied to release and filters.

### Acceptance criteria

- [x] Page changes preserve counts without duplicate works.
- [x] Expired or mismatched snapshots require restart and new withdrawals stay hidden.
- [x] Attach reproducible evidence and update affected documentation per AGENTS.md.

See the [D21 contract and verification](docs/D21.md), [paging tests](tests/paging.test.mjs), [public withdrawal and paging tests](tests/paging.mjs), [English screenshot](docs/images/paging-en.png) and [Arabic screenshot](docs/images/paging-ar.png).

## [D22] Integrate Next.js staging pilot

Milestone M5 · Depends on D21

Adapt the existing Next.js GET /api/v1/search for flagged Works-only queries. Preserve mixed searches, stories and both existing backends. Publish OpenAPI and typed client examples with locale fallback, candidate scope and rollback flag.

### Acceptance criteria

- [x] English and RTL tests show truthful counts and fallback warnings.
- [x] Feature flag restores previous search without rebuilding or losing jobs.
- [x] Attach reproducible evidence and update affected documentation per AGENTS.md.

See the [D22 pilot and rollback](docs/D22.md), [platform changes](examples/next/platform.patch), [GET contract](docs/platform-search.openapi.yaml), [typed example](examples/next/platform.ts) and [packed integration and browser tests](tests/compat/pilot.mjs).

## [D23] Deliver health dashboard and recovery controls

Milestone M6 · Depends on D07, D11, D18

Expose drift, queue age, vector coverage, latency and operator-only retry and rebuild controls.

### Acceptance criteria

- [x] Injected worker failure is visible, retryable and audited.
- [x] Aggregate telemetry excludes raw queries and private diagnostics.
- [x] Attach reproducible evidence and update affected documentation per AGENTS.md.

See the [D23 operator guide and admin contract](docs/D23.md), [recovery and permission tests](tests/health.mjs), [telemetry tests](tests/health.test.mjs), [English dashboard](docs/images/health-en.png) and [Arabic dashboard](docs/images/health-ar.png).

## [D24] Run bilingual acceptance and performance gates

Milestone M6 · Depends on D22, D23

Run blind relevance review, role checks, accessibility and load scenarios from Roadmap.md.

### Acceptance criteria

- [x] Publish per-direction metrics, regressions and keyboard and RTL evidence.
- [ ] Record p95, indexing delay and default-mode decision with reviewer sign-off.
- [x] Attach reproducible evidence and update affected documentation per AGENTS.md.

See the [D24 local measurements and release record](docs/D24.md), [synthetic target comparison](docs/d24-report.json), [accessibility scans](docs/d24-accessibility.json) and [blind review workflow](scripts/study.mts). Keep BM25 as the Discovery default and PostgreSQL in production. Independent editorial grades, manual contrast verification, staging measurements and reviewer sign-off remain open.

## [D25] Rehearse recovery and package v1

Milestone M6 · Depends on D24

Require a platform ADR before enabling production OpenSearch or workers. Document clean install, migration, backup restore, staged rollout and rollback responsibilities.

### Acceptance criteria

- [x] Restore in isolation and reconstruct indices including edits during rebuild.
- [x] Rehearse both rollback paths and attach release checklist with unresolved risks.
- [x] Attach reproducible evidence and update affected documentation per AGENTS.md.

See the [D25 runbook and release checklist](docs/D25.md), [isolated recovery drill](tests/recovery.mjs), [frontend rollback](tests/compat/pilot.mjs) and [local packaging](scripts/package-v1.mjs). The v1 candidate remains on hold. D24 approvals and a separate accepted platform ADR are outstanding. No production service or worker has been enabled.

## [D26] Distinguish filter choices that share a name in Search playground

[GitHub #1](https://github.com/waynegraham/strapi-plugin-discovery/issues/1) · Related work · D10a, D12, D21

In the paging example, search for `panel` and look under Institution. Two independent choices both read “Shared name” with a count of 1. See `docs/images/paging-en.png` and `docs/images/d24-paging-ar.png`. The checkboxes filter by different IDs, but staff cannot tell which institution they are selecting. The same ambiguity can occur when translations fall back to another language.

### Acceptance criteria

- [x] Give colliding choices distinct visible and accessible labels using a permitted public qualifier or the stable filter ID. Leave unique labels uncluttered.
- [x] Keep independent counts and selections for each ID. Test selecting either and both, changing language and clearing filters. Never restore withdrawn labels.
- [x] Verify English and Arabic with keyboard navigation, right-to-left layout and synthetic data. Attach screenshots and update the staff guide.

[Staff guide](docs/Staff-guide.md#search-playground) · [دليل الاستخدام](docs/Staff-guide.ar.md#تجربة-البحث) · [English](docs/images/playground-edits-en.png) · [العربية](docs/images/playground-edits-ar.png) · [Keyboard checks](tests/playground-browser.mjs)

## [D27] Make saved drafts easy to reopen and hand off for review

[GitHub #2](https://github.com/waynegraham/strapi-plugin-discovery/issues/2) · Related work · D11–D16

Save a change in Fields & facets. The confirmation links to a long ID, but the current address can still point to the editor without that draft. Leave the screen and return through the menu. There is no draft list. After submission the notice gives no next step. In Search Lab, Saved draft asks for a Draft UUID, which is easy to confuse with the shorter codes on results.

### Acceptance criteria

- [x] Offer an accessible way to copy the full draft link and ID in all four editors. Ensure bookmarks after save reopen that revision. Explain how to return to active settings.
- [x] After saving, explain who can submit. After submission, state that active search is unchanged, identify the publisher handoff and flag any required preview build. Avoid implying an automatic notification.
- [x] Let a reviewer identify the right saved draft in Lab without guessing which code to paste. Test a copied link, a stale draft and a role without editing rights.
- [x] Verify English and Arabic with keyboard navigation, right-to-left layout and synthetic data. Attach screenshots and update the staff guide.

[Guide](docs/Releases.md) · [English](docs/images/releases-en.png) · [العربية](docs/images/releases-ar.png) · [Keyboard checks](tests/releases-browser.mjs)

## [D28] Help editors select the right authority for a vocabulary rule

[GitHub #3](https://github.com/waynegraham/strapi-plugin-discovery/issues/3) · Related work · D14

Choose Vocabulary → Add rule → Authority alias or Historical name. The form asks for an Authority document ID without showing where to find it or which record it identifies. A pasted ID can appear under Added terms even when it cannot match an eligible Work. This makes a Work code or an ID from a different collection look plausible.

### Acceptance criteria

- [x] Explain the required record type and help editors locate or select a published authority within the chosen scope. Show its permitted label alongside the stable ID, including when labels collide.
- [x] Clearly distinguish an expansion preview from confirmation that the target exists and can match. Give actionable feedback for an unmatched ID or changed scope without exposing private or withdrawn records.
- [x] Verify English and Arabic with keyboard navigation, right-to-left layout and synthetic data. Attach screenshots and update the staff guide.

[Guide](docs/AuthorityPicker.md) · [English](docs/images/authority-en.png) · [العربية](docs/images/authority-ar.png) · [Keyboard checks](tests/authority-browser.mjs)

## [D29] Explain Search Lab measures and incomplete grading before comparing results

[GitHub #4](https://github.com/waynegraham/strapi-plugin-discovery/issues/4) · Related work · D16, D20

Run Compare, grade just one Work, save and choose Evaluate. The report should explain how missing grades affect the numbers and show which direction indicates an improvement. Keep the partial report available for review.

### Acceptance criteria

- [x] Provide accessible plain-language definitions, the relevant cutoffs and improvement direction for each measure. Make Active and Draft values unambiguous in both reading directions.
- [x] Explain that Evaluate covers all development queries, how missing grades affect results and when keyword fallback was used. Keep incomplete reports available and make their limitations clear.
- [x] Test a fully graded set, a partially graded set and a query with no results. Preserve the existing calculations and export format.
- [x] Verify English and Arabic with keyboard navigation, right-to-left layout and synthetic data. Attach screenshots and update the staff guide.

[Reviewer guide](docs/Staff-guide.md#search-lab) · [دليل المراجعين](docs/Staff-guide.ar.md#مختبر-البحث) · [English](docs/images/lab-en.png) · [العربية](docs/images/lab-ar.png) · [Keyboard and grading checks](tests/lab-browser.mjs) · [Fallback checks](tests/fusion-browser.mjs)

## [D30] Show when playground results still reflect the previous search

[GitHub #5](https://github.com/waynegraham/strapi-plugin-discovery/issues/5) · Related work · D10a, D21

Run a search with multiple pages. Change the words or tick a filter, then choose Next without submitting. The visible form shows the new criteria while paging uses the previous search. Changing result language instead immediately submits the pending criteria. Staff can attribute counts or ranks to the wrong search.

### Acceptance criteria

- [x] Make pending changes apparent for text, filters, years and mode. Show which criteria the results represent or prevent paging until changes are applied or discarded.
- [x] Make the effect of switching result language clear. Applying changes should restart on the first page and keep counts, highlights and mode consistent.
- [x] Cover both keyword and ranked paging, including expired results and the difference between Clear filters and Clear search.
- [x] Verify English and Arabic with keyboard navigation, right-to-left layout and synthetic data. Attach screenshots and update the staff guide.

[Staff guide](docs/Staff-guide.md#search-playground) · [دليل الاستخدام](docs/Staff-guide.ar.md#تجربة-البحث) · [English](docs/images/playground-edits-en.png) · [العربية](docs/images/playground-edits-ar.png) · [Keyboard checks](tests/playground-browser.mjs)

## [D31] Give staff a clear next step when search is unavailable

[GitHub #6](https://github.com/waynegraham/strapi-plugin-discovery/issues/6) · Related work · D01, D10a, D13, D20, D23

When the Playground lacks a ready index, the message suggests running `npm start` or `npm run platform:start`. Search Lab asks reviewers to check a vector index and embedding service. A staff member may also see Connected because it checks read access only. The explanation on the connection badge relies on a hover title.

### Acceptance criteria

- [x] Replace developer commands in the staff interface with role-appropriate instructions. Distinguish a failed connection, an unready catalog and an unavailable semantic search. Keep setup commands in the operator documentation.
- [x] Make the scope of Connected and Check again available without a mouse. Explain when to retry, use Keyword or contact the search operator and which safe details to share.
- [x] Test a connected engine with no ready index, a disconnected engine and unavailable semantic search. Preserve explicit fallback warnings and keep private diagnostics out of messages.
- [x] Verify English and Arabic with keyboard navigation, right-to-left layout and synthetic data. Attach screenshots and update the staff guide.

[Guide](docs/Staff-guide.md#getting-help) · [English](docs/images/help-en.png) · [العربية](docs/images/help-ar.png) · [Keyboard checks](tests/browser.mjs) · [Semantic outage checks](tests/fusion-browser.mjs)

## [D32] Guide initial configuration and provisioning

Local follow-up to D03, D05, D06, D23 and D25. [Installation](docs/Setup.md) · [Provisioning checks](docs/Provisioning.md) · [Local rollout checks](docs/Development.md#local-rollout-checks)

- [x] Lead with a disposable first search and document installation on an approved Work host.
- [x] Restrict profile selection to approved HTTPS origins and server-held identities. Preserve single-endpoint deployments.
- [x] Test independent grants, profile binding under concurrency, conflict handling, a first scan and idempotent retries.
- [x] Verify keyboard operation and direction in [English](docs/images/setup-en.png) and [Arabic](docs/images/setup-ar.png).
- [ ] Confirm actual staging grants, backup ownership, replica policy and deployment approval before use.

## [D33] Review vocabulary files before creating draft groups

Local follow-up to D14 and D28. [Import contract](docs/VocabularyImport.md)

- [x] Validate UTF-8 CSV, classified JSON and draft packs, reporting each skipped group.
- [x] Check read and create permissions, concurrent changes, duplicate imports and rollback of partial writes. Keep existing records, publication and releases unchanged.
- [x] Verify keyboard and file review in [English](docs/images/vocabulary-import-en.png) and [Arabic](docs/images/vocabulary-import-ar.png).
- [x] Verify the local importer on the generated D01b host in [English](docs/images/viewer-import-en.png) and [Arabic](docs/images/viewer-import-ar.png), including keyboard operation and hidden controls for restricted roles.
- [ ] Obtain bilingual editorial approval for the private vocabulary and review target inventory conflicts before importing.

## [D34] Support operators and publishers through rollout

Local follow-up to D11, D23 and D27. [Releases](docs/Releases.md) · [Monitoring](docs/Monitoring.md)

- [x] Compare saved settings, stage rebuilds, validate draft transfers, record activation reasons and rehearse rollback on disposable releases.
- [x] Verify shared traffic, zero-result trends, worker signals, retention, viewer isolation and operator actions in [English](docs/images/monitoring-en.png) and [Arabic](docs/images/monitoring-ar.png).
- [x] Use consistent status dots for connections, active settings, drafts and worker signals. Verify keyboard access and focus return for [release help](tests/releases-browser.mjs) and [Health help](tests/health-browser.mjs) in [English](docs/Staff-guide.md#health) and [Arabic](docs/Staff-guide.ar.md#حالة-البحث).
- [ ] Complete the [D24 acceptance gates](docs/D24.md), external alert configuration and independent sign-off for the [D25 rollout](docs/D25.md).

## [D35] Support mixed content in Discovery

[GitHub #10](https://github.com/waynegraham/strapi-plugin-discovery/issues/10) · Milestone M7 · Depends on D04, D08, D10, D21

Extend the Works pilot to search and browse Works, Research Essays and Curated Stories in one result set. Keep content types distinct from Work type slugs.

### Acceptance criteria

- [ ] Use the content type UID and document ID together through indexing, ranking, deduplication, page tokens and removal. Test two different types sharing a document ID.
- [ ] Define typed requests and results with a content type, localized title, actual content language, safe snippet and the appropriate code or slug. Preserve existing Work clients and exact code lookup.
- [ ] Cover unrestricted, single-type and mixed selections. Test stable pages, distinct counts, empty queries and stale page rejection. Label bounded candidate counts separately from exact totals.
- [ ] Verify publication, per-language visibility, retries, reconciliation and withdrawal for each type. Document versioned mapping changes, backfill, cutover and rollback to the previous Work release.

## [D36] Include Research Essays in Discovery

[GitHub #11](https://github.com/waynegraham/strapi-plugin-discovery/issues/11) · Milestone M7 · Depends on D35 (#10)

Make published `api::research-essay.research-essay` records independently searchable and selectable under Type.

### Acceptance criteria

- [ ] Search bilingual titles and abstracts. Review contributor names and section text for inclusion. Extract only approved public text and exclude raw HTML, private fields and unpublished relations.
- [ ] Show a localized Research Essay result linking to `/{locale}/research/{slug}`. Test an essay without a hero image or PDF and verify that multiple sections produce one result.
- [ ] Agree how essays participate in Year and Work-specific filters. Keep `publishDate` separate from object creation dates. Verify the agreed behavior with and without a Type selection.
- [ ] Test publication, edits, slug changes, locale withdrawal and unpublishing. Verify that stale text disappears from snippets, search matches and counts.

## [D37] Include Curated Stories in Discovery

[GitHub #12](https://github.com/waynegraham/strapi-plugin-discovery/issues/12) · Milestone M7 · Depends on D35 (#10)

Make eligible `api::curated-story.curated-story` records searchable alongside Works and Essays and preserve the platform’s Story selection.

### Acceptance criteria

- [ ] Search approved bilingual titles and story text. Return one localized card per listed, published Story linking to `/{locale}/stories/{slug}`. Keep the existing `type=story` URL working.
- [ ] Enforce `hideFromListings` even when a Story is reachable by direct link. Verify unfiltered behavior for linked Works, galleries and stories without links against the platform.
- [ ] With Work filters applied, require one eligible linked Work to satisfy all active Work filters. Test a Story with multiple matching Works and a negative case where different Works satisfy different filters.
- [ ] Recheck links, visibility, snippets, counts and continued pages after hiding, unpublishing, changing a locale or withdrawing a linked Work.

## [D38] Match the seven frontend filter groups

[GitHub #13](https://github.com/waynegraham/strapi-plugin-discovery/issues/13) · Milestone M7 · Depends on D12, D26 (#1), D36 (#11), D37 (#12)

Match the AlMadar search sidebar in English and Arabic. Use Type, Year, Place, Material, Institution, Biennale Edition and Gallery as the starting order. Keep Theme optional.

### Acceptance criteria

- [ ] Type combines CMS-ordered Work types with Research Essay and Curated Story. Keep other type choices and their counts available when a type is selected.
- [ ] Year supports Gregorian and Hijri calendars, Arabic digits, one or both bounds, inclusive overlap, named ranges and the dated-object summary. Compare estimated Hijri years and partially dated Works with the platform.
- [ ] Make Place a built-in bilingual filter using published origin values. Preserve existing custom Place layouts without duplicate controls or lost selections.
- [ ] Verify Material uses only medium records, Institution uses published names, and Biennale Edition follows the published gallery relation. Check repeated selections and ambiguous labels.
- [ ] Group Gallery sections under their parents in CMS order. Show parent and section names, include section Works in parent counts and count each qualifying record once.
- [ ] Check OR within a group, AND across groups, selected values with no matches and per-type facet eligibility. Verify counts before pagination against a fixed bilingual fixture.

## [D39] Verify frontend parity in Next.js

[GitHub #14](https://github.com/waynegraham/strapi-plugin-discovery/issues/14) · Milestone M7 · Depends on D22, D24, D35 (#10), D36 (#11), D37 (#12), D38 (#13)

Extend the existing staging pilot to the published Discovery layout and mixed search results. Keep the original platform route available for rollback.

### Acceptance criteria

- [ ] Render published filter order, visibility, localized labels and controls. Preserve repeated URL parameters, applied chips, Apply filters, reset and browser navigation. Never silently drop a filter.
- [ ] Verify grid and list results, links, thumbnails, language fallback, type counts, totals and paging for all three content types. Compare Works and Stories with the current platform and Essays with reviewed fixture expectations.
- [ ] Exercise `map` and `خريطة` in the Playground and Next.js using synthetic data. Repeat after content withdrawal. Capture English and Arabic screenshots and keyboard and RTL results.
- [ ] Document API examples and check the runtime switch, unsupported requests, outage handling and rollback. Keep unsupported essay searches explicit if the fallback backend cannot serve them. Record bilingual editorial and operator review before rollout.

## [D40] Offer “Did you mean?” spelling suggestions in Arabic and English

[GitHub #7](https://github.com/waynegraham/strapi-plugin-discovery/issues/7) · Related work · D04, D09, D10, D10a, D14, D22

When a visitor searches for `manuscrpit` and gets no results, offer “Did you mean **manuscript**?” if that spelling finds a visible match. Let the visitor decide whether to try it. Support the same workflow in Search playground and the Next.js search interface.

### Acceptance criteria

- [ ] On a zero-result text search, offer a correction only when confidence is high and the proposed query has a verified match under the applied filters. Document the confidence rule. Suppress suggestions for empty searches, identifiers and ambiguous corrections.
- [ ] Keep the submitted query and results intact until the user accepts. On acceptance, preserve language, filters and search mode, start on page one with a fresh search and offer a way back to the original query.
- [ ] Use an opt-in suggestion route scoped to the active release. Draw only from approved, currently published text. Never expose search histories, drafts, restricted fields or withdrawn terms. If verification fails or suggestions time out, keep ordinary search usable.
- [ ] Test English and Arabic typos, mixed scripts, valid transliterations, an exact code and a false positive. Withdraw one locale while its sibling remains published and verify the withdrawn wording disappears.
- [ ] Document the API and examples. Verify the prompt and action by keyboard and screen reader in both languages, including RTL layout, and attach screenshots from synthetic data.

## [D41] Add bilingual autocomplete to the search box

[GitHub #8](https://github.com/waynegraham/strapi-plugin-discovery/issues/8) · Related work · D04, D09, D10, D10a, D14, D22

Help visitors and editors complete a query as they type in Next.js and Search playground. For example, typing `manu` could offer `manuscript`, and typing `مخط` could offer `مخطوطة`. Keep free-text search available at all times.

### Acceptance criteria

- [ ] Return a short, ranked, deduplicated list of completions from approved published titles and vocabulary. Respect language, applicable filters and the active release. Preserve original Arabic spelling and distinguish mixed-script terms.
- [ ] Provide a separate opt-in, rate-limited suggestion route. Document minimum prefix length, response limits and latency target. Debounce input, wait for text composition to finish and ignore stale responses after typing, clearing or changing language.
- [ ] Use an accessible combobox. Arrow keys move through options, Enter accepts the highlighted option or submits the typed query, Escape dismisses the list and Tab moves on. Support pointer and touch selection and announce available options.
- [ ] Selecting a completion starts a fresh search on page one with the current filters and mode. Typing alone leaves the displayed results unchanged. Empty, slow or failed suggestions must never block a normal search.
- [ ] Test Arabic, English, mixed-script and transliterated prefixes, duplicate terms, out-of-order responses and publication withdrawal. Exclude drafts, private fields and other users’ searches. Verify keyboard and RTL behavior, attach bilingual screenshots and document API examples and measured latency.

## [D42] Add numbered pagination and result ranges to search results

[GitHub #9](https://github.com/waynegraham/strapi-plugin-discovery/issues/9) · Related work · D10, D10a, D21, D22, D30 (#5), D39 (#14)

Search playground already offers Previous and Next. Let users jump directly to a page and see which results they are viewing, such as “21–30 of 87”. Check the same behavior in Next.js using the existing paging contract. D30 covers how the form distinguishes pending edits from the applied search.

### Acceptance criteria

- [ ] Keep Previous and Next, add a compact set of numbered page controls and mark the current page. Show the visible result range and total. Handle zero results, a single page, a partial last page and large page counts without invalid links.
- [ ] Use the server’s page size and count scope. Show exact totals for browse and keyword search. For ranked results, label the candidate limit and stop at the last available candidate page. Preserve keyword fallback warnings.
- [ ] Use the applied query, filters, language, mode and snapshot for each page jump. Applying new criteria resets to page one. Verify direct jumps, reverse navigation and browser Back and Forward in Next.js without duplicate or skipped results.
- [ ] When the snapshot expires, a release changes or a record is withdrawn, clear stale results and offer a restart on page one with the same criteria and a fresh snapshot.
- [ ] Provide a labeled navigation region, accessible page names, an announced current page and predictable focus after navigation. Test keyboard use, narrow screens and Arabic RTL order. Attach English and Arabic screenshots and cover both keyword and ranked paging with synthetic data.
