# Admin Architecture — The After Glow

Status: **Phase 0 audit complete; foundation and modules implemented in this repo.**
Storefront migration to Firebase is pending (see [README](../../README.md#storefront-migration-to-firebase)).

---

## 1. Audit of the existing system (2026-12-02)

Two repositories exist:

| Repo | Purpose | State at audit |
| --- | --- | --- |
| `The-After-Glow` | Customer storefront | Working TanStack Start app on **Supabase** |
| `The-After-Glow-Admin` (this repo) | Admin portal | Empty (README only) |

### 1.1 Storefront findings

| Area | Finding |
| --- | --- |
| Framework | TanStack Start 1.168 (SSR), React 19, TanStack Router (file-based), TanStack Query, Tailwind v4, shadcn/ui (new-york), `motion`, lucide icons |
| Hosting | Cloudflare Workers via Nitro `cloudflare_module` preset |
| Backend | **Supabase Postgres** with RLS. No Firebase anywhere (no config, SDK, rules or functions) |
| Routes | `/`, `/shop`, `/product/$id`, `/checkout` |
| Products | `public.products` table: `id, name, category (text), price (int LKR), original_price, image (asset key e.g. "skincare"), description, benefits[], how_to_use, concerns[], bestseller, in_stock, created_at`. Migrations 0001–0002 add `stock_quantity` (null means untracked), `counts_toward_free_delivery`, and a `product_relationships` table (complete routine, pairs with, frequently bought together, similar). There is no status, SKU, variants or real image URL |
| Categories | Hardcoded array `CATEGORIES` in `src/lib/catalog.ts` and duplicated in the homepage and header |
| Orders | `public.orders`: `id uuid, customer_name, phone, email, address, city, items jsonb, subtotal, delivery_fee, total, payment_method 'cod', status, created_at`. Migrations 0001–0002 add `order_reference` (`AG-` + 8 Crockford base32 characters), `payment_status`, the courier name and tracking reference, `estimated_delivery_date` and `idempotency_key`, plus the `order_items` and `order_status_history` tables. A server function inserts orders with the service-role key and recomputes prices server-side (good). Customers can track an order by reference and phone, rate-limited through `rate_limit_events` |
| Delivery | A `store_settings` row holds the free-delivery threshold, fee, estimate text, WhatsApp number, COD switch and max quantity per item. Hardcoded fallbacks remain in `src/lib/pricing.ts` and in the header announcement copy |
| Homepage | Fully hardcoded (hero, category tiles, concerns, journal teasers) |
| Newsletter | `newsletter_subscriptions` table (0002) with consent timestamp and source |
| Cart/Wishlist | `localStorage` client state |
| Auth | Supabase auth plumbing generated but no customer login UI |
| Customers, reviews, journal, collections, discounts, gift boxes, media | Do not exist |

### 1.2 Decision: migrate to Firebase

The brief requires Firebase (Firestore, Auth, Storage, Functions, App Check) **and** that the admin and storefront
share one data architecture. Because the storefront was on Supabase, the product owner chose (2026-12-02) to
**migrate both systems to a single Firebase project**. The admin repo is built first; the storefront follows.

Consequences:

* This repo owns the **Firebase project definition**: Firestore rules, Storage rules, indexes, and all Cloud
  Functions, including the public storefront callables (`quoteCart`, `placeOrder`, `trackOrder`,
  `subscribeNewsletter`, `submitReview`). The storefront will consume them and must not re-implement pricing or
  order creation.
* Every storefront behaviour that exists today has a Firebase equivalent:
  * order references in the same alphabet;
  * public order tracking;
  * product recommendations;
  * items excluded from free delivery;
  * the per-item quantity cap;
  * rate limiting;
  * newsletter consent.
* A one-off migration script, `scripts/migrate-from-supabase.ts`, copies the Supabase data into Firestore. It does
  a dry run by default. It copies:
  * the catalogue and settings;
  * orders, with their items and history;
  * newsletter subscribers.

  See [FIRESTORE_DATA_MAPPING.md](FIRESTORE_DATA_MAPPING.md#1-legacy--firestore-mapping).
* Shopify is not used anywhere.

---

## 2. System overview

```
                 ┌──────────────────────────────────────────────────────┐
                 │                Firebase project                       │
 Admin SPA ──────┤  Auth (custom claims: role + perms)                   │
 (this repo,     │  Firestore  ◄── reads (rules-checked)                 │
  Firebase       │             ◄── writes ONLY from Cloud Functions      │
  Hosting)       │  Storage    ◄── admin uploads (rules-checked)         │
      │          │  Functions: admin (dispatcher)                        │
      │ callable │    storefront: quoteCart, placeOrder, trackOrder,     │
      └─────────►│                subscribeNewsletter, submitReview      │
                 │                (rate-limited per hashed client IP)    │
                 │    scheduled: publishScheduled (every 15 min)         │
                 │  App Check (reCAPTCHA Enterprise)                     │
 Storefront ────►│  public reads: published products, settings/public,   │
 (TanStack Start)│  contentPublished/*, active banners, approved reviews,│
                 │  promotionsPublic, active categories / gift boxes     │
                 └──────────────────────────────────────────────────────┘
```

### 2.1 Repository layout

```
shared/            Pure TypeScript domain layer used by web + functions
  permissions.ts   Roles → permission codes (single source of truth)
  orders.ts        Order statuses, valid transitions, stock/revenue effects, order references
  pricing.ts       Cart pricing: sale prices, discounts, bundles, delivery fee, free-delivery eligibility
  richtext.ts      Rich-text (TipTap JSON) whitelist sanitiser
  schemas.ts       zod schemas for every input the functions accept
  courier.ts       Courier CSV templates + CSV encoder
  text.ts, urls.ts Search tokens, business-day dates (Asia/Colombo), safe link validation
functions/         Cloud Functions (Node 22, bundled with esbuild so shared/ is inlined)
  src/admin/       One handler module per admin domain, dispatched by action name (registry.ts)
  src/public/      Storefront callables
  src/scheduled/   Scheduled publisher / expiry job
  src/lib/         Auth context, audit, stats, rate limiter, errors
src/               Admin SPA (Vite + React 19 + TanStack Router + Query + Tailwind v4 + shadcn/ui)
firestore.rules    Read rules; client writes denied for everything
storage.rules      Upload rules per folder, type and size
scripts/           bootstrap-super-admin, seed-emulator, migrate-from-supabase, gen-routes
  lib/             Legacy (Supabase) → Firestore mappers + the storefront's seed catalogue
tests/rules/       Emulator-backed Firestore and Storage rules tests
tests/functions/   Emulator-backed Cloud Function tests (orders, permissions, publishing, limits…)
tests/scripts/     End-to-end migration test against a fake Supabase REST API
```

### 2.2 Why a separate admin app (not `/admin` inside the storefront)

* The admin repo already existed as a separate GitHub repo, and the storefront is being actively worked on.
* The admin needs no SSR or SEO; a client-rendered SPA on Firebase Hosting is simpler and isolates the admin bundle
  (TipTap, charts, admin code) from the public site.
* It uses the **same component conventions** as the storefront (shadcn/ui new-york, Tailwind v4 tokens, lucide,
  TanStack Router file routes) so engineers move between them easily.
* Routes still live under `/admin/*`, as the brief specifies, on a dedicated host (e.g. `admin.theafterglow.lk`).

---

## 3. Security model

1. **Authentication**: Firebase Auth, email/password (Google sign-in optional). No hardcoded passwords. Accounts
   are provisioned by a Super Admin via the `team.invite` action, which returns a one-time password-setup link.
2. **Authorisation**: custom claims `{ admin: true, role, perms: string[] }` set **only** by Cloud Functions
   (`team.*` actions, `scripts/bootstrap-super-admin.ts`). Users cannot change claims; editing `adminUsers` docs from
   the client is denied by rules.
3. **Server-side enforcement**: every admin action declares its required permission. The dispatcher:
   verifies the token, re-reads `adminUsers/{uid}` (so disabled users are cut off immediately, even with a valid
   token), checks the permission, validates input with zod, executes, and writes `adminAuditLogs`.
4. **Firestore rules**: clients get *read* access by permission; **all client writes to business data are denied**.
   Public storefront reads are limited to published/active/approved documents.
5. **Storage rules**: public read of published assets; writes only for users with `media.write`, images/video only,
   size-capped, into known folders.
6. **App Check**: initialised in the SPA when `VITE_APPCHECK_SITE_KEY` is set. Callables enforce it when
   `ENFORCE_APP_CHECK=true` in `functions/.env.<project>`, which is required in production.
7. **Session management**:
   * The SPA signs an admin out after 30 minutes idle.
   * Every sign-out (by hand, on idle, or when the account is disabled) also wipes the offline Firestore cache,
     so customer details don't stay on a shared computer.
   * A role change bumps `claimsVersion` and revokes refresh tokens. The dispatcher rejects stale or disabled
     sessions on every call.
8. **Abuse limits on public callables**: a sliding-window limiter stored in Firestore (`rateLimits`).
   * It is keyed on a salted hash of the client IP, which Google's front end appends to `X-Forwarded-For`.
   * It fails closed: if the limiter can't be checked, the call is refused.
   * `trackOrder` is also limited per order reference, and returns the same answer for every miss, so it can't be
     used to discover orders.
9. **Frontend checks are UX only**: menus and buttons hide based on claims, but every rule is enforced again in
   Firestore rules and functions.

See [ADMIN_PERMISSIONS.md](ADMIN_PERMISSIONS.md) and [ADMIN_SECURITY_REVIEW.md](ADMIN_SECURITY_REVIEW.md).

---

## 4. Write path (trusted writes)

All admin mutations go through **one callable function, `admin`**, with payload `{ action, data }`:

```
SPA  ──callable──►  admin({ action: "products.save", data })
                     ├─ requireAdmin(token, adminUsers doc)
                     ├─ requirePermission(ACTIONS[action].perm)
                     ├─ schema.parse(data)
                     ├─ handler (transaction where needed)
                     └─ audit(actor, action, target, summary)
```

Rationale: one cold start, one deploy unit, one place to enforce permissions and audit. Handlers live in
`functions/src/admin/*.ts` and are registered in `functions/src/admin/registry.ts`.

Transactions are used for: inventory adjustments, order status changes (restock on cancel/return, stats),
order placement (stock decrement, discount usage), publishing (version increment).

## 5. Read path

The SPA reads Firestore directly with the Web SDK (rules-checked), using TanStack Query for caching:

* These lists are **paginated** (`limit` + `startAfter`) and filtered with indexed equality filters: orders,
  customers, reviews, journal, newsletter, media and the activity log.
* The product list, inventory and product pickers share **one cached query of up to 500 products**
  (`useAllProducts`, `PRODUCT_CAP`). This gives instant client-side search and sorting for a boutique catalogue.
  If the catalogue nears 500 products, switch those screens to cursor pagination as the orders list does.
* Real-time listeners are used only for small, high-value views (unconfirmed COD queue, own admin profile).
* The dashboard reads **pre-aggregated daily stats docs** (`stats/daily/days/{yyyy-mm-dd}`) plus `count()`
  aggregation queries — never full collection scans.
* Text search uses a server-maintained `searchTokens` array (`array-contains`) for orders, customers and products.

## 6. Draft vs published content

| Content | Draft location | Published location | Publish mechanism |
| --- | --- | --- | --- |
| Products, collections, journal | same doc, `status` field | same doc, `status == "published"` | `*.publish` action / scheduler |
| Homepage, pages, navigation | `contentDrafts/{key}` (admin only) | `contentPublished/{key}` (public) | `content.publish` copies draft → published, `version++`, snapshot in `contentVersions` |
| Banners | `status` + `startAt`/`endAt` | `status == "active"` | the scheduler expires banners every 15 minutes |
| Promotions | `discounts/{code}` (admin only) | `promotionsPublic/{code}` mirror | Written on save when `showOnStorefront && active`. The scheduler removes ended ones |

Public rules only expose published documents, so drafts cannot leak. See
[CONTENT_PUBLISHING_WORKFLOW.md](CONTENT_PUBLISHING_WORKFLOW.md).

## 7. Storefront integration contract

The storefront (after migration) must:

* Read products with `where("status","==","published")`.
* Read `settings/public` for delivery threshold, fees, contact info, checkout messages.
* Read `contentPublished/homepage`, `contentPublished/navigation`, `contentPublished/page_*`.
* Read `banners` with `status == "active"` and filter by date client-side (the scheduler expires them server-side).
* Call `quoteCart` to display totals and `placeOrder` to create orders. Never compute the payable amount locally.
* Call `trackOrder` for the public order tracking page.
* Call `subscribeNewsletter` and `submitReview`.
* Read `promotionsPublic` for promotion banners, approved `reviews` for product pages, and
  `products.related.*` for the recommendation rails.
* Render rich text from TipTap JSON with a whitelist renderer (no `dangerouslySetInnerHTML`).

No redeploy is needed for content changes: the storefront reads Firestore at request time (TanStack Query with
short stale times; homepage/settings cached ≤ 60 s).

## 8. Environments & regions

* Functions, Firestore and Storage: `asia-south1` (Mumbai) — the closest region to Sri Lanka.
* Local development uses the Firebase Emulator Suite (`npm run emulators`), seeded by `npm run seed:emulator`.
