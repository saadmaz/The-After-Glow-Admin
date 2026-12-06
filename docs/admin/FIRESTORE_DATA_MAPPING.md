# Firestore Data Mapping

The zod schemas in `shared/schemas.ts` define every document shape. This document explains them.

Conventions:

* Field names are `camelCase`.
* Money is an **integer number of rupees**. The storefront already stores `8900` = LKR 8,900, and LKR retail
  prices have no cents.
* Timestamps are Firestore `Timestamp`s set by the server (`createdAt`, `updatedAt`, `publishedAt`).
* `updatedBy` / `publishedBy` hold the admin uid, or `"system"`.
* Arrays are **bounded** (the limits are below). Unbounded history lives in subcollections.
* Document IDs are stable:
  * Catalogue entities use slugs, so existing `/product/$id` URLs keep working.
  * Orders use auto IDs.

---

## 1. Collections

Legend: **R** = who may read via rules. All writes come from Cloud Functions; clients can't write anything.

### `products/{productId}` (R: public if `status=="published"`; `catalog.read` or `inventory.read`)

```ts
{
  name, slug, sku, shortDescription, description, howToUse,
  categoryId, categoryName,            // denormalised for list display
  productType: "skincare" | "fragrance" | "body" | "gift" | "other",
  brand: string | null, tags: string[] (≤20), benefits: string[] (≤12),
  price: number, salePrice: number | null, currency: "LKR",
  taxIncluded: boolean, showDiscountBadge: boolean,
  countsTowardFreeDelivery: boolean,   // false for e.g. gift sets
  inventory: { track: boolean, stock: number, lowStockThreshold: number },
  availability: "in_stock" | "out_of_stock" | "preorder" | "discontinued",
  images: { path, url, alt }[] (≤12, index 0 = main), video: { path, url } | null,
  status: "draft" | "published" | "archived",
  flags: { featured, bestseller, newArrival },
  origin: string,                       // ≤60, country imported from, e.g. "Korea"; "" = not set
  authenticity: { boughtFrom: string (≤120), batch: string (≤60),
                  expiry: "" | "MM / YYYY" },   // per product, not per variant; "" = not set
  bestsellerRank: number | null,        // 1–999, best-sellers rail order (lower first, unranked last);
                                        // always null unless flags.bestseller
  skincare: { skinTypes[], skinConcerns[], keyIngredients[], ingredients, texture,
              usageFrequency, timeOfDay: ("am"|"pm")[], size } | null,
  fragrance: { family, topNotes[], heartNotes[], baseNotes[], scentProfile,
               concentration, sizes[], occasions[], longevity|null, projection|null } | null,
  hasVariants: boolean,
  variants: { id, label, sku, price, salePrice|null, stock, available, imagePath|null,
              attributes: Record<string,string> }[] (≤20),
  related: { completeRoutine[], pairsWith[], frequentlyBoughtTogether[], similar[] },  // product ids, ≤8 each
  rating: { count, sum },               // approved reviews only, server-maintained
  searchTokens: string[],               // server-maintained
  mediaPaths: string[],                 // server-maintained, used for safe media deletion
  createdAt, updatedAt, updatedBy, publishedAt|null, publishedBy|null, version
}
```

