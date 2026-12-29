# Install Discovery in a Strapi host

Use the [disposable example](../README.md#run-the-disposable-example) for a first search. This guide targets a **separate, approved test installation** with the AlMadar Work model, Strapi 5.67, Node 24, npm 11, PostgreSQL 17 and private OpenSearch 3.9.0 or 3.10.1. Keep the existing PostgreSQL search available throughout the pilot.

## Check the data model

The plugin projects published `api::work.work` records using [the Work adapter](../packages/plugin/server/src/projection/almadar.ts). Compare your schema to [Platform](Platform.md) and the [projection contract](D04.md). You need Draft & Publish, a stable document ID and the paired title and identifier fields. Test relation visibility, withdrawal of just one language and full withdrawal. A new content type needs its own reviewed projection, visibility checks and result routing before use. The localized fixture in [D06](D06.md) tests synchronization only.

For additional filters, review [the facet source policy](D12.md#source-policy). Add eligible fields to `facetSources` with `requiresApproval: true` and grant the operator [the three admin permissions](D03.md#strapi-admin-permissions) for **Manage approved fields**. Keep existing bindings in the policy when you extend it.

To enable individual Creator or Place of origin boosts, review the [optional ranking sources](D04.md#optional-ranking-sources) before indexing. Set the same `rankingSources` policy on the web host and worker. These fields start off in [Ranking](D15.md#tune-one-field) even when indexed. An existing installation needs a fresh projection to change the policy.

## Install the matching pair

Run `npm ci` and `npm run package:v1` in this repository. Keep the printed directory under `test-results/` together. Check its manifest against a trusted copy as described in [D25](D25.md#install-on-a-clean-approved-test-host). From the Strapi application root, with the verified tarball under `vendor/` and the matching worker copied to `worker/`, run

```sh
npm install --save-exact ./vendor/strapi-plugin-discovery-1.0.0-rc.1.tgz
npm ci --prefix worker --ignore-scripts
```

Review the host lockfile. The plugin resolves its compiled admin and server exports from the package. Keep the worker stopped during setup. The repository's `npm run worker` runs an isolated demonstration.

## Approve the OpenSearch destinations

Set the origins in the host’s **server** environment. Merge the following entry into `config/plugins.js`, using your approved profile IDs, origins and a unique, unused prefix. Remove the second entry if only one destination is available.

```js
module.exports = ({ env }) => ({
  discovery: {
    enabled: true,
    config: {
      connections: [
        { id: 'pilot', endpoint: env('PILOT_SEARCH_ORIGIN') },
        { id: 'preview', endpoint: env('PREVIEW_SEARCH_ORIGIN') },
      ],
      requestTimeoutMs: 2500,
      setupPrefix: 'discovery-pilot',
    },
  },
});
```

- Use 1–12 unique IDs of up to 31 lowercase ASCII letters and digits, starting with a letter. Choose names safe for operators to see. Each origin must be canonical HTTPS with no user information, path, query or fragment. Restrict network egress to those private destinations.
- For `pilot`, inject `DISCOVERY_PROFILE_PILOT_READ_USERNAME`, `DISCOVERY_PROFILE_PILOT_READ_PASSWORD`, `DISCOVERY_PROFILE_PILOT_INDEX_USERNAME`, `DISCOVERY_PROFILE_PILOT_INDEX_PASSWORD` and, if needed, `DISCOVERY_PROFILE_PILOT_CA_PEM` through the server secret store. Repeat with `PREVIEW` for the second profile. Require separate read and indexing users. Never expose these variables to the admin build.
- For an existing single connection, keep [D03](D03.md#deployment-settings) and its original environment names. Use `endpoint` **or** `connections`. The single endpoint appears as `default`. Existing synchronized installations should keep their current prefix, generation and connection mode. Restored installations must use [recovery](D25.md#database-only-restore-into-isolation).
- Confirm [the required grants](Provisioning.md#verify-grants). Build and start the configured Strapi host using its normal scripts, typically `npm run build` and `npm start`. Enable the Arabic admin locale in the host if needed.

## Initialize, then enable synchronization

1. Grant **View Discovery** and **Operate search indexing**. Open **Settings → Discovery → Search setup**. Choose a profile, select **Test connection** and check both accounts and the engine version. Operators can also follow **Search setup** from Discovery. The server keeps URLs and credentials private.
2. Verify ownership of the prefix. Type it exactly and choose **Initialize catalog**. For named profiles, this saves the first choice for that prefix before attempting creation. The [provisioning checks](Provisioning.md) create an empty index and alias once. On a timeout, test again using the same binding. Stop on conflicts.
3. Once the index is ready, **replace** `setupPrefix` with `sync: { prefix: 'discovery-pilot', generation: 'g1' }` on every writer and worker. Keep the same connections and original generation across future releases. Restart Strapi and launch `node worker/index.mts` under supervision from the application root. This enables [publication capture](D06.md), [monitoring tables](Monitoring.md#upgrade-verification-and-rollback) and the [public API](D10.md). Restrict access to the test host until validation is complete.
4. Test the connection again. Use **Scan and repair** in Search setup or Health after the startup scan finishes. Check the worker signal, allow queued work to drain, then repeat the scan. Require zero drift and no failed jobs. Test both languages and compare facets, snippets and document withdrawals with the source.
5. [Review synonym files](VocabularyImport.md) as drafts. Check [authority targets](AuthorityPicker.md) and [proposed settings](Releases.md) separately. Test changes in [Search Lab](D16.md) and use a publisher for activation. The application pilot and fallback use [a separate flag](D22.md).

**Read access** and **Indexing access** show separate test results. A green dot means connected, amber means the account needs configuration and red means unavailable. **Current connection** stays gray until you test that profile. It shows red if either account is unavailable, amber if either still needs configuration and green when both connect. Check the engine version and catalog separately.

[English settings](images/setup-en.png) · [إعداد البحث](images/setup-ar.png)

## Change control and recovery

A named connection binding in the Strapi plugin store records the ID, a fingerprint of its origin and prefix, the approving admin ID and the time. Back up the store with PostgreSQL. Web and worker startup reject missing or changed bindings for synchronized profiles. Rotate credentials in the secret store and restart affected processes. For a different cluster, plan a separately verified migration and backfill. Settings cannot retarget a live release.

Before upgrading, back up the host and Discovery schemas and retain the previous package pair. Follow [D25](D25.md) for recovery, [D08](D08.md) for a retained generation and [Monitoring](Monitoring.md#upgrade-verification-and-rollback) for the additive tables. To abandon an initial setup, keep traffic on PostgreSQL, stop the new worker, restore the previous server configuration and package pair, and retain the new namespace and binding for investigation. Reconcile any capture gap before retrying. No model or analyzer changes are required.
