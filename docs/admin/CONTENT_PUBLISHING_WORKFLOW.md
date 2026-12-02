# Content Publishing Workflow

How content moves from an admin's draft to the live storefront, and what keeps unfinished work from leaking.

**The principle:** the storefront can only read documents that are published, active or approved, and Firestore
rules enforce this. A draft is never visible publicly, whatever the storefront code does.

## 1. Two publishing models

### A. Draft/published document pairs: homepage, navigation and website pages

Used for the content keys `homepage`, `navigation`, `page_our-story`, `page_about`, `page_contact`, `page_faq`,
`page_shipping`, `page_returns`, `page_privacy` and `page_terms`.

```
 editor ──content.saveDraft──► contentDrafts/{key}       (admin-only read; draftVersion++, hasUnpublishedChanges)
                                       │
            content.publish (needs content.publish permission)
                                       ▼
                               contentPublished/{key}     (public read; version++)
                               contentVersions/{key}/versions/{n}   (snapshot, admin-only)
                               adminAuditLogs             ("Published homepage (v7)")
```

* **Save draft** (`content.write`):
  * Validates against the schema and sanitises rich text to the whitelist in `shared/richtext.ts`.
  * Links must be site paths, `#anchors`, `https:`, `mailto:` or `tel:`.
  * Overwrites the draft and sets **"Unpublished changes"**. The live site doesn't change.
* **Preview**: the homepage, page and journal editors render the draft in the admin using the same data the
  storefront will receive.
* **Publish** (`content.publish`), in a single transaction:
  * Re-validates the draft, in case the rules tightened since it was saved.
  * Copies it to `contentPublished`, increments `version`, and writes a snapshot of that version.
  * Clears the unpublished-changes flag and writes an audit entry.
* **Discard draft** (`content.write`) resets the draft to the currently published version.
* **History**: every published version is kept in `contentVersions/{key}/versions/{n}`. There is no
  "restore version" button yet. To roll back, copy the old version's content into the editor and publish again.

The storefront re-reads `contentPublished/*` at request time (or with a short cache), so publishing needs no
redeploy.

### B. Status field on the document: products, collections, journal articles and banners

| Entity | Statuses | Public when | Who can make it public |
| --- | --- | --- | --- |
| Product | `draft` → `published` → `archived` | `status == "published"` | `catalog.publish` |
| Collection | `draft`, `scheduled`, `published`, `archived` | `status == "published"` | `catalog.publish` |
| Journal article | `draft`, `scheduled`, `published`, `archived` | `status == "published"` | `content.publish` |
| Banner | `draft`, `active`, `inactive`, `expired` | `status == "active"` | `content.publish` |
| Review | `pending`, `approved`, `rejected`, `flagged`, `removed` | `status == "approved"` | `reviews.moderate` |
| Promotion | `discounts/{code}` is never public | a mirror in `promotionsPublic/{code}` | `promotions.write`, and only if "show on storefront" is on |

Rules for this model:

* **New items start as drafts.** A new product is always saved as `draft`, whatever the form sends.
* **Editing a live item needs publish rights.** With only `catalog.write` or `content.write`, an admin can edit
  drafts. To change a product, article or banner that is already live, they also need the matching publish
  permission. Otherwise someone without publish rights could change the live site by editing it in place.
* **Publishing has quality gates.** A product needs at least one image, an article needs a featured image, and
  scheduling needs a future date.

## 2. Scheduling

The scheduled function `publishScheduled` runs **every 15 minutes** (Asia/Colombo time). In each run it:

1. Publishes journal articles with `status == "scheduled"` and `publishAt <= now`.
2. Publishes collections with `status == "scheduled"` and `publishAt <= now`.
3. Archives published collections whose `unpublishAt` has passed.
4. Sets active banners whose `endAt` has passed to `expired`.
5. Deletes `promotionsPublic` entries whose `endAt` has passed. Checkout already ignores expired discounts on its
   own; this only tidies the public list.

Every change it makes is written to the Activity Log as the `system` actor.

The scheduler can run up to 15 minutes late. So the storefront should still check banner `startAt`/`endAt` itself
before showing a banner, as described in the README's storefront section.

## 3. Who does what (typical team)

| Step | Content Manager | Admin | Super Admin |
| --- | :-: | :-: | :-: |
| Draft homepage, pages, journal, banners | ✔ | ✔ | ✔ |
| Publish homepage, pages, journal, banners | ✔ | ✔ | ✔ |
| Draft products and collections | | ✔ | ✔ |
| Publish products and collections | | ✔ | ✔ |
| Upload and delete media | ✔ | ✔ | ✔ |

If you want two-person review (one person writes, another publishes), create a custom role in
`shared/permissions.ts` without `content.publish`, as [ADMIN_PERMISSIONS.md](ADMIN_PERMISSIONS.md#changing-the-matrix)
describes. The server already enforces the split.

## 4. Media and publishing

* Uploads go straight to Storage (rules: `media.write`, images ≤ 10 MB, videos ≤ 50 MB, no overwrites). They are
  then registered with `media.register`, which reads size and type from Storage.
* Every content document records the files it uses in `mediaPaths`. `media.delete` refuses to delete a file that
  any product, category, collection, article, banner, gift box, draft or published content, or the business
  settings (logo) still uses. A published page can't lose its images.

## 5. Rich text safety

* The journal and pages are stored as **TipTap JSON**, never HTML.
* `shared/richtext.ts` keeps only whitelisted nodes: paragraphs, headings h2–h4, lists, blockquote, horizontal
  rule, line breaks, images and product references. It keeps only the bold, italic, underline and link marks, and
  only safe links. It runs on every save and again on publish.
* The storefront must render this JSON with a whitelist renderer, like `RichTextView` in
  `src/components/admin/rich-text.tsx`. It must never use `dangerouslySetInnerHTML`.
