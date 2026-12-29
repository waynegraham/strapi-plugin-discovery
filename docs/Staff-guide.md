# Using Discovery in Strapi

[العربية](Staff-guide.ar.md)

Open **Discovery** in the Strapi sidebar. A **Work** is one catalog record. Discovery helps you find published Works and test how people find them. To correct a title or date, use **Content Manager**. To change how a search treats that title or date, use Discovery.

**First visit?** Leave the box empty and select **Search**. Pick a Work, copy its code and search for that code. Switch between **English** and **العربية**. You can do all of this without changing a record or a setting.

| I want to… | Open |
| --- | --- |
| Find a Work or explain a result | [Search playground](#search-playground) |
| Change a filter, label or year limit | [Fields & filters](#fields-and-filters) |
| Understand why two spellings match | [Language rules](#language-rules) |
| Add a synonym or an alternative name | [Vocabulary](#vocabulary) |
| Change which results come first | [Ranking](#ranking) |
| Compare two searches and grade results | [Search Lab](#search-lab) |
| Find a saved draft or review changes | [Drafts & releases](#save-and-submit-a-draft) |
| Check for delays or failed updates | [Health](#health) |
| Recover from an error or report a problem | [Getting help](#getting-help) |

## Before you start

- **Published Works** means you are searching the published catalog connected to this installation. The public website may use a different search. **Restored snapshot** means a copy taken at an earlier time. Editing a Work in this copy leaves search results unchanged.
- **Local search** on [port 1339](D01b.md#try-synonyms-on-port-1339) lets you save drafts, import term groups and compare a release against the restored Works. Activation and rollback change only this viewer.
- **Preview only** means you can inspect or try the available controls. Unsaved settings reset when you leave. Lab grades can still be saved separately. An already saved language draft also shows read-only settings.
- **Missing a screen?** Everyone needs **View Discovery** for the playground, language inspection and Health. Ask your Strapi administrator about adding **Edit search drafts** for settings or **Judge search results** for the Lab. Administrators can check these under **Settings → Administration Panel → Roles**. Publishing and operating search each require separate permission.
- Change the **interface language** in your Strapi profile. The layout reads right to left in Arabic. Copy Latin codes as shown. Use Tab and Shift+Tab to move, Space to tick a box, arrow keys to change a selection and Enter to activate a button.

The top row follows the search workflow from testing a query to configuring search, comparing results and reviewing drafts. The dark blue link marks the current screen. Find **Health** beside the connection status. Operators also see **Search setup** there.

**Leaving with unsaved changes?** In the [warning](images/unsaved-en.png), choose **Keep editing** or press **Escape** to stay and keep your work. Choose **Discard changes** to continue and lose the unsaved edits. Saved drafts stay intact. The warning also covers unsaved Lab grades and release reasons. Your browser may show its own warning when you reload or close the tab.

Screenshots use sample Works. Your records, available buttons and filters may differ.

## Search playground

[See the search screen](images/playground-en.png)

1. Enter a full code with its separators, a title or words such as **gold**, **ذهب** or **gold حبر**. Choose **Search**. A matching full code takes priority. Filters still apply.
2. Tick a filter and choose **Apply filters**. If [two choices share a name](images/playground-edits-en.png), use the ID beneath each name to tell them apart. The number at the end of each row counts matching Works for that ID. Tick both institutions before applying to include either one. Add a theme and the Work must also match that theme. A selected option missing from the latest results shows only its ID. Untick it to remove it.
3. For dates, enter **both** Gregorian years, earlier first. A Work dated 1490–1510 qualifies for 1500–1600 because the dates overlap. The endpoints count. Undated Works drop out.
4. After you edit the words, mode, filters or years, the results, highlights and counts still belong to your previous search. Choose **Search** or **Apply filters** to run all changes from page one. **Discard changes** restores the previous settings and keeps your place. **Next**, **Previous** and the result language buttons wait for this choice.
5. Choose **English** or **العربية** to restart on page one in that language. The interface stays the same. A Work can appear in its other published language, shown beside the code. If the results expire, choose **Try again** for a fresh first page.
6. **Clear filters** removes the selections and years and runs the words and mode now in the form. **Clear search**, when offered, also clears the words and returns to Keyword. Both keep the result language.
7. Choose a linked title to open it in Content Manager. A plain title can mean you lack permission to open that record.

**Rank** is the position in the list. **Score** helps order this particular search. It is neither a percentage nor a staff grade. Compare positions across searches. Browsing has no score. **ms** measures search time in milliseconds. Highlights mark visible matching words. A match in a related name or another language may have no highlight.

| Mode | What the results and counts mean |
| --- | --- |
| Keyword | Matches words and codes. Counts cover all eligible matches, as they do when browsing. |
| Semantic | Looks for similar meaning. Counts cover a limited shortlist of Works called **candidates**. |
| Hybrid | Combines keyword and meaning rankings. Each method has its own limit. A Work found by both counts once. |

Only available modes appear. **End of ranked results** means the shortlist is exhausted. If Hybrid warns that it switched to Keyword, the same filters apply to all keyword matches. Record this as a keyword test. If Semantic cannot run, choose Keyword to continue.

## Fields and filters

[See Fields & filters](images/fields-en.png)

A **field** holds information such as a theme. A **facet** lets someone filter results by that information. Try moving Theme above Institution.

Choose **Help** beside [Approved fields](images/fields-help-en.png), [Facet settings](images/term-help-en.png) or [Draft preview](images/facet-preview-help-en.png). Settings help follows the selected field, including [year ranges](images/year-help-en.png) and [custom facets](images/builder-help-en.png). Press **Esc** to return to the same button with your edits intact.

1. Select Theme in **Approved fields**. **Source path** tells you where the data comes from. **Filter key** is its permanent name. Enter both labels, up to 80 characters each. For example, use **Theme** and **الموضوع**.
2. Use the eye beside Theme to show or hide it. The same choice appears as **Show in search** in its settings. The counter shows visible filters out of all approved fields. Drag the field to its new position or use **Move up** or **Move down**. With focus on the field name, press **Alt + ↑** or **Alt + ↓** (Option on macOS). Hidden filters keep their settings and position.
3. For **Terms**, choose checkboxes for a short list or a searchable list for many names. Sort by count or label, then set **Maximum values** (1–100). **Find a value** searches only those choices. For missing translations, display the other language or the stable ID (the record’s code).
4. For **Numeric range**, set the earliest and latest Gregorian years visitors may enter. Leave either end blank for no limit. A Work dated 1490–1510 matches a search from 1500 to 1600 because the dates overlap.
5. In **Draft preview**, check the order, labels and counts in **EN** and **العربية**. A Work can count under more than one theme. Changing the order or list limit leaves the total number of Works unchanged. Choose **Reset** to discard edits or [save the draft](#save-and-submit-a-draft) where available.

### Add an approved field

1. In [Fields & filters on 1339](http://127.0.0.1:1339/admin/plugins/discovery?view=fields) or your synchronized catalog, open [**Manage approved fields**](images/viewer-sources-en.png) above **Add facet**. Only operators with view and edit access see this button. If the source is already approved, skip to step 3.
2. Select an available field such as Place of origin (`originEn`). Check the English and Arabic fields. Choose **Preview values** to see how many Works have a value and compare the most common labels. Select **Approve field**, then press **Esc**.
3. Choose [**Add facet**](images/builder-en.png). The new filter starts with the source you just approved. Set both labels and the display options, check the preview and choose **Save draft**. The filter appears in search after a publisher activates the revision.

For a Creator filter, choose `agentCredits.agent`, select `agent_role.labelEn` as the condition and enter the exact published role, for example `Creator`, in **Equals**. **All values** includes every eligible role. An operator can [require specific settings](images/field-sources-en.png). Locked fields and conditions can only be changed in **Manage approved fields**.

The local viewer offers only fields from its published snapshot. If a field is missing, ask your developer to check [eligible sources](D12.md#source-policy). Before removing approval, review the affected filters and draft count. Active results stay unchanged. Hide, remove or update affected filters before saving or publishing a new layout.

If a field is missing, private or incompatible, ask the administrator to check the named source. Hide that filter only if the published layout should omit it.

## Language rules

[See the analyzer inspector](images/languages-en.png)

Choose **Arabic** or **English**, enter sample text and select **Analyze**. This tests how search reads text. The chosen language is independent of the menus. A **token** is a piece of text used for matching. Position **#0** is the first one.

Choose [**Help** beside **OpenSearch tokens**](images/token-help-en.png) for examples of each row and an explanation of the numbers below the tokens. You can open Help before running a sample or while editing a draft. Press **Esc** to return to the inspector.

| Row | What to look for with the usual settings |
| --- | --- |
| Original | The text as entered. The catalog spelling stays intact. |
| Normalized | Some variations are treated alike. Try **على علي ١٢٣**. Both words can become **علي**, and the digits become 123. Check whether the results confuse a preposition with a name. |
| Transliteration | In English, accent and spelling variations can match. Try **Musée Qurʾān** and look for **musee quran**. This does not translate a phrase. |
| Stemmed | Search shortens words to match related forms. For example, **الكتب** can become **كتب**. |

**Arabic** and **English** also select the filters you can edit. The panels keep your changes as you switch. **Save draft** and **Reset** apply to both languages. Select an underlined code to open the OpenSearch documentation in a new tab.

- Choose digit conversion and Arabic normalization separately in each language. The English panel includes Arabic normalization for mixed text.
- **Normalize English** switches lowercasing and accent folding together. In the transliteration row, **Musée** becomes **musee** when both are on. Turn off only **Fold Latin accents** to get **musée**. Turn off **Normalize English** to keep **Musée**.
- Stop words such as **في** and **the** can be removed from the **Stemmed** row. The other rows keep them.
- **Protected terms** prevents shortening when the keyword filter and stemmer are both on. Enter one word per line, up to 100 different words per language, each up to 64 characters. Turning either switch off keeps the list. Protection still allows normalization and stop word removal.

**Analyze disabled after an edit?** Reset to inspect the active settings, or select **Save draft** below the filters. If a rebuild is required, submit the change and give the draft link to the search operator for **Build preview index**. This prepares a separate searchable copy. Reopen the link when ready and repeat the same test. If you protected **الكتب**, check that the stemmed row now keeps **الكتب**.

## Vocabulary

**Manage term groups** opens **Content Manager → Search Term Group** in a new tab. Create, edit and publish synonyms there. If you cannot open the collection, ask your administrator for access.

Return to Vocabulary. **Published** shows eligible groups from Content Manager. **Active in search** shows what search uses today. Choose **Pending changes** to review additions, edits and removals. **Refresh** updates the comparison and keeps your draft intact. **Load published groups** puts the published set into your proposal. Review **In this draft** before saving.

Choose [**Help** beside **Search Term Groups**](images/group-help-en.png) for an explanation of each tab. The **Pending changes** count includes each changed group once, even if several terms changed. Loading or saving a draft leaves the count unchanged. A publisher must activate the release for search to use the changes.

[Compare term groups](images/term-groups-en.png) · [See a vocabulary rule](images/vocabulary-en.png)

Choose [**Help** beside **Rules**](images/rule-help-en.png) to see examples. Use a term group for interchangeable spellings such as Mecca, Makkah and مكة. Use a rule to limit where a match applies, make it one-way or link a name to a specific record. An **expansion** adds a way to match while keeping the original words.

1. Choose **Add rule**. For a practice example choose **Equivalent**, source language **English**, search term **Folio** and expansion **ورقة**. For your own rule, match **Source language** to the letters in the search term. Choose **Mixed** if it contains both Arabic and Latin letters.
2. Choose **Title** as the scope (where to look). Choose **Both directions** if each expression should also find the other. **Weight** runs from 0.01 to 1. A smaller value gives the added match less influence.
3. After reviewing the rule, switch on **Approve this rule**. Enter **Persian Folio** under **Test query** and select **Preview expansions**. Look for **ورقة** under **Added terms**. Test **ورقة** alone and look for **Folio**. Try an unrelated term too.
4. Editing the rule clears approval. Review it again. **Remove** drops the selected rule from the proposal. Remove the practice rule before saving any real changes. Approval enables a rule in the preview. A separate release changes active search.
5. Choose [**Save draft** below **Approve this rule**](images/rule-save-en.png). This saves all rules and term groups in the draft. When ready, choose **Submit for review** at the top of Vocabulary.

Use **Related** for a one-way association in titles or descriptions, with a review note. For **Authority alias** or **Historical name**, choose the kind of linked record, such as Institution. [Search by name or full authority ID](AuthorityPicker.md), compare IDs when labels match and press Enter on the right record. A Work code identifies the Work itself. Changing scope clears the target. **Linked to an eligible Work** confirms the record can match. **Added terms** shows the expansion. Retest in the Lab and add a note for historical names.

[Choose an authority](images/authority-en.png) · [Check a selected record](images/authority-selected-en.png)

To propose new groups, select **Import term groups** and preview a [CSV or JSON file](VocabularyImport.md). Review **Ready** and **Skipped**. A related or ambiguous term holds back the whole group. **Create drafts** creates every ready group, including those hidden by filters. Review them in Content Manager. You need separate permission to publish the groups.

[See the file review](images/vocabulary-import-en.png)

Manual rules stay separate. To include later edits, load the published groups again and save a new draft. Rules add at most eight alternatives. Added words cannot trigger another rule. For duplicate or cycle warnings, check for overlapping groups and rules that lead back to the starting word.

## Ranking

[See the ranking controls](images/profiles-en.png)

1. Enter a word such as **gold** that occurs in several titles and descriptions. Choose **Preview** and note the first few codes.
2. Change one **field boost** and preview again. A higher number (0.1–20) gives a match more influence. **Exact title** rewards the complete title. **Title** and **Description** reward words in each field. **Subject group** covers Theme, Medium and Work type. **Institution group** covers Institution, Gallery and Biennale edition.
3. To favor gallery names alone, choose **Gallery** under **Individual boosts**, then **Add field boost**. Try 6 and search for a gallery name. Look for **Gallery ×6** under matching Works. Compare their positions by code. The score also depends on term frequency and field length. A full Work code takes priority.
4. **Remove** makes Gallery follow the current group weight again. **Creator** and **Place of origin** start off. Adding them suggests 7 and 4 respectively. Removing either turns it off. The picker shows only eligible fields without an individual boost. A field in Content Manager may be absent from the search snapshot.
5. Check Arabic, English and a known code. **Compare in Lab** carries the query and settings into a side-by-side preview. Unsaved settings disappear from the editor when you leave. **Save draft** keeps a copy where saving is enabled. **Reset** reloads active settings. **Use defaults** clears individual boosts and restores the visible settings to their starting values. Neither action changes active search.

Open **Help** beside [Field boosts](images/boost-help-en.png), [Ranking settings](images/ranking-help-en.png) or [Ranking preview](images/results-help-en.png). Press Escape to return to the control. [See a Gallery override and its matching results](images/profile-overrides-en.png).

**Language preference** favors a language without excluding the other. **Follow query script** favors the script typed and gives mixed text equal weight. **Candidate limit** (1–500) controls how many Works search considers for ranking. The preview shows up to ten.

This preview uses **Keyword**. **Fusion preset** and its two weights appear only when **Hybrid** is available in Search Lab. They stay hidden on port 1339. To test a preset, choose **Compare in Lab** and switch the draft to **Hybrid**. **Precise** favors keywords (85%), **Balanced** gives keywords 60% and meaning 40%, and **Discovery** favors meaning (65%). **Custom** takes two numbers from 0 to 1 totaling 1. Save first if you want to keep this draft.

## Save and submit a draft

1. **Save draft** creates a fixed copy and updates the browser address. Bookmark it or choose **Copy draft link**. **Copy draft ID** gives you the full identifier. Edits in different screens do not automatically combine.
2. The author chooses **Submit for review**. Use **Copy review link** to share the change with a reviewer or publisher through your team’s usual channel. Include an example in each language and what should stay the same. Discovery sends no notification. An operator must build a preview for changes to language analysis.
3. Open [Drafts & releases](Releases.md) to find submitted and unsubmitted drafts and compare them with current settings. **Saving, submitting and grading leave active search unchanged.** A publisher must confirm activation or rollback with a reason. Repeat the checks in Search playground after activation.

A green dot marks the active settings or published Works. Amber marks a draft, preview or restored snapshot. A red dot beside a draft means it is out of date. Choose **Help** beside [Drafts and releases](images/releases-help-en.png) to learn which list to open, or beside the [selected draft](images/review-help-en.png) to read the comparison. Press **Escape** to return with your reason intact.

[See the draft handoff](images/handoff-en.png) · [See the publisher review](images/releases-en.png)

Example handoff — “I moved Theme above Institution. Please check both labels in the linked draft. The same Works should appear when browsing in English and Arabic.”

If the release changed, keep your notes, reload active settings and check what changed before creating a new draft. **Back to active settings** leaves the saved copy intact.

## Search Lab

[See a graded comparison](images/lab-en.png) · [See Hybrid results](images/d24-fusion-en.png)

Use **Help** beside [Search Lab](images/lab-help-en.png) to start a comparison, beside the [grading count](images/grading-help-en.png) to check the scale, and beside [Evaluation results](images/evaluation-help-en.png) to interpret the report. Press Enter or Space to open help and Escape to return to your place. Comparing and grading leave public results unchanged.

1. Enter a search. **Active profile** uses current keyword settings. **Trial** deliberately favors descriptions. **Default weights** uses the starting settings. **From Ranking** carries your experiment. For **Saved draft**, pick a submitted or unsubmitted revision by change, date and author, or paste the full ID. Short codes on results identify the comparison settings.
2. Choose a draft search mode if available. On the local viewer, **Keyword only** replaces the selector. Tick **Shuffle & hide ranks** before **Compare** to judge without seeing order. Otherwise compare the first ten, or select **Top 20**. An up arrow means a Work rose. **New** means absent from the active top 20. In Hybrid, each line shows how much one method contributed. A dash for rank means that method missed the Work.
3. Grade how well each Work answers the search. A grade applies to that Work in both lists. **0** irrelevant · **1** marginal · **2** relevant · **3** highly relevant. Leave it blank if undecided. Choose **Save grades** and wait for **Grades saved**. **Reset** discards unsaved grades.
4. Choose **Evaluate**. For a batch, use **Download template** or request a prepared query file from the study organizer. **Import query set** accepts JSON files up to 900 KB. Compare and save each query using the same account. Evaluate includes all development queries, even ungraded ones. Reserved blind tests stay separate. **Export JSON** downloads a summary to share privately.

| Measure | Question it answers | Better |
| --- | --- | --- |
| nDCG@10 | Do the most useful Works appear near the top of the first ten? | Higher |
| MRR | How soon does the first Work graded 2 or 3 appear in the first twenty? | Higher |
| Judged recall@20 | What share of the known relevant Works appeared in the first twenty? | Higher |
| Zero-result rate | How often did a search return nothing? A value of 0.10 means 10%. | Lower |

Read the **Active** and **Draft** values under each measure. If recall stays at 1 but MRR drops from 1 to 0.5 for one search, the first relevant Work moved from first to second.

**Incomplete grading** means some returned Works still need a grade. They earn no credit, and queries without grades score zero on the first three measures. If neither search returned a Work, there is nothing to grade. That query still contributes to the averages and the zero-result rate. You can export a partial report. To resume, import the same file with the same account, save remaining grades and evaluate again.

If Hybrid used keyword results because semantic search was unavailable, the warning counts affected queries. The averages include them. Check that count and compare by language and task before recommending a change.

## Health

[See the dashboard](images/health-en.png)

A green dot beside **Connected** means Strapi can reach the search engine for reading. Amber means the connection needs configuration. Red means the engine is unavailable or the check failed. Choose **Check again** to retry. The dot stays gray while the check runs. In Health, **Refresh** updates the figures. A snapshot can show that publication sync is off because it does not follow new publications.

Choose **Help** beside [Search health](images/health-help-en.png) for worker signals and recovery, or beside [Public search](images/traffic-help-en.png) for response times and trends. The green **Active** badge identifies the release in use. Check **Needs attention** for issues on that release.

| What you see | What it means and what to do |
| --- | --- |
| Published works / Indexed records | Published records versus searchable copies. A Work without an eligible title may be absent. Check a specific missing Work before reporting a difference. |
| Index coverage / With vectors | A bilingual Work counts in both language rows. Vectors help match meaning. **Vectors disabled** is normal for keyword-only search. |
| Worker queues | **Pending** counts waiting updates. **Oldest** is their age in seconds. Refresh later. Report a growing delay or **Quarantined** jobs, which need operator attention. |
| Drift at last scan | Differences at the last completed check. A dash can mean no check yet. Report **Repeated drift**. A previous count can remain after repairs. |
| Public search | Public requests over 15 minutes across reporting servers, excluding staff previews. Shared **P95 (ms)** estimates the time within which 95% finished. Errors are failed requests, fallbacks switched to keywords and restarts required a new first page. |
| Index rebuilds | Progress preparing a replacement searchable copy. **Copy complete** does not mean the copy is active. |

[Worker signals and zero-result trends](images/monitoring-en.png) help identify slow updates and changes in the share of searches that found nothing. Compare the latest 24 hours with the previous 24 hours. Check sample sizes and errors before adjusting ranking. **Export traffic and trends** saves aggregate figures without search terms. Report a missing worker signal to the operator.

Leave **Scan and repair**, **Retry** beside a failed job, **Stage rebuild** and **Copy next batch** to the search operator. These start work. **Action recorded** acknowledges the request. The operator checks completion separately.

## Getting help

- **No Works found?** Clear filters, try the full code, check the source badge and confirm that the Work and expected title are published. After a recent change, check Health.
- **Results changed or expired?** Choose **Try again** to restart at page one. In the Lab, compare again and verify grades before saving. For too many searches, wait a minute.
- **Read connection unavailable?** Choose **Check again**. **Connected** confirms only the read connection. If the catalog is still preparing, wait briefly and retry the search. If either problem persists, report the time, screen and language to the operator. [See the messages](images/help-en.png).
- **Semantic search unavailable?** Choose **Keyword** and compare again. A hybrid fallback warning means that comparison used keyword results. Report persistent warnings with the language and mode.
- **Private or withdrawn material visible?** Stop the test and immediately alert the publisher and operator privately. Avoid circulating the content or screenshots.

For ordinary problems include the screen, time, source badge, language, mode, filters, a safe example and what you expected versus what happened. Keep draft links and reports within the authorized team.
