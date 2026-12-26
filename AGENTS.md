# Working on Strapi Discovery

Read Technical-Specification.md, Roadmap.md and the relevant D-number in GitHub-Issues.md. When GitHub numbers exist, reference both IDs in the PR. Resolve discrepancies against the approved issue and document deviations.

## Start here

- Review docs/Platform.md before changing the AlMadar integration. Match the host's Node 24 and npm 11.
- Run npm ci, npm run lint, npm run typecheck, npm run build, npm test, npm run test:integration and npm run worker. For UI checks install Chromium with npx playwright install chromium and run npm run test:e2e. Rebuild after editing the plugin. The harness manages disposable Compose services.
- Use isolated databases and index prefixes per test run. Use synthetic or cleared fixtures. Never point tests at a live cluster.
- D01a uses a separate private local library. Keep data/, .local/, snapshots and collection-derived artifacts out of Git and CI. Use only the disposable harness for automated checks.
- D01b restores a private platform archive for offline indexing. Never point the minimal Strapi host at that database. Use npm run platform:check for aggregate verification and npm run platform:start for the separate published catalog viewer. Keep all dumps and connection state private.
- D02 uses npm run test:compat for the standalone publication and transaction matrix. Follow docs/D02.md for the optional packed test against a disposable copy of the platform lockfile and schemas.
- D03 uses npm run test:bundle to build and check credential isolation. Keep the OpenSSL CLI on PATH for npm test. Apply the server policies in docs/D03.md to each new handler and extend tests/access.mjs.

## Implementation rules

- Keep search-core deterministic and independent of Strapi. Put project-specific fields in the adapter. Use typed schemas for network and stored configuration boundaries.
- Scope every index read to the intended release. Never issue wildcard deletes. Make workers idempotent, check versions after inference and preserve removal events during rebuilds.
- Project published allowlisted fields only. Test withdrawal of one locale while its sibling remains public. Check related content, facets and snippets for leakage.
- Enforce permissions on server routes. Keep credentials, raw DSL, vectors and private diagnostics out of public responses. Keep inference inside approved infrastructure.
- Preserve source Arabic. Add Arabic, English, mixed-script and transliteration regression examples for analysis changes. Include one false-positive case. No silent changes to model revision, analyzers or rank weights.
- Update both translation catalogs in the same change. Verify keyboard navigation, RTL order and isolated Latin codes in Arabic.
- Pair mapping, model and database changes with migration, rebuild impact and rollback instructions. Never mutate active configuration in place.

## Evidence for review

Run affected unit tests and a real engine integration test for search changes. For UI changes include English and Arabic screenshots and keyboard results. For ranking changes attach corpus and configuration IDs, per-language metric deltas and at least one rank explanation. For worker changes simulate retries and out-of-order completion.

Report commands actually run, failures and skipped checks with reasons. Update contract examples and issue checklists. Keep publication, deployments and destructive cleanup outside normal code changes unless explicitly authorized.