* When `hasVariants` is set, `inventory.stock` is the **sum** of variant stock, maintained server-side.
* `origin`, `authenticity` and `bestsellerRank` are optional: products saved before they existed don't have them,
  and `productInput` defaults them (`""`, empty strings, `null`). The storefront treats a missing field, `""` or
  whitespace as not set and shows a placeholder. It prints the rail position (#1, #2…), not the stored rank, so
  gaps and ties are fine (ties sort newest first). A Bestsellers section with hand-picked products ignores ranks.
  `origin` is searchable as a word and `authenticity.batch` as an exact token.
* Variants live in the product doc (at most 20), so the storefront fetches one document per product page.
* Stock is never set from the product form after creation. It only changes through `inventory.adjust`, orders,
  cancellations and returns, and each change writes an `inventoryMovements` entry.

### `categories/{slug}` (R: public if `status=="active"`)

`{ name, slug, parentId|null, description, image|null, banner|null, displayOrder, productType|null, cardText: "white"|"dark" (homepage card text over its image; absent means "white"), status: "active"|"archived", createdAt, updatedAt }`

### `collections/{slug}` (R: public if `status=="published"`)

`{ name, slug, description, banner|null, productIds: string[] (≤200, ordered), displayOrder, featured, status: "draft"|"scheduled"|"published"|"archived", publishAt|null, unpublishAt|null, ... }`

The ids `new`, `bestsellers` and `offers` (`VIRTUAL_COLLECTION_IDS`) are reserved: the storefront fills them from
product flags without reading a collection document, so a new collection can't use them. A homepage `collection`
section may point at them.

### `orders/{orderId}` (R: `orders.read`; signed-in customers may read their own (`customerUid == auth.uid`))

```ts
{
  orderNumber: "AG-XXXXXXXX",          // Crockford base32 (no I, L, O, U), unique
  customerId, customerUid|null,
  customer: { name, phone, email|null },
  recipient: { name, phone } | null,
  shipping: { address, city, district|null, instructions|null },
  items: { productId, variantId|null, name, variantLabel|null, sku|null, unitPrice, qty, lineTotal,
           categoryId|null, stockDeducted }[] (≤50),
  giftBox: { id, name, price, message|null } | null,
  pricing: { subtotal, discountTotal, deliveryFee, giftBoxFee, total, currency },
  discount: { code, description, amount } | null,
  payment: { method: "cod", status: "unpaid" | "paid" | "refunded" },
  status: OrderStatus, statusChangedAt,
  customerNote|null,
  confirmationAttempts: number,
  courier: { name, trackingNumber|null, exportedAt|null } | null,
  estimatedDeliveryDate: "YYYY-MM-DD" | null,
  noteCount?: number,
  searchTokens: string[],
  createdAt, updatedAt
}
```

Subcollections (admin read only, written only by functions):

* `orders/{id}/events/{eventId}`: `{ type: "created"|"status_change"|"confirmation_attempt"|"courier"|"export", from, to, reason, actorId, actorName, actorRole, createdAt }`
* `orders/{id}/notes/{noteId}`: internal notes `{ body, authorId, authorName, createdAt }`

`stockDeducted` records whether that line took stock when the order was placed. Cancellations and returns put
stock back only for those lines.

### `orderRequests/{idempotencyKey}`: no client access

`{ orderId, orderNumber, total, createdAt }`. Makes `placeOrder` idempotent: a retried submit returns the
original order instead of creating a duplicate.

### `customers/{customerId}` (R: `customers.read`)

ID is the Firebase Auth uid for registered customers, otherwise `p_<normalised phone>` (guest COD checkout).

`{ name, email, phone, phoneNormalized, uid|null, addresses: {address, city, district}[] (≤5), orderCount, totalSpent (delivered only), lastOrderAt, searchTokens, createdAt, updatedAt }`

### `inventoryMovements/{id}` (R: `inventory.read`)

`{ productId, productName, variantId|null, variantLabel|null, previous, next, delta, reason: "received"|"damaged"|"correction"|"order"|"order_cancelled"|"return", note|null, orderId|null, actorId, actorRole, createdAt }`

### `reviews/{id}` (R: public if `status=="approved"`; `reviews.read`)

`{ productId, productName, customerId|null, customerName, rating 1–5, title, body, images[] (≤4), verifiedPurchase (server-computed), orderId|null, status: "pending"|"approved"|"rejected"|"flagged"|"removed", createdAt, moderatedAt|null, moderatedBy|null }`

Subcollection `reviews/{id}/moderation/{id}`: `{ from, to, reason, actorId, createdAt }`.

`verifiedPurchase` is true only when the reviewer supplies an order number and phone that match a **delivered**
order containing that product.

### `journalArticles/{slug}` (R: public if `status=="published"`)

`{ title, slug, subtitle, featuredImage|null, author, category, tags[] (≤15), content (TipTap JSON, sanitised), readingMinutes, relatedProductIds[] (≤8), relatedArticleIds[] (≤6), seo: { title, description, canonicalUrl|null }, status: "draft"|"scheduled"|"published"|"archived", publishAt|null, publishedAt|null, publishedBy|null, mediaPaths, searchTokens, createdAt, updatedAt, updatedBy }`

### `contentDrafts/{key}` (admin) and `contentPublished/{key}` (public)

Keys: `homepage`, `navigation`, `page_our-story`, `page_about`, `page_contact`, `page_faq`, `page_shipping`,
`page_returns`, `page_privacy`, `page_terms`.

* `homepage`: `{ hero: HeroSlide[] (≤5), sections: HomeSection[] (≤15) }`. See `heroSlide` and `homeSection` in
  `shared/schemas.ts`. On the storefront a section's `eyebrow` is a handwritten script line above the title,
  `heading` is the title and `text` a muted subline. `image` is rendered only for `bestsellers` (the image
  tile before the cards; empty keeps the storefront's built-in photo), `skincare_editorial`, `fragrance_campaign`,
  `brand_story` and `custom`. `skincare_editorial` is a teaser block (image, text, button);
  the filterable skincare grid is its own storefront page, `/skincare`. The editor's first
  draft (`defaultHomepage()`) matches the storefront's `DEFAULT_HOMEPAGE`, shown until a homepage is published.
* `navigation`: `{ items: NavItem[] (≤60) }`, each `{ id, label, href, parentId|null, order, active, megaMenu }`.
  `href` must be a site-relative path, `#…`, `https:`, `mailto:` or `tel:`. `javascript:`, `data:` and similar
  schemes are rejected.
* `page_*`: `{ title, intro, sections: { id, heading, body (rich text), image|null, quote|null }[], cta|null, seo }`.

Drafts carry `draftVersion`, `publishedVersion`, `hasUnpublishedChanges`, `updatedAt` and `updatedBy`.
Published docs carry `version`, `publishedAt`, `publishedBy` and `mediaPaths`. Each publish also writes a snapshot
to `contentVersions/{key}/versions/{n}` (admin only).

### `banners/{id}` (R: public if `status=="active"`)

`{ title, description, image|null, mobileImage|null, cta: {label, href}|null, placement: "announcement"|"home"|"shop", startAt|null, endAt|null, status: "draft"|"active"|"inactive"|"expired", displayOrder, mediaPaths }`

The scheduler sets `status: "expired"` once `endAt` has passed. The storefront should still filter by
`startAt`/`endAt`, because the scheduler runs every 15 minutes.

### `discounts/{CODE}` (R: `promotions.read` (never public))

`{ code, description, type: "percent"|"fixed", value, kind: "standard"|"bundle", bundleMinItems|null, eligibleProductIds[] (≤200), eligibleCategoryIds[] (≤50), eligibleCollectionIds[] (≤50), minOrderValue, automatic, active, startAt|null, endAt|null, usageLimit|null, perCustomerLimit|null, usageCount, showOnStorefront, publicLabel|null, createdAt, updatedAt }`

* Empty eligibility lists mean the discount applies to the whole bag.
* `kind: "bundle"` applies only when at least `bundleMinItems` eligible units are in the bag. The routine builder's
  10% offer is an automatic bundle discount.
* At most one discount applies per order: the larger of the customer's code and any automatic promotion.

Subcollection `discounts/{code}/redemptions/{customerId}`: `{ count, lastOrderId, updatedAt }`, used for
`perCustomerLimit`.

`promotionsPublic/{code}` is a public mirror, written only while `showOnStorefront && active` and the promotion
hasn't ended. It holds `{ label, type, value, kind, bundleMinItems, minOrderValue, automatic, code (null for
automatic), startAt, endAt, eligible*Ids }`. Usage counts and limits are never exposed.

### `giftBoxes/{id}` (R: public if `active`)

`{ name, finish, description, image|null, price, eligibleCategoryIds[], eligibleProductIds[], messageCardOptions[] (≤10), allowCustomMessage, active, displayOrder }`

### `newsletterSubscribers/{sha256(email)}` (R: `newsletter.read`)

`{ email, status: "subscribed"|"unsubscribed", consent: { given: true, text|null, source, at }, searchTokens, createdAt, updatedAt, unsubscribedAt|null }`

Only created by `subscribeNewsletter`, which needs explicit opt-in. Orders never subscribe customers, and an
admin can unsubscribe someone but cannot subscribe them.

### `media/{id}` (R: `media.read`)

`{ path, url, folder, contentType, size, width|null, height|null, label, alt, uploadedBy, createdAt }`

### `settings/public` (R: public)

`{ business: { name, logo|null, email, phone, whatsapp, address, social: {instagram,facebook,tiktok} }, currency: { code: "LKR", symbol }, delivery: { enabled, freeThreshold|null, defaultFee, districtFees: Record<district,number>, cityFees: Record<city,number>, estimatedMessage }, checkout: { codEnabled, requireEmail, requireDistrict, instructions, successMessage, maxQtyPerItem } }`

### `settings/private` (R: `settings.read` or `orders.export`)

`{ couriers: CourierTemplate[] (≤10), notificationEmails[] (≤10) }`. Order managers can read it so they can
export courier sheets.

### `stats/daily/days/{yyyy-mm-dd}` (R: `dashboard.read`)

`{ date, ordersPlaced, orderValue, newCustomers, cancelledCount, cancelledValue, deliveredCount, returnedCount, revenue, productUnits: Record<productId, number>, productRevenue: Record<productId, number>, categoryRevenue: Record<categoryId, number>, updatedAt }`

Maintained with `FieldValue.increment` inside the same transaction as the order write, so retries don't
double-count. Dates use Asia/Colombo time. `revenue` counts COD cash collected (delivered orders) and is reversed
on return.

### `rateLimits/{sha256(bucket)}`: no client access

`{ hits: number[] (ms timestamps in the window), expiresAt }`. This is a sliding-window limiter for the public
callables. Buckets contain hashed IPs, never raw ones. A Firestore TTL policy on `expiresAt` (declared in
`firestore.indexes.json`) deletes old buckets.

### `adminUsers/{uid}` (R: self, or `team.manage`)

`{ email, displayName, role, disabled, claimsVersion, createdAt, createdBy, updatedAt, lastLoginAt|null }`

### `adminAuditLogs/{id}` (R: `audit.read` only. Never client-writable.)

`{ actorId, actorEmail, actorRole, action, targetType, targetId, summary, changes: Record<string, {from,to}> | null, createdAt }`

Customer PII is never copied into logs, only order numbers and IDs. Scheduled jobs log as `actorRole: "system"`.

---

## 3. Indexes

Defined in `firestore.indexes.json` (32 composite indexes plus 1 TTL field override). The main ones:

* `products`: `status ASC, updatedAt DESC`, `categoryId ASC, updatedAt DESC`, `availability ASC, updatedAt DESC`, `searchTokens CONTAINS, updatedAt DESC`
* `orders`: `status ASC, createdAt DESC`, `payment.status ASC, createdAt DESC`, `shipping.district ASC, createdAt DESC`, `customerId ASC, createdAt DESC`, `searchTokens CONTAINS, createdAt DESC`
* `orders/*/events`: `type ASC, createdAt ASC` (public order tracking)
* `reviews`: `status ASC, createdAt DESC`
* `journalArticles`: `status ASC, publishAt ASC` (scheduler)
* `inventoryMovements`: `productId ASC, createdAt DESC`
* `adminAuditLogs`: `targetType`, `actorId` or `targetId` ASC with `createdAt DESC` (Activity Log filters)
* `newsletterSubscribers`: `status ASC, createdAt DESC`
* TTL: `rateLimits.expiresAt`
