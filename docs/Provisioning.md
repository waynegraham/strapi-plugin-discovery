# First-time Discovery setup

Use this procedure once on a clean, approved Strapi host with PostgreSQL and a dedicated OpenSearch namespace. Keep search traffic on the existing backend. Follow the [D25 release gates](D25.md#release-checklist-and-unresolved-risks) before any production rollout. A restored database or a lost index requires [D25 recovery](D25.md#database-only-restore-into-isolation) instead of first-time setup.

## Prepare the host

1. The deployment owner verifies the matching plugin and worker packages, backups, cluster identity, capacity, shard and replica policy, and exclusive ownership of a new prefix. Keep other provisioning tools and writers out of that namespace throughout setup. PostgreSQL and OpenSearch cannot commit changes together.
2. Configure the [D03 private HTTPS connection](D03.md#deployment-settings) and grant both **View Discovery** and **Operate search indexing** to the administrator responsible for setup. The server supplies the destination, credentials and prefix. Never put passwords, certificates or a cluster address in an admin request.
3. Start the host with synchronization disabled. Set `setupPrefix` in the Discovery server configuration. The [D05 prefix rules](D05.md) require `discovery-` followed by lowercase ASCII letters or digits, with single hyphens between segments and 96 characters at most. Keep the worker stopped.

For example, a single deployment connection can start with this plugin configuration.

```js
config: {
  endpoint: env('DISCOVERY_ENDPOINT'),
  setupPrefix: 'discovery-pilot',
}
```

For named connections, replace `endpoint` with the server-approved `connections` list, for example `[{ id: 'pilot', endpoint: env('PILOT_SEARCH_ORIGIN') }]`. The `pilot` identity pairs use `DISCOVERY_PROFILE_PILOT_READ_USERNAME`, `DISCOVERY_PROFILE_PILOT_READ_PASSWORD`, `DISCOVERY_PROFILE_PILOT_INDEX_USERNAME` and `DISCOVERY_PROFILE_PILOT_INDEX_PASSWORD`. Use `DISCOVERY_PROFILE_PILOT_CA_PEM` for a private CA. A confirmed choice binds the prefix to that profile and origin in Strapi's plugin store before index creation. Preserve the binding across restarts, including after an interrupted attempt.

## Verify grants

Both identities need the connection probes. The reader also needs engine version metadata, mapping access and search/count through the release alias. The indexing identity needs full visibility of the prefix, including hidden and closed resources, alias targets and data streams. Setup uses namespace resolution, composable template lookup and simulation, create-only template installation, index creation with an alias, index metadata, shard statistics and count. Confirm that the security policy reports access failures explicitly. Filtered metadata or a proxy that hides permission failures can make a used namespace appear empty.

Limit creation grants to the approved setup window and subsequent authorized rebuilds. Check the [worker's mapping, search, scroll, multi-get, write and delete grants](D07.md#migration-and-rollback) separately. Setup never writes a probe document. A successful setup cannot prove every worker privilege.

## Confirm creation

Open Discovery settings, choose the approved connection and run the connection check. Review the destination and type the exact prefix to confirm provisioning. The authenticated admin calls below illustrate the single-connection case. The check performs no persistent writes.

| Method and path | Body | Purpose |
|---|---|---|
| GET `/discovery/setup` | None | Read server-approved options and setup availability |
| POST `/discovery/setup/check` | `{"id":"default"}` | Check both identities and the pinned engine version, then inspect the bound namespace when eligible |
| POST `/discovery/setup/provision` | `{"id":"default","confirm":"discovery-pilot"}` | Explicitly authorize the initial template, generation and read alias |

For an unbound named profile the check inspects the namespace without selecting it. Confirmation repeats the check before recording the choice. The server rejects an existing index without its original binding. The [provisioning service](../packages/plugin/server/src/provision.ts) returns only a state to the controller. The controller adds connection status and records the operator and result in the server log.

| State | Operator action |
|---|---|
| `unbound` | Check the selected profile carefully. Confirming binds a new prefix to it before creation. |
| `locked` | This is a viewer, a different profile or a host without setup enabled. |
| `synchronized` | Setup is complete. Check worker activity and run a scan from Health. |
| `empty` | Confirm creation if the prefix is unused. An exact D05 template left by an interrupted attempt is also resumable. |
| `ready` | Proceed to the configuration change. The initial index is empty and both identities have verified their respective read paths. Published content still needs a scan. |
| `conflict` | Stop. Check prior synchronization records, other generations, templates, aliases, mapping drift and existing writes. Never clear or repoint an existing namespace to force setup. |
| `unavailable` | Check the database, migration lock, private connectivity, grants and engine health. Recheck the same binding after resolving the failure. Never assume a timed-out request failed before creating a resource. |

The example creates `discovery-pilot-works-v1` with create-only semantics, then creates `discovery-pilot-works-v1-g1` with the unfiltered alias `discovery-pilot-release-g1` in one operation. It uses the existing [D05 mapping](D05.md) and the cluster's shard defaults. A retry checks the full installed template, effective mapping, settings, alias, index identity and primary shard sequence numbers. A missing alias, an extra target or a prior document write blocks adoption. The service never deletes resources, replaces a template, moves an alias, changes a release pointer or starts synchronization.

## Restart and synchronize

1. After `ready`, replace `setupPrefix` with `sync: { prefix: 'discovery-pilot', generation: 'g1' }` on every writer and the matched worker. Keep the original connection configuration and secret bindings. Restart the host to run the [D06 migration](D06.md#configuration-and-migration). Keep the initial generation and prefix fixed across [future cutovers](D08.md).
2. From the configured Strapi application directory start the supervised worker with `node worker/index.mts`. In [Health](D23.md), run **Scan and repair**. The operator endpoint is `POST /discovery/operations/reconcile` with the current epoch, initially `{"epoch":1}`. The equivalent local command is `node worker/index.mts reconcile`. A worker startup scan can already be in progress. Wait for it to finish before requesting another scan.
3. Let the worker drain the queued publications and allow OpenSearch to refresh. Scan again. Require zero drift, pending jobs and quarantines. Verify both language counts, published identifiers, snippets and facets, a draft-only edit, one language withdrawal with the sibling retained, and full withdrawal before staff preview.

For rollback before activation, leave traffic on the previous backend. Stop the worker, disable sync and restore the previous matching host, plugin and worker configuration. Retain the binding, schemas, journals, template and index for investigation. Record the capture gap and reconcile before resuming. First-time setup introduces no new mapping, model or database migration of its own.

## Disposable verification

After rebuilding, run `node --test tests/provision.test.mjs` and `npm run test:integration` with each pinned `DISCOVERY_ENGINE_VERSION` (`3.9.0` and `3.10.1`). The [disposable integration test](../tests/provision.mjs) uses generated prefixes and synthetic Strapi content. It exercises creation, retries, collisions, a previously published bilingual Work, a private draft, queue processing and the final verification scan. It never needs a private catalog or a deployed cluster.
