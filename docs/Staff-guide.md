# Using Discovery in Strapi

[العربية](Staff-guide.ar.md)

Open **Discovery** in the Strapi sidebar. A **Work** is one catalog record. Discovery helps you find published Works and test how people find them. To correct a title or date, use **Content Manager**. To change how a search treats that title or date, use Discovery.

**First visit?** Leave the box empty and select **Search**. Pick a Work, copy its code and search for that code. Switch between **English** and **العربية**. You can do all of this without changing a record or a setting.

| I want to… | Open |
| --- | --- |
| Find a Work or explain a result | [Search playground](#search-playground) |
| Change a filter, label or year limit | [Fields & facets](#fields-and-facets) |
| Understand why two spellings match | [Languages](#languages) |
| Add a synonym or an alternative name | [Vocabulary](#vocabulary) |
| Change which results come first | [Relevance](#relevance) |
| Keep my changes and request review | [Save and submit a draft](#save-and-submit-a-draft) |
| Compare two searches and grade results | [Search Lab](#search-lab) |
| Check for delays or failed updates | [Health](#health) |
| Recover from an error or report a problem | [Getting help](#getting-help) |

## Before you start

- **Published Works** means you are searching the published catalog connected to this installation. The public website may use a different search. **Restored snapshot** means a copy taken at an earlier time. Changes in its Content Manager stay local and will not appear in those results.
- **Preview only** means you can inspect or try the available controls. On a snapshot, settings reset when you leave. Lab grades can still be saved separately. An already saved language draft also shows read-only settings.
- **Missing a screen?** Everyone needs **View Discovery** for the playground, language inspection and Health. Ask your Strapi administrator about adding **Edit search drafts** for settings or **Judge search results** for the Lab. Administrators can check these under **Settings → Administration Panel → Roles**. Publishing and operating search each require separate permission.
- Change the **interface language** in your Strapi profile. The layout reads right to left in Arabic. Copy Latin codes as shown. Use Tab and Shift+Tab to move, Space to tick a box, arrow keys to change a selection and Enter to activate a button.

Screenshots use sample Works. Your records, available buttons and filters may differ.

## Search playground

[See the search screen](images/d24-paging-en.png)

1. Enter a full code with its separators, a title or words such as **gold**, **ذهب** or **gold حبر**. Choose **Search**. A matching full code takes priority. Filters still apply.
2. Tick a filter and choose **Apply filters**. Two institutions mean either one. Add a theme and the Work must also match that theme. A number beside a choice counts Works for the current search. If two choices share a name, try each separately and check the Work codes.
3. For dates, enter **both** Gregorian years, earlier first. A Work dated 1490–1510 qualifies for 1500–1600 because the dates overlap. The endpoints count. Undated Works drop out. **Clear filters** keeps the words. **Clear search**, when offered, starts over.
4. Run the search again after editing the form. **Next** and **Previous** follow the last search you ran. Changing the result language runs the current form immediately. It requests that language for display. A Work can appear in its other published language, shown beside the code.
5. Choose a linked title to open it in Content Manager. A plain title can mean you lack permission to open that record.

**Rank** is the position in the list. **Score** helps order this particular search. It is neither a percentage nor a staff grade. Compare positions across searches. Browsing has no score. **ms** measures search time in milliseconds. Highlights mark visible matching words. A match in a related name or another language may have no highlight.

| Mode | What the results and counts mean |
| --- | --- |
| Keyword | Matches words and codes. Counts cover all eligible matches, as they do when browsing. |
| Semantic | Looks for similar meaning. Counts cover a limited shortlist of Works called **candidates**. |
| Hybrid | Combines keyword and meaning rankings. Each method has its own limit. A Work found by both counts once. |

Only available modes appear. **End of ranked results** means the shortlist is exhausted. If Hybrid warns that it switched to Keyword, the same filters apply to all keyword matches. Record this as a keyword test. If Semantic cannot run, choose Keyword to continue.

## Fields and facets

[See Fields & facets](images/fields-en.png)

A **field** holds information such as a theme. A **facet** lets someone filter results by that information. Try moving Theme above Institution.

1. Select Theme in **Approved fields**. **Source path** tells you where the data comes from. **Filter key** is its permanent name. Enter both labels, up to 80 characters each. For example, use **Theme** and **الموضوع**.
2. Turn on **Show in search** and use **Move up** or **Move down**. Hiding a filter removes that choice from search. The Works stay in the catalog.
3. For **Terms**, set **Maximum values** (1–100) to limit the choices shown. For missing translations, display the other language or the stable ID (the record’s code). For **Numeric range**, set the earliest and latest years people may enter. Here either limit may be blank.
4. In **Draft preview**, check the order, labels and counts in **EN** and **العربية**. Moving a filter should leave the total number of Works unchanged. Use **Reset** to return to the active layout or [save the draft](#save-and-submit-a-draft).

If a field is missing, private or incompatible, ask the administrator to check the named source. Hide that filter only if the published layout should omit it.

## Languages

[See the analyzer inspector](images/languages-en.png)

Choose **Arabic** or **English**, enter sample text and select **Analyze**. This tests how search reads text. The chosen language is independent of the menus. A **token** is a piece of text used for matching. Position **#0** is the first one.

| Row | What to look for with the usual settings |
| --- | --- |
| Original | The text as entered. The catalog spelling stays intact. |
| Normalized | Some variations are treated alike. Try **على علي ١٢٣**. Both words can become **علي**, and the digits become 123. Check whether the results confuse a preposition with a name. |
| Transliteration | In English, accent and spelling variations can match. Try **Musée Qurʾān** and look for **musee quran**. This does not translate a phrase. |
| Stemmed | Search shortens words to match related forms. For example, **الكتب** can become **كتب**. |

**Normalize Arabic letters and marks** and **Fold Latin accents** change matching across the catalog. **Protected terms** skips shortening for listed words in that language. Enter one word per line, up to 100 different words per language, each up to 64 characters. Protection still allows normalization.

**Analyze disabled after an edit?** Reset to inspect the active settings, or save and submit the change. Give the draft link to the search operator for **Build preview index**. This prepares a separate searchable copy. Reopen the link when ready and repeat the same test. If you protected **الكتب**, check that the stemmed row now keeps **الكتب**.

## Vocabulary

[See a vocabulary rule](images/vocabulary-en.png)

Use a rule when someone might search for the same thing under another name. An **expansion** adds a way to match while keeping the original words.

1. Choose **Add rule**. For a practice example choose **Equivalent**, source language **English**, search term **Folio** and expansion **ورقة**. For your own rule, match **Source language** to the letters in the search term. Choose **Mixed** if it contains both Arabic and Latin letters.
2. Choose **Title** as the scope (where to look). Choose **Both directions** if each expression should also find the other. **Weight** runs from 0.01 to 1. A smaller value gives the added match less influence.
3. After reviewing the rule, switch on **Approve this rule**. Enter **Persian Folio** under **Test query** and select **Preview expansions**. Look for **ورقة** under **Added terms**. Test **ورقة** alone and look for **Folio**. Try an unrelated term too.
4. Editing the rule clears approval. Review it again. **Remove** drops the selected rule from the proposal. Remove the practice rule before saving any real changes. Approval enables a rule in the preview. A separate release changes active search.

Use **Related** for a one-way association in titles or descriptions, with a review note. For **Authority alias** or **Historical name**, choose the kind of linked record, such as Institution. Ask the catalog manager for that record’s Strapi **Authority document ID**. A Work code will not identify the institution. Historical names also require a note. Confirm the expected Work in the Lab, since seeing an ID in the preview only confirms the rule fired.

**Load published groups** replaces the proposed term groups with a copy of the published groups, keeping manual rules separate. Review the groups before saving. Later changes need another import. Rules add at most eight alternatives. Added words cannot trigger another rule. For duplicate or cycle warnings, check for overlapping groups and rules that lead back to the starting word.

## Relevance

[See the ranking controls](images/profiles-en.png)

1. Enter a word such as **gold** that occurs in several titles and descriptions. Choose **Preview** and note the first few codes.
2. Change one **field boost** and preview again. A higher number (0.1–20) gives a match more influence. **Exact title** rewards the whole title. **Title** rewards words in it. **Subject** includes themes, materials and Work types. **Institution** includes galleries and editions. **Description** rewards matches in the description.
3. Compare the order and the labels under each title. **×** shows the weight applied. A larger boost does not guarantee first place. Check an Arabic query and a known code too. **Reset** restores active settings. **Use defaults** loads the original starting values, which may differ.

**Language preference** favors a language without excluding the other. **Follow query script** favors the script typed and gives mixed text equal weight. **Candidate limit** (1–500) controls how many Works search considers for ranking. The preview shows up to ten.

This preview uses **Keyword**. To test **Fusion preset**, choose **Compare in Lab** and switch the draft to **Hybrid**. **Precise** favors keywords (85%), **Balanced** gives keywords 60% and meaning 40%, and **Discovery** favors meaning (65%). **Custom** takes two numbers from 0 to 1 totaling 1. Save first if you want to keep this draft.

## Save and submit a draft

1. Check the preview in the editor you changed. **Save draft** keeps a fixed copy. **Copy the link on the long ID beside Draft saved** before leaving. The browser address may still point to the ordinary editor. Keep a separate link for each saved version. Changes in different screens do not automatically combine.
2. Reopen that link to verify the settings. The author chooses **Submit for review** and checks for **Submitted for review**. Share the link directly with the reviewer through your team’s usual channel. Include what changed, an example in each language and what should stay the same.
3. A publisher handles activation and reversal separately. There is no publish button in these screens. **Saving, submitting and grading leave active search unchanged.** After the publisher confirms activation, repeat the checks in Search playground.

Example handoff — “I moved Theme above Institution. Please check both labels in the linked draft. The same Works should appear when browsing in English and Arabic.”

If the release changed, keep your notes, reload active settings and check what changed before creating a new draft. **Back to active settings** leaves the saved copy intact. Unsaved changes can disappear when you leave.

## Search Lab

[See a graded comparison](images/lab-en.png) · [See Hybrid results](images/d24-fusion-en.png)

1. Enter a search. **Active profile** uses current keyword settings. **Trial** deliberately favors descriptions. **Default weights** uses the starting settings. **From Relevance** carries your experiment. For **Saved draft**, paste the full **Draft UUID** (the long ID from the saved link, without the rest of the address). Short codes on results identify the comparison settings.
2. Select the draft search mode. Tick **Shuffle & hide ranks** before **Compare** to judge without seeing order. Otherwise compare the first ten, or select **Top 20**. An up arrow means a Work rose. **New** means absent from the active top 20. In Hybrid, each line shows how much one method contributed. A dash for rank means that method missed the Work.
3. Grade how well each Work answers the search. A grade applies to that Work in both lists. **0** irrelevant · **1** marginal · **2** relevant · **3** highly relevant. Leave it blank if undecided. Choose **Save grades** and wait for **Grades saved**. **Reset** discards unsaved grades.
4. Choose **Evaluate**. For a batch, use **Download template** or request a prepared query file from the study organizer. **Import query set** accepts JSON files up to 900 KB. Compare and save each query using the same account. Evaluate includes all development queries, even ungraded ones. Reserved blind tests stay separate. **Export JSON** downloads a summary to share privately.

| Measure | Question it answers | Better |
| --- | --- | --- |
| nDCG@10 | Do the most useful Works appear near the top of the first ten? | Higher |
| MRR | How soon does the first Work graded 2 or 3 appear in the first twenty? | Higher |
| Judged recall@20 | What share of the known relevant Works appeared in the first twenty? | Higher |
| Zero-result rate | How often did a search return nothing? A value of 0.10 means 10%. | Lower |

Read **Active → Draft**. If recall stays at 1 but MRR drops from 1 to 0.5 for one search, the first relevant Work moved from first to second. Check **Ungraded results**, **Queries without grades** and fallback warnings before drawing conclusions. Ungraded results earn no credit. Finish grading and compare by language and task before recommending a change.

## Health

[See the dashboard](images/health-en.png)

**Connected** means Strapi can reach the search engine for reading. **Check again** retests that connection. In Health, **Refresh** updates the figures. A snapshot can show that publication sync is off because it does not follow new publications.

| What you see | What it means and what to do |
| --- | --- |
| Published works / Indexed records | Published records versus searchable copies. A Work without an eligible title may be absent. Check a specific missing Work before reporting a difference. |
| Index coverage / With vectors | A bilingual Work counts in both language rows. Vectors help match meaning. **Vectors disabled** is normal for keyword-only search. |
| Worker queues | **Pending** counts waiting updates. **Oldest** is their age in seconds. Refresh later. Report a growing delay or **Quarantined** jobs, which need operator attention. |
| Drift at last scan | Differences at the last completed check. A dash can mean no check yet. Report **Repeated drift**. A previous count can remain after repairs. |
| Public search | Recent requests on this server over 15 minutes, excluding staff previews. **P95 (ms)** means 95% finished within that time. Errors are failed requests, fallbacks switched to keywords and restarts required a new first page. |
| Index rebuilds | Progress preparing a replacement searchable copy. **Copy complete** does not mean the copy is active. |

Leave **Scan and repair**, **Retry** beside a failed job, **Stage rebuild** and **Copy next batch** to the search operator. These start work. **Action recorded** acknowledges the request. The operator checks completion separately.

## Getting help

- **No Works found?** Clear filters, try the full code, check the source badge and confirm that the Work and expected title are published. After a recent change, check Health.
- **Results changed or expired?** Choose **Try again** to restart at page one. In the Lab, compare again and verify grades before saving. For too many searches, wait a minute.
- **Unavailable, Not configured or no ready index?** Use **Check again**. If it persists, contact the search operator. Any setup commands shown are for the technical team.
- **Private or withdrawn material visible?** Stop the test and immediately alert the publisher and operator privately. Avoid circulating the content or screenshots.

For ordinary problems include the screen, time, source badge, language, mode, filters, a safe example and what you expected versus what happened. Keep draft links and reports within the authorized team.
