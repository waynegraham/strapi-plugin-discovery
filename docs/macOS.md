# Develop Strapi Discovery on macOS

Use the disposable example for plugin development. Strapi and the publication worker run on your Mac. Docker Desktop runs PostgreSQL 17 and OpenSearch 3.9.0. You can build, publish and search a Work without a platform checkout, a database dump, an `.env` file or an embedding model.

## Prepare your Mac

Use Terminal with the default zsh shell. If Git or the Apple Command Line Tools are missing, run `xcode-select --install` and finish the installer. Install [Homebrew](https://brew.sh/) if needed and follow its shell setup instructions.

Install Node 24, OpenSSL and [Docker Desktop for Mac](https://docs.docker.com/desktop/setup/install/mac-install/). Skip any tools you already have.

```sh
brew install node@24 openssl@3
brew install --cask docker-desktop
open -a Docker
```

Finish Docker Desktop setup and wait for the engine to start. Under **Settings → Resources**, allow Docker [at least 4 GB of memory for OpenSearch](https://docs.opensearch.org/latest/install-and-configure/install-opensearch/docker/).

In each new terminal, put the versioned Homebrew tools first on `PATH`. Using `brew --prefix` handles both Apple silicon and Intel Macs. If you use a Node version manager, select Node 24 there and replace the first line with `export PATH="$(brew --prefix openssl@3)/bin:$PATH"`.

```sh
export PATH="$(brew --prefix node@24)/bin:$(brew --prefix openssl@3)/bin:$PATH"
node --version
npm --version
openssl version
docker context show
docker info --format '{{.OSType}}'
docker compose version
```

Check for **Node 24.x**, **npm 11.x** and **OpenSSL**. The TLS tests use the `openssl` command.

Use a local Docker context (usually `desktop-linux`) with a running `linux` engine and Compose support for `up --wait`. Keep port **1337** free for Strapi.

## Start the example

For a new checkout, run these commands in the directory where you keep projects. If you already have a checkout, open its root and skip this block.

```sh
git clone https://github.com/waynegraham/strapi-plugin-discovery.git
cd strapi-plugin-discovery
```

Run all npm commands from the repository root.

```sh
npm ci
npm run build
npm start
```

The pinned `@strapi/sdk-plugin@5.4.0` declares support through Node 22, so npm can print an `EBADENGINE` warning for that package. Stay on Node 24 to match the [host](Platform.md).

Leave the terminal running. The first start may take a few minutes to download images. The harness creates a fresh Compose project, generates credentials, assigns loopback ports and starts the worker automatically. Wait for both `Strapi started successfully` and `Discovery publication worker ready`.

## Publish and find a Work

1. Open [Strapi admin](http://127.0.0.1:1337/admin), register a disposable administrator and select **Discovery**. Check that OpenSearch shows **Connected**. An empty catalog is expected.
2. In **Content Manager → Work**, create a synthetic entry with `iabCode` = `TEST-001`, `titleEn` = `Blue book` and `titleAr` = `كتاب أزرق`. Choose **Publish**. Drafts stay out of search.
3. Open [Discovery → Search playground](http://127.0.0.1:1337/admin/plugins/discovery). Give the worker a few seconds, then search separately for `TEST-001`, `Blue book` and `كتاب أزرق`. Each query should return the same Work.
4. Clear `titleAr` and republish. The English title should still match and the Arabic query should return no results. Unpublish the Work and check that the identifier disappears too.

## Try the admin workflows

Open [Search setup](http://127.0.0.1:1337/admin/settings/discovery) and choose **Test connection**. The disposable example has already initialized the catalog. Use **Health** to inspect the worker and **Drafts & releases** to reopen saved drafts. For a practice import, use the synthetic CSV in [Import term groups](VocabularyImport.md#csv). Keep private files out of the disposable host. To configure a separate host, follow [Install Discovery](Setup.md).

## Stop, edit and rerun

Press **Ctrl+C** in the terminal running `npm start` and wait for Compose to remove the disposable project. If services remain, use `docker compose ls` to find the exact `discovery-…` name printed at startup. Stop only that project in Docker Desktop.

Each start creates a new database and index, so register again and recreate your test entries. Use only synthetic data. Local uploads can remain in `.tmp/example-*`.

The host loads compiled plugin files. After editing [admin](../packages/plugin/admin/src) or [server](../packages/plugin/server/src) code, stop the example and run `npm run build && npm start`. Repeat `npm ci` when the lockfile changes.

## Import synonyms on port 1339

If you already have a [private restore](D01b.md), follow the [upgrade notes](D01b.md#upgrade-and-rollback) and run these commands from this checkout. Port 1337 can stay in use by AlMadar.

```sh
npm run build
npm run platform:check
npm run platform:start
```

Open [Vocabulary](http://127.0.0.1:1339/admin/plugins/discovery?view=vocabulary) in the local admin and check for **Local search**. Choose **Manage term groups** to open the collection in Content Manager, or expand **Import term groups** above Rules for a file. In the file picker press **Command+Shift+G** and paste the full path to your private CSV or JSON file. Choose **Preview file** and follow the [local draft and release workflow](D01b.md#try-synonyms-on-port-1339). Use **Command+Shift+R** if a rebuilt admin still shows the old interface. Saved groups and releases survive `npm run platform:stop`.

## Add a filter on port 1339

With the local viewer running, open [Fields & filters](http://127.0.0.1:1339/admin/plugins/discovery?view=fields). As a local administrator, choose **Manage approved fields**, select a published source and choose **Preview values**. Choose **Approve field**, press **Esc**, then choose **Add facet**. Enter both labels, review the preview and choose **Save draft**. See [source permissions and local scope](D12.md#approve-a-field). Approvals and saved drafts survive a restart with the same snapshot.

## Try field boosts on port 1339

Back up the viewer before upgrading. Follow [the viewer upgrade steps](D01b.md#upgrade-and-rollback), then open [Ranking](http://127.0.0.1:1339/admin/plugins/discovery?view=profiles). Under **Individual boosts**, select an eligible field and choose **Add field boost**. Preview an example, then choose **Compare in Lab**. The [Relevance guide](D15.md) explains the controls and how to save a draft.

The expanded snapshot has its own search history when the indexed contents change. To reopen a draft from the previous snapshot, stop the viewer and run `DISCOVERY_VIEWER_LEGACY=1 npm run platform:start`. Content Manager records remain available in both modes.

## Run checks

After building, run the following from the repository root. The integration and worker checks each create and remove their own Docker services. `npm run worker` demonstrates publication and removal, then exits.

```sh
npm run lint
npm run typecheck
npm test
npm run test:integration
npm run worker
```

For the English and Arabic browser checks, install Playwright’s Chromium once and run the suite. Screenshots go to `test-results/`.

```sh
npx playwright install chromium
npm run test:e2e
```

See [all verification commands](Development.md#verify) for compatibility and bundle checks. The [private library on 1338](D01a.md) and [restored catalog on 1339](D01b.md) require separate preparation and keep their data. Use only the disposable example for automated tests.

## Troubleshooting

| Symptom | What to check |
|---|---|
| The wrong Node or OpenSSL runs | Use `type -a node npm openssl` to check shell precedence. Repeat the `export PATH` command above in this terminal. |
| `npm ci` reports an esbuild binary version mismatch | From the root, retry with `npm ci --foreground-scripts` so the install scripts run one at a time. Then run `npm run build`. Keep the checked-in lockfile. |
| Docker cannot connect or Compose reports a missing password | Start Docker Desktop, confirm the local context and run `npm start` from the root. The harness supplies `DISCOVERY_TEST_PASSWORD` for Compose. |
| Port 1337 is busy | Run `lsof -nP -iTCP:1337 -sTCP:LISTEN`. For Docker, check `docker ps --filter publish=1337`. Stop the conflicting development server if you own it, or run the integration checks on automatically assigned ports. |
| OpenSearch fails its health check | Check Docker Desktop’s memory limit and the OpenSearch logs for the project printed at startup. If the logs report a low `vm.max_map_count`, the minimum of 262144 applies to Docker’s Linux VM. |
| Several test suites time out together | Run the suites one at a time. Each starts its own OpenSearch and PostgreSQL services. |
| The example cannot find the admin build or shows old code | Stop it, run `npm run build` from the root and start again. The example copies the built admin into a new temporary directory at launch. |
