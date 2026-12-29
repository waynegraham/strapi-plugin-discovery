# Strapi Discovery

Search published Strapi 5 Works by identifier, Arabic or English text, and filters. OpenSearch serves keyword results by default. A separate worker keeps the index in sync with publication changes.

[macOS setup](docs/macOS.md) · [Install in a Strapi host](docs/Setup.md) · [Staff guide](docs/Staff-guide.md) · [دليل الاستخدام](docs/Staff-guide.ar.md)

## Run the disposable example

Use Node 24, npm 11, OpenSSL and a local Docker engine with Linux containers and Compose support for `up --wait`. Keep port 1337 free. From the repository root run

```sh
npm ci
npm run build
npm start
```

1. Open [Strapi admin](http://127.0.0.1:1337/admin) and register a disposable administrator. The example starts empty with PostgreSQL, OpenSearch and the worker already configured.
2. In **Content Manager → Work**, publish a synthetic Work with `iabCode` of `TEST-001`, `titleEn` of `Blue book` and `titleAr` of `كتاب أزرق`.
3. Wait a few seconds. Search for the code or either title in [Discovery](http://127.0.0.1:1337/admin/plugins/discovery). Try the same search from another terminal.

```sh
curl -fsS http://127.0.0.1:1337/api/discovery/search \
  -H 'Content-Type: application/json' \
  -d '{"query":"كتاب أزرق","locale":"ar"}'
```

Expect one result with identifier `TEST-001`. Press **Ctrl+C** to stop the stack. Each start creates fresh data. Rebuild after editing the plugin.

## Use the restored catalog on port 1339

With a [private restore](docs/D01b.md) already prepared, run `npm run build` and `npm run platform:start`. Open [Vocabulary on 1339](http://127.0.0.1:1339/admin/plugins/discovery?view=vocabulary) and choose **Manage term groups** to edit synonyms in Content Manager. For CSV or JSON files, use **Import term groups**. [Review synonym drafts and compare a local release](docs/D01b.md#try-synonyms-on-port-1339) against the frozen Works. Saved changes persist in the viewer. The source database and public site stay unchanged.

For custom search filters, open [Fields & filters on 1339](http://127.0.0.1:1339/admin/plugins/discovery?view=fields). [Approve a source](docs/D12.md#approve-a-field) in **Manage approved fields**, then choose **Add facet**.

## Integrate with your application

Run `npm run package:v1` to build a local plugin archive and matching worker. Follow the [host installation guide](docs/Setup.md) to check the Work schema, configure a private connection and initialize a new catalog in **Settings → Discovery → Search setup**.

- [Search API](docs/D10.md) · [OpenAPI](docs/discovery.openapi.yaml) · [Next.js example](examples/next/discovery.ts)
- [Import synonym drafts](docs/VocabularyImport.md) · [Review and roll back releases](docs/Releases.md) · [Monitor indexing](docs/Monitoring.md)
- [All feature guides, private viewers and optional models](docs/Development.md) · [Roadmap](docs/Roadmap.md) · [Issue checklist](GitHub-Issues.md)

This is a release candidate. Keep production search on PostgreSQL pending [acceptance](docs/D24.md) and [platform approval](docs/D25.md).

## Verify

After the build, run `npm run lint`, `npm run typecheck`, `npm test`, `npm run test:integration` and `npm run worker`. For keyboard and bilingual UI checks run `npx playwright install chromium` and `npm run test:e2e`. See [all verification commands](docs/Development.md#verify) for compatibility, bundle and recovery checks.
