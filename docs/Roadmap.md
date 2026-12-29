# Strapi Discovery | Development roadmap

Plan for one full-time engineer with an Arabic reviewer, English reviewer and platform operator available at milestone reviews. The 13–18 week estimate covers M1–M6 and assumes access to a staging host and approved sample records. Estimate M7 separately once the editorial decisions below are settled. Hardware procurement, content remediation and external approvals fall outside this estimate.

| Milestone | Effort | Issues | Demonstration and exit decision |
|---|---|---|---|
| M1 Foundation | 2 weeks | D01–04 | Boot clean environment, verify actual host events and dependency matrix, approve projection and permissions. |
| M2 Lexical pilot | 3–4 weeks | D05–10a | Find a bilingual Work in the Search Playground, republish without Arabic and retain English, edit an authority, replay a failed job and rebuild under writes. Freeze BM25 baseline. |
| M3 Editorial control | 3–4 weeks | D11–16 | Curator tunes a draft, sees changed results and grades them. Publisher activates and rolls back. Sign off Arabic RTL experience. |
| M4 Semantic comparison | 2–3 weeks | D17–19 | Compare two models on fixed hardware and held-out judgments. Choose a model or retain lexical only. |
| M5 Hybrid pilot | 1–2 weeks | D20–22 | Demonstrate unique ranked works, truthful counts, stable pages and inference outage behavior in Next.js staging. |
| M6 Release | 2–3 weeks | D23–25 | Restore from backup, test load, complete reviewer sign-off and rehearse both rollback paths. |
| [M7 Frontend parity](#m7-frontend-parity) | To estimate | D35–39 | Search Works, Research Essays and Curated Stories together in English and Arabic. Verify all seven filter groups and rehearse fallback before replacing public search. |

[D02 compatibility evidence](D02.md) records the publication matrix and the transactional outbox decision for D06. [D03](D03.md) establishes five independent admin permissions and separate read and indexing connections. [D04](D04.md) defines the public Work projection and withdrawal tests. Editorial review of the language and relation rules remains open.

M2 starts with the [D05 versioned Work template and analyzer evidence](D05.md). Review normalization collisions with Arabic editors before freezing the lexical baseline. [D06](D06.md) synchronizes publication changes. [D07](D07.md) propagates linked authority edits, reconciles publications against OpenSearch and supports quarantine replay. [D08](D08.md) covers resumable rebuilds, cutover and seven-day rollback. [D09](D09.md) adds bilingual BM25 query planning. [D10](D10.md) adds the public search and browse API, visibility checks, localized results and facets.

[D10a · Basic Search Playground](D10a.md) lets editors test the active search, inspect ranked matches and open Works in Strapi Admin. Use the disposable host for publication tests and a separate compatible index for the [restored catalog](D01b.md). D16 extends the playground with draft comparisons, grading and evaluation. The [local editor on 1339](D01b.md#try-synonyms-on-port-1339) supports that review cycle, including synonym imports and reversible lexical releases. Publication and worker tests remain in the disposable stack.

M3 starts with [D11 drafts and releases](D11.md). Editors can submit immutable lexical snapshots through the admin API. Operators can stage a compatible generation. Publishers can activate or reverse a release with an expected revision and epoch. [D12](D12.md) lets editors configure term and year filters, preview their order on published Works and submit a draft for review. [D13](D13.md) shows actual OpenSearch tokens alongside the original forms. Changes to language analysis require a separate compatible index before preview and release. [D14](D14.md) snapshots published Search Term Groups and supports approval, scoped rules and weighted expansion previews. Vocabulary-only edits reuse the current generation. [D15](D15.md) adds bilingual help, individual field boosts, approved creator and origin sources, explained lexical previews and immutable profile drafts. Fusion weights can be saved for D20. [D16](D16.md) adds draft comparison, per-reviewer grades, versioned development exports and an offline evaluator. The [lexical baseline](lexical-baseline-v1.json) freezes the 14 synthetic D09 judgments. The 240-query editorial study and blind evaluation remain open.

M4 starts with [D17](D17.md), a pinned private E5 endpoint and an opt-in server client. The CPU smoke test uses synthetic text. [D18](D18.md) adds resumable per-language vector writes, digest caching and coverage checks before activation. [D19](D19.md) compares E5 and BGE-M3 on the same local CPU with 48 synthetic queries. The server can retrieve filtered semantic candidates from D18. Keep BM25 public pending the independent editorial evaluation and staging tests.

M5 starts with [D20](D20.md). Search Lab reviewers can compare keyword, hybrid and semantic drafts against the active keyword profile. Hybrid ranking exposes each contribution and reports degraded results separately. [D21](D21.md) adds opt-in candidate counts and stable ranked pages to Discovery and the Playground. [D22](D22.md) adds a runtime-gated Next.js Works pilot with bilingual scope labels and same-image rollback. The disposable integration uses the actual platform schemas. An authorized staging rollout and operator and editorial review remain open.

M6 starts with [D23](D23.md). The bilingual Health screen reports publication drift, index and embedding coverage, queue age, quarantine, rebuild progress and public request metrics. Operators can retry the current failed version, run reconciliation and stage a replacement generation. [D24](D24.md) records a local acceptance run and a hold decision. The local hybrid service fell back under concurrent traffic. Keep BM25 as the Discovery default and PostgreSQL in production. Two independent judgments per held-out pool, manual contrast review, representative staging measurements and sign-off remain open.

[D25](D25.md) packages a local v1 release candidate and rehearses PostgreSQL restore, journal replay, release reversal and the independent frontend fallback. The [release checklist](D25.md#release-checklist-and-unresolved-risks) tracks the outstanding M6 gates. Production OpenSearch and worker operation require a separate approved platform ADR.

## M7 Frontend parity

**Planned.** A visitor can search or browse without choosing a type first, then narrow the same results to specific Work types, **Research Essay**, **Curated Story**, or a combination. These are the only two additional content types in this milestone. The [D22 pilot](D22.md) stays limited to Works while this work is open.

| Backlog item | What to demonstrate |
|---|---|
| [D35 · Mixed results](../GitHub-Issues.md#d35-support-mixed-content-in-discovery) | One ranked list with stable identities, localized links, accurate totals and consistent paging across the three collections. |
| [D36 · Research Essay](../GitHub-Issues.md#d36-include-research-essays-in-discovery) | Find a published essay by its public text, open its research page and verify that withdrawal removes the result and its counts. |
| [D37 · Curated Story](../GitHub-Issues.md#d37-include-curated-stories-in-discovery) | Find a listed story once, follow its story link and verify that hiding it removes it from search even if the page remains accessible by URL. |
| [D38 · Filter parity](../GitHub-Issues.md#d38-match-the-seven-frontend-filter-groups) | Match Type, Year (Gregorian and Hijri), Place, Material, Institution, Biennale Edition and Gallery. Keep Theme optional. |
| [D39 · Next.js acceptance](../GitHub-Issues.md#d39-verify-frontend-parity-in-nextjs) | Use the published layout in the sidebar, compare both languages against the platform and demonstrate a safe return to the existing backend. |

**Decision for editorial review.** Research Essays have a publication date and no direct Work relation. Decide whether Year should ever use an essay’s publication date and which Work filters should include essays. Until then, test essays in unfiltered and type-only searches and keep them out of Work-specific filters. A Story qualifies under Work filters only when the same eligible linked Work satisfies all of them.

**Exit check.** Run a bilingual search for `map` and `خريطة` against a fixed synthetic catalog with all three types. Check the expected result identities, per-type counts, links and pagination before and after applying filters. Repeat after hiding a Story, withdrawing an Essay and removing one language from a Work. Require English and Arabic review before routing mixed searches through Discovery. The [release gates](D25.md#release-checklist-and-unresolved-risks) and production approval still apply.

## First five working days

Use the [platform baseline](Platform.md) and keep the public Next.js search and existing index unchanged during plugin development.

1. Reproduce the verified npm versions and paired-language Work schema in the disposable host. Use [D01a](D01a.md) for private local development with a frozen Search Lab snapshot. Keep CI synthetic. Identify the editor responsible for Arabic review.
2. Compare published relation coverage using the isolated [D01b database restore and Content Manager viewer](D01b.md). Capture publish, paired-field removal, unpublish and relation events in the disposable stack.
3. Validate private field exclusions and create rights-cleared bilingual fixtures.
4. Exercise alias activation and filtered vector queries on local and staging-compatible OpenSearch versions in isolation.
5. Record compatibility decisions, resource needs and remaining risks. Start gathering judged queries now.

## Evaluation plan

Use 240 queries, 40 each for identifiers and names, Arabic morphology, English spelling and transliteration, mixed script, cross-language and thematic discovery. Balance query direction in cross-language cases. Reserve 10 per group for a blind final comparison. Pool and randomize candidates from each system. Two reviewers grade 0 irrelevant, 1 marginal, 2 relevant, 3 highly relevant. Resolve disagreements of two or more points and document incomplete judgments. Keep translations of the same query in the same split.

Proposed pilot gates, subject to agreement before tuning:

- All unique known codes rank first. Zero draft, withdrawn or restricted records in visibility tests.
- Report nDCG@10, MRR, judged Recall@20 and zero-result rate by script, direction and task. Evaluate fallback separately. Use exhaustive relevance sets for known items and label pooled recall estimates.
- Promote hybrid as default only with at least 5% relative nDCG@10 improvement on thematic and cross-language queries combined and no more than 0.02 absolute nDCG@10 loss in either language overall. Inspect individual regressions and report uncertainty. If inconclusive, keep BM25 default.
- Initial budgets on representative staging hardware with 1,000 works, 10 concurrent clients and 15 minutes of warm traffic are p95 ≤300 ms lexical and ≤900 ms hybrid. Measure cold starts separately. Target 95% of lexical updates within 60 seconds. Require complete reconciliation before rollout.

## Pilot preparation

[Host installation](Setup.md) and [first-time provisioning](Provisioning.md) support operator selection of server-approved destinations. Editors can [propose equivalent groups from files](VocabularyImport.md) and [verify authority records](AuthorityPicker.md). [Releases](Releases.md) includes draft links, settings transfer, staging, approval and reversal. [Monitoring](Monitoring.md) adds worker heartbeats and shared search trends. Verify grants, namespace ownership, worker capacity, retention and representative catalog lookup latency on the approved test host before opening a pilot. The [local issue checklist](../GitHub-Issues.md) tracks evidence and remaining approvals.

## Rollout and ownership

Keep production on PostgreSQL pending a separate platform ADR for OpenSearch and worker operations. Gate the staging pilot to Works-only searches. Platform operator verifies backups, private connectivity, capacity and alerts. Engineering backfills, compares source hashes and enables staff preview. Editorial leads sign off on language results. Release manager enables a limited pilot, then reviews errors, stale results, fallback and latency after 24 hours before broadening access. Immediately disable affected search on a visibility breach. Revert a ranking regression to a verified previous release. Route back to PostgreSQL on engine failure. Keep ingestion running during fallback and reconcile before reactivation.

After M7, prioritize further content types, entity browse, autocomplete and related works using observed demand. Passage search requires a separate rights and parent-document aggregation design.
