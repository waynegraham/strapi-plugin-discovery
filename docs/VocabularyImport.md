# Import Search Term Group drafts

This extends [D14](D14.md) with a separate way to propose new groups in the host’s existing Search Term Group collection. It also protects D14’s published snapshot on hosts that classify terms. Importing creates drafts only. Existing records, manual rules, published groups, the active search release and the index stay unchanged.

## Manage existing groups

Use **Manage term groups** at the top of **Discovery → Vocabulary** to open **Content Manager → Search Term Group** in a new tab. This link requires read access to the collection. Strapi checks editing and publication permissions separately. After publishing approved groups, review [Pending changes](D14.md#manage-term-groups) in Vocabulary. A file is only needed for bulk creation.

## Review a file

1. On the [local editor on 1339](D01b.md#try-synonyms-on-port-1339) or a synchronized host, open **Discovery → Vocabulary → Import term groups**. In Arabic, choose **المفردات ← استيراد مجموعات المصطلحات**. Look above **Rules**. The separate library on 1338 has no importer.
2. Choose a UTF-8 CSV or JSON file, up to 512 KiB and 1,000 groups. **Preview file** sends the contents to the authenticated admin endpoint. Nothing is written. Use **Ready** or **Skipped** to filter the report. Each term keeps its original spelling and Arabic marks.
3. Review every ready group. **Create drafts** applies to **all** ready groups, including those on other pages or hidden by a filter. Changing files clears the preview. If another editor changed the source, preview the file again.
4. Follow **Review in Content Manager** to inspect and, with separate permission, publish selected drafts. Publication may trigger the host’s own synonym hooks. For Discovery, use **Load published groups** in Vocabulary, then preview, save, submit and release through the [normal review process](D14.md#import-and-release-behavior).

Keep private files and any screenshots of real terms out of Git, CI and shared logs. Use only approved hosts. The importer does not follow paths or fetch URLs in a file. It stores no upload, filename or provenance metadata. Keep any source audit record in a separate approved location.

## Local editor on port 1339

Open [Vocabulary](http://127.0.0.1:1339/admin/plugins/discovery?view=vocabulary) after starting the [restored viewer](D01b.md#try-synonyms-on-port-1339). The generated Search Term Group collection belongs to the private viewer. It accepts equivalent groups, with text stored for each term. No group is read automatically from the restore or a sibling checkout. To review the complete orthography export, select its classified JSON file. On macOS press **Command+Shift+G** in the file chooser and paste its path. Local releases change Playground and Lab results only.

[English example](images/viewer-import-en.png) · [Arabic example](images/viewer-import-ar.png)

## File formats

### CSV

Use the exact header below with one term per physical line. Repeat the same group label for every term, including non-adjacent rows. Labels identify groups within a CSV file. Use commas, with standard double quotes around cells containing commas or quotes. Escape a double quote by doubling it. LF and CRLF line endings and an optional UTF-8 byte order mark are supported. Keep each cell on one line.

```csv
label,text,behavior
"Pages, example",Page,equivalent
"Pages, example",صفحة,equivalent
Illustration,Drawing,equivalent
Illustration,Sketch,related
```

Every row needs a lowercase `behavior` of `equivalent`, `related` or `ambiguous`. The first group above is eligible when clear of conflicts. The second is skipped in full. A missing or unknown classification, a malformed row or an extra column invalidates the file. Download a small example from **File formats and sample**.

### JSON draft pack

The unclassified format is limited to explicit draft proposals for this exact content type. Each term contains only `text`. Use this format only for groups already proposed as equivalents. Do not remove classifications from a mixed group to import it.

```json
{
  "source": {
    "branch": "example",
    "commit": "1111111111111111111111111111111111111111",
    "seedPath": "examples/groups.json",
    "derivedFrom": "synthetic",
    "sourceSha256AsRecorded": "2222222222222222222222222222222222222222222222222222222222222222"
  },
  "platformCommit": "3333333333333333333333333333333333333333",
  "contentType": "api::search-term-group.search-term-group",
  "proposals": [
    {
      "status": "draft",
      "data": { "label": "Pages", "terms": [{ "text": "Page" }, { "text": "صفحة" }] }
    }
  ]
}
```

The pack also accepts a short source string. Provenance fields describe the input. The importer checks their shape without authenticating the source.

### Classified JSON

Every term needs its own classification. The same three values and group rules apply as for CSV. This example includes an ambiguous term, which excludes its entire group.

```json
{
  "source": "synthetic",
  "sha256": "4444444444444444444444444444444444444444444444444444444444444444",
  "groups": [
    {
      "label": "Leaves",
      "terms": [
        { "text": "Leaf", "behavior": "ambiguous" },
        { "text": "ورقة", "behavior": "equivalent" }
      ]
    }
  ]
}
```

Unexpected keys, a wrong content type, a non-draft status or invalid envelope reject the file. A valid file can contain groups that need editorial attention. Decisions are per group.

| Report code | Meaning |
|---|---|
| `ready` | Complete equivalents with no overlap. Only these groups can be created. |
| `mixed` | At least one related or ambiguous term. Keep the group for separate review. |
| `invalid` | Missing or invalid label, or terms outside D14’s constraints. Use a plain label and 2–30 plain terms, each up to 160 characters. Every term needs a letter or number. |
| `duplicate` | The file repeats a term within or across groups, or repeats a group label. All competing groups are skipped. |
| `existing` | A draft or published group already has the same label and equivalent term set. |
| `conflict` | An existing draft or published group already uses the label or a term. This includes partially completed drafts and non-equivalent terms. |
| `capacity` | The ready batch would exceed 10,000 groups. Reduce the batch or review the collection. |

Comparison follows D14’s NFC normalization, lowercase and collapsed whitespace. Order does not affect term-set comparison. Spelling and diacritics remain distinct. The importer trims surrounding whitespace before storage. It never merges, overwrites, deletes or publishes records. The report uses only the submitted labels and terms. It omits the matching host records.

## Access and server contract

[Discovery view and edit](D03.md) and Content Manager read and create on `api::search-term-group.search-term-group` are required for **both** requests. Grant those actions for `label`, `terms.text` and, when present, `terms.behavior`. Conditional grants cannot authorize a complete inventory check. The server enforces the permissions independently on every request. The `canCreateGroups` flag on `GET /discovery/vocabulary` controls the interface only.

Both endpoints accept strict JSON on the admin API with no query parameters. Use the same file content on both requests. The admin rate limit applies. There is no Content API import endpoint.

```json
{
  "format": "csv",
  "content": "label,text,behavior\nPages,Page,equivalent\nPages,صفحة,equivalent"
}
```

- `POST /discovery/vocabulary/import/preview` accepts the example above or `"format": "json"` with the JSON file as a string. It returns `{ "digest": "<64 hex characters>", "ready": 1, "groups": [...] }`. Each entry includes the file’s label, its terms with their behaviors and a report code as `reason`.
- `POST /discovery/vocabulary/import/drafts` requires the same two fields plus the preview’s `digest` and `"confirm": true`. The server re-parses the file and recomputes every decision. It accepts no client-supplied list of decisions. A successful response returns the created count, e.g. `{ "created": 1 }`.

The digest binds the editor, format, contents, classification mode, inventory and decisions. The preview uses a repeatable-read snapshot. Creation locks the group and term tables against concurrent writes with a five-second lock wait, rechecks both publication states and uses one PostgreSQL transaction for the batch. A failed create rolls back the whole batch. An overlapping import gets a stale preview after the first one commits. A retry after a lost response should begin with a new preview.

Invalid input returns 400, unauthenticated or unauthorized requests 401 or 403, unavailable sources 404, stale or empty batches 409 and rate limiting 429. A failed read, lock or write returns a sanitized 503. Keep request bodies out of infrastructure logs.

## Host compatibility and rollback

Use the existing non-localized Draft & Publish collection with a public string label and repeatable `search.term` component. Legacy hosts store only the term text. On a host with a visible behavior string or enumeration supporting `equivalent`, each new term receives that explicit value. Published group refresh skips **whole** groups with any missing or non-equivalent classification. Unsupported or private behavior fields disable the source. Existing frozen revisions retain their previous contents until an editor reviews and releases a replacement.

No schema migration or index rebuild is needed for draft creation. To undo an import, review the new unpublished drafts in Content Manager and discard only unwanted records through normal editorial controls. Removing this plugin version leaves the host’s records intact. Before downgrading on a classified host, pause published-group refresh so older readers cannot flatten classifications. For an already activated search revision, follow [D11 rollback](D11.md#admin-contract).

## Verification

Use the disposable harness with synthetic fixtures. Rebuild the plugin before running `node --test tests/vocabulary-import.test.mjs tests/vocabulary.test.mjs`. The integration suite exercises [permissions, simultaneous requests and rollback](../tests/vocabulary-import.mjs) alongside the [route matrix](../tests/access.mjs). The [browser check](../tests/vocabulary-import-browser.mjs) exercises keyboard selection, bilingual review, direction, file errors and draft isolation. Its screenshots are written to `test-results/vocabulary-import-en.png` and `test-results/vocabulary-import-ar.png`.
