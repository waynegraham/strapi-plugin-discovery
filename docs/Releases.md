# Search releases and draft review

Open **Discovery → Drafts & releases** on a synchronized host or in the [local editor on port 1339](http://127.0.0.1:1339/admin/plugins/discovery?view=releases). A release pairs one immutable settings revision with an index generation. The number starting with `r` changes on every activation and reversal. The same revision ID can become active again under a later release number. Local release history is separate from the platform.

When the **Local search** banner appears, activation and rollback affect only that viewer. Test changes in its Playground and Lab. Only lexical search is available. Local rebuilds use the verified snapshot and advance with **Copy next batch**. Worker Health and public search checks below apply only to synchronized hosts. See [storage and rollback](D01b.md#upgrade-and-rollback).

Open **Help** beside the [page title](images/releases-help-en.png) to choose a list, or beside the [review heading](images/review-help-en.png) to interpret the comparison, rebuild and rollback options. The green badge identifies the active release. Amber marks a draft or rollback under review. Red marks an outdated draft. A selected row stays blue. Press **Enter** or **Space** to open a guide, **Tab** to reach the text and **Escape** to return to the button. Opening help preserves an unsaved reason.

## Hand a draft to a reviewer

1. Save in **Fields & filters**, **Language rules**, **Vocabulary** or **Ranking**. Bookmark the resulting address or use **Copy draft link** to reopen that editor. **Back to active settings** leaves the saved copy intact. Each subsequent save creates a distinct ID.
2. Use **Copy draft ID** for the complete UUID. **Copy review link** points to **Drafts & releases**, which is accessible to staff with view permission even if they cannot open the editor. **Review in Drafts & releases** opens that page directly. Share links through your approved staff channel. Discovery sends no notifications.
3. Only the author with edit permission can submit. Submission freezes the draft for review and leaves public search unchanged. For analysis changes, have an operator build the preview index.
4. Reviewers with view and judge permission can choose **Compare in Lab** on a compatible draft. In Search Lab, choose **Saved draft**, then a submitted or unsubmitted revision by changed settings, date and author, or paste its full UUID. The shorter codes on results identify search profiles. Use the relevant editor to check changes such as facet labels or excerpt length that a ranking comparison does not evaluate.

When you enter a release reason or generation tag, switching drafts or refreshing the queue will ask you to confirm. **Keep editing** or **Escape** preserves your entry. **Discard changes** clears it and continues.

If clipboard access is unavailable, copy the full ID from the notice or copy the address after opening the editor or review page. A link never grants permission. See [D27 / GitHub #2](https://github.com/waynegraham/strapi-plugin-discovery/issues/2).

## Review, activate and reverse

**Submitted** and **Unsubmitted** list drafts based on the current revision and release number. **Earlier releases** lists older snapshots, including drafts that were never activated. Each row identifies the sections changed from its original parent. The comparison table shows the selected snapshot against the active settings today. It matches fields and vocabulary entries by stable key or ID and shows ordering changes separately.

- **View** grants read access and export. **Edit** adds draft import and submission by the author. **Operate** permits staging and checkpointing a rebuild. **Publish** permits activation and reversal. Grant view independently for access to the screen. The server checks the relevant [D03 action](D03.md) on each request.
- **Query-only changes** reuse the active generation. For a required build, an operator chooses an unused tag such as `g23`, selects **Stage rebuild**, then **Copy next batch** until complete. Each step processes up to 50 records. Refresh to see worker progress. Check **Health** for missing embeddings, replay or quarantined work. A completed copy stays staged until publication.
- **Publishers** review the differences and the test evidence for this exact draft. Enter a reason of 1–512 characters and choose **Approve and activate**. This one explicit action records approval through the [D11 activation audit](D11.md#inspect-the-audit-trail) and immediately changes the active search on that host. Keep private information out of reasons. The UI does not enforce independent approval or certify Lab results.
- **Review rollback** compares the active settings to the immediate predecessor. Supply a new reason and choose **Restore previous release**. A different generation must still be retained and fresh. Its normal retention window is 168 hours. Same-generation reversals reuse the active index. The server checks eligibility again at cutover.
- **After a conflict or an uncertain response**, refresh and verify the current release and audit before deciding what to do. Stale drafts remain inspectable. Reapply desired changes to active settings and save a new draft. Never substitute a newer release number on an old draft. Verify public search and Health after any switch.

## Move settings between environments

Choose **Export active settings** on the source host. The JSON contains the validated search configuration without protected vocabulary, deployment profiles, URLs, credentials, author, release metadata or audit history. Keep private information out of labels, terms and other editorial input. Review the file before sharing it.

On the destination, choose the file under **Import settings**, then **Import as draft**. Use a JSON object up to 900,000 bytes. The UI rejects an explicit `vocabulary` field and preserves the destination’s vocabulary. Manage groups and rules independently in [Vocabulary](D14.md). The complete request, including those existing terms, must fit the host’s request limit. The [D11 save contract](D11.md#admin-contract) validates the provider, mapping, schema, field sources, ranking and other settings against the destination. The resulting draft still requires submission, any necessary build and explicit activation. Importing a file never switches a release.

## Admin list contract

The authenticated, view-only `GET /discovery/revisions/list?state=submitted&page=1` endpoint returns at most 12 summaries from the configured stream, newest first. Both parameters are optional. Choose `submitted` (default), `saved` or `history`. Page numbers run from 1 to 99999. Unknown keys and malformed values return 400. A disabled host returns 404. The server uses the existing release and revision tables.

```json
{
  "epoch": 7,
  "reversible": true,
  "items": [
    {
      "id": "f393bc56-0e41-46ac-8606-373f620bf45e",
      "base_epoch": 7,
      "author": "admin:42",
      "created_at": "2026-12-28T12:00:00.000Z",
      "submitted_at": "2026-12-28T12:05:00.000Z",
      "areas": ["snippetLength"]
    }
  ],
  "more": false
}
```

`submitted_at` is null before submission. `reversible` indicates an available predecessor within retention, subject to final freshness checks. Use `GET /discovery/revisions?revision=<uuid>` for the validated snapshot. All mutation contracts remain as documented in [D11](D11.md). No migration, automatic rebuild or configuration change occurs when installing this UI. To withdraw it, restore the previous matching plugin and admin bundle. Preserve revisions, generations and audit rows.

## Verification

Run the disposable integration and editor harnesses after rebuilding the plugin. [Access tests](../tests/access.mjs) exercise independent actions. [Release tests](../tests/releases.mjs) check paging, history across reversals, parent and generation checks, concurrent publication and audit. [Browser tests](../tests/releases-browser.mjs) exercise bookmarks, copy controls, Lab selection, imports, role isolation, staging, activation, reversal and stale links. They write English and Arabic screenshots under `test-results/` using the names `handoff-en.png`, `handoff-ar.png`, `releases-en.png` and `releases-ar.png`.
