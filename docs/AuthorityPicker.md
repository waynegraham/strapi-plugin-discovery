# D28 · Choosing a vocabulary authority

[GitHub #3](https://github.com/waynegraham/strapi-plugin-discovery/issues/3) extends the [D14 vocabulary editor](D14.md). Both **View Discovery** and **Edit search drafts** are required.

## Choose a record

1. In **Vocabulary → Add rule**, choose **Authority alias** or **Historical name**. Enter the search term and choose its language.
2. Choose the scope of the target record. An institution, gallery, edition, medium, theme or Work type can be a target. A Work code identifies the Work itself.
3. Search **Authority name or document ID** in Arabic or English, or paste the exact, case-sensitive authority document ID. Tab to a result and press Enter or Space. If names match, compare the full IDs. Selection returns focus to the field and shows the permitted name beside the ID.
4. Check **Linked to an eligible Work**. Changing the scope clears the target and approval. If there is no match, verify the scope and spelling or choose another record. After a publication change, allow time for indexing and repeat the search.
5. For a historical name, add a review note. Approve the rule and preview a query. **Added terms** shows the planned expansion. Eligibility means that at least one verified Work carries the target. Filters, other query words and exact code matches can still change results. Test the saved draft in Search Lab.

## اختيار سجل

في **المفردات ← إضافة قاعدة**، اختر **اسم بديل لجهة** أو **اسم تاريخي**. أدخل مصطلح البحث وحدد لغته، ثم اختر نطاق السجل المطلوب. ابحث بالاسم العربي أو الإنجليزي أو الصق معرّف مستند الجهة كاملاً مع مراعاة حالة الأحرف. رمز العمل يخص العمل نفسه. عند تطابق الأسماء، قارن المعرّفات. انتقل إلى السجل بمفتاح <bdi dir="ltr">Tab</bdi> واختره بمفتاح الإدخال أو المسافة.

تحقّق من ظهور عبارة **مرتبط بعمل مؤهل للبحث**. يؤدي تغيير النطاق إلى مسح الاختيار والموافقة. إذا لم تجد السجل، راجع النطاق والتهجئة، أو انتظر اكتمال الفهرسة بعد النشر وأعد البحث. أضف ملاحظة مراجعة للاسم التاريخي ثم اعتمد القاعدة. تبيّن المعاينة توسعة الاستعلام، وقد تتغيّر النتائج بحسب المرشحات وبقية كلمات البحث. اختبر المسودة المحفوظة في مختبر البحث.

## Admin contract

`POST /discovery/vocabulary/authorities` accepts a strict JSON body. The release comes from `GET /discovery/vocabulary`. Scopes are `institution`, `gallery`, `edition`, `material`, `theme` and `workType`. An empty query lists initial choices. A name search uses a case-insensitive substring in either permitted language, preserving Arabic spelling and marks. A matching exact ID sorts first. Other results sort by localized name with a stable ID tie-break.

```json
{"release":"r3","scope":"institution","locale":"ar","query":"متحف"}
```

```json
{
  "options": [
    {"documentId":"i1","label":{"ar":"متحف الزجاج","en":"Museum of Glass"}},
    {"documentId":"i2","label":{"ar":"متحف الزجاج","en":"Museum of Glass"}}
  ],
  "more":false
}
```

The picker returns up to 12 options per request. Refine a name or paste an exact ID when `more` is true. The server derives choices from [D10](D10.md) verified Work projections in the requested release, independently of visible facets. The offline viewer uses its frozen published snapshot. A label must be permitted in at least one linked Work locale. Missing, unlinked, private, stale and withdrawn targets all give the same empty lookup. Only the ID goes into the existing rule's `to` field.

Preview and draft save independently check all proposed alias and historical targets, including inactive rules. An unavailable target in the specified scope returns HTTP 400 with `vocabulary_authority`. Repair or remove the rule before retrying. A stale release returns 409. Verification failures return 503 without exposing internal diagnostics. The route uses the shared admin request limit and no-store policy.

## Verification and rollback

After rebuilding the plugin, use `node --test tests/authority.test.mjs`, `npm run test:integration` and `npm run test:e2e`. The disposable tests cover duplicate labels, private draft edits, locale withdrawal, stale indexed projections, authority and Work unpublication, direct request authorization and scope validation. The editor run records keyboard selection and scope changes in English and Arabic and writes `test-results/authority-{en,ar}.png` and `test-results/authority-selected-{en,ar}.png`.

No data migration or index rebuild is required. Restore the previous plugin, rebuild the admin bundle and restart the host to remove the picker and its extra validation. Existing revisions and active ranking settings are unchanged.
