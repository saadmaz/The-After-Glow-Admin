# The After Glow — Admin Portal

The admin portal and CMS for **The After Glow**, a Sri Lankan skincare and fragrance store. Staff use it to manage
the catalogue, orders (cash on delivery), inventory, homepage and website content, journal, promotions, reviews,
newsletter, team and settings.

This repository also **owns the Firebase project**:

* Firestore and Storage rules and indexes;
* every Cloud Function, including the public callables the storefront uses for pricing, checkout, order tracking,
  newsletter sign-up and reviews;
* the one-off migration from the storefront's legacy Supabase database.

The customer storefront lives in a separate repository, `The-After-Glow`, and **still runs on Supabase**. Moving it
onto this Firebase project is the next piece of work. See
[Storefront migration to Firebase](#storefront-migration-to-firebase).

**Contents**

* [Overview](#overview)
* [Local setup](#local-setup)
* [Scripts and tests](#scripts-and-tests)
* [Deployment](#deployment)
* [Project layout](#project-layout)
* [Storefront migration to Firebase](#storefront-migration-to-firebase)

---

## Overview

| Part | Technology |
| --- | --- |
| Admin SPA (`src/`) | Vite 8, React 19, TanStack Router (file routes under `/admin`), TanStack Query, Tailwind CSS v4, shadcn/ui, TipTap v3 (rich text), recharts |
| Backend (`functions/`) | Firebase web SDK 13 in the SPA. Cloud Functions v2 on Node 22, bundled with esbuild, region `asia-south1` (Mumbai) |
| Shared domain layer (`shared/`) | zod schemas, pricing, order state machine, permissions, rich-text sanitiser, used by the SPA, the functions and the scripts |
| Data | Firestore, Storage, Firebase Auth (email/password) with custom claims, App Check (reCAPTCHA Enterprise) |

How it fits together:

* **Every write goes through one callable function, `admin({ action, data })`.** It re-reads `adminUsers/{uid}`,
  checks the caller's permission, validates the input with zod, performs the change (in a transaction where
  needed), and writes an audit log entry.
* **Firestore rules deny every client write.** Reads are gated by the `perms` custom claim, and the public can read
  only published, active or approved documents.
* **Storefront callables:** `quoteCart`, `placeOrder`, `trackOrder`, `subscribeNewsletter` and `submitReview`.
  Prices, discounts, delivery fees and stock are computed only on the server. All five are rate-limited per hashed
  client IP.
* **Scheduler:** `publishScheduled` runs every 15 minutes. It publishes scheduled journal articles and collections,
  and expires banners and public promotions.
* **Sessions:** admins are signed out after 30 minutes idle. Every sign-out also wipes the browser's offline
  Firestore cache.

### Documentation

| Document | Read it for |
| --- | --- |
| [ADMIN_ARCHITECTURE.md](docs/admin/ADMIN_ARCHITECTURE.md) | The audit of the original storefront, why both apps move to Firebase, system design, read and write paths, the storefront integration contract |
| [FIRESTORE_DATA_MAPPING.md](docs/admin/FIRESTORE_DATA_MAPPING.md) | Every collection and field, who can read it, indexes, and how each legacy Supabase table maps to Firestore |
| [ADMIN_PERMISSIONS.md](docs/admin/ADMIN_PERMISSIONS.md) | Roles, the permission matrix, which permission each action needs, how to change roles |
| [CONTENT_PUBLISHING_WORKFLOW.md](docs/admin/CONTENT_PUBLISHING_WORKFLOW.md) | Drafts vs published content, scheduling, media, rich-text safety |
| [ADMIN_SECURITY_REVIEW.md](docs/admin/ADMIN_SECURITY_REVIEW.md) | Threat model, controls, fixed findings, **open items before launch** |
| [ADMIN_DEPLOYMENT.md](docs/admin/ADMIN_DEPLOYMENT.md) | Step-by-step production deployment, App Check, first Super Admin, operations |
| [ADMIN_TESTING_REPORT.md](docs/admin/ADMIN_TESTING_REPORT.md) | What is tested, latest results, the browser smoke test, known gaps |
| [ADMIN_IMPLEMENTATION_ROADMAP.md](docs/admin/ADMIN_IMPLEMENTATION_ROADMAP.md) | Phase status and known follow-ups |

---

## Local setup

Everything runs against the **Firebase Emulator Suite** under the demo project `demo-afterglow`. A `demo-*` project
can never reach a real Firebase project, so local work needs no Firebase account or credentials.

### Prerequisites

* **Node.js 22 or newer.** Cloud Functions run on Node 22; local development has also been tested on Node 24.
* **Java 21 or newer**, which the Firestore and Storage emulators need. Tested with Java 23. Check with
  `java -version`.
* The Firebase CLI is a dev dependency, so `npx firebase …` works without a global install. You don't need
  `firebase login` for the emulators. The CLI warns that you are "not currently authenticated"; ignore it.

### First run

```bash
npm install
npm --prefix functions install
```

`.env.development` is part of the repo and holds only emulator values. It points the SPA at the emulators (`VITE_USE_EMULATORS=true`,
project `demo-afterglow`), so no environment setup is needed. `.env.example` lists every variable the SPA reads.

Then use three terminals:

```bash
npm run emulators       # 1. builds functions/, then starts Auth, Firestore, Functions, Storage and Hosting emulators
npm run seed:emulator   # 2. once the emulators are ready: loads demo data and prints a Super Admin login
npm run dev             # 3. Vite dev server → http://localhost:5173/admin
```

Sign in at `http://localhost:5173/admin/login` with the email and password that `seed:emulator` printed.

* The password is random and changes on every seed.
* The seed refuses to run against any project that isn't `demo-*`, and only creates `@afterglow.test` accounts.

The seed loads:

* the storefront's 8 products and 4 categories, with their images;
* delivery settings;
* 6 sample orders in different statuses;
* 2 pending reviews and 1 newsletter subscriber;
* the `ROUTINE10` bundle promotion.

`npm run emulators` saves emulator data to `.emulator-data/` (git-ignored) when you stop it with Ctrl+C, and loads
it again on the next start. To start from a clean slate, delete `.emulator-data/` and seed again.

### Local ports

| Service | Port |
| --- | --- |
| Admin SPA (`npm run dev`) | 5173 (the next free port if 5173 is taken, e.g. by the storefront's dev server; Vite prints the URL) |
| Emulator UI | 4000 |
| Functions | 5001 |
| Firestore | 8080 |
| Auth | 9099 |
| Storage | 9199 |
| Hosting (serves the built `dist/`) | 5000 |

### Troubleshooting

* **"Couldn't load this — you're offline or the database is unreachable"** after many quick full-page reloads. This
  is an emulator quirk: the Firestore emulator speaks HTTP/1.1, which allows 6 connections per host. Reload once,
  or navigate inside the app. It doesn't happen in production. See
  [ADMIN_TESTING_REPORT.md §3.2](docs/admin/ADMIN_TESTING_REPORT.md#32-emulator-note-could-not-reach-cloud-firestore-backend).
* **`MetadataLookupWarning` while seeding** is harmless. The Admin SDK briefly looks for Google Cloud metadata,
  which doesn't exist on a laptop.
* **`Deploy target admin not configured for project demo-afterglow`**: `.firebaserc` must keep the
  `demo-afterglow` → `admin` hosting target mapping, which the emulators need to start Hosting. When you add a
  production project (deployment §1), add its mapping next to it; don't replace it.
* **Port already in use**: stop the old emulator (`Ctrl+C` in its terminal), or find the process holding ports
  4000, 5001, 8080, 9099 or 9199.

---

## Scripts and tests

| Script | What it does |
| --- | --- |
| `npm run dev` | Vite dev server for the admin SPA (regenerates the route tree on the fly) |
| `npm run build` | Generates routes, type-checks, and builds the SPA into `dist/` |
| `npm run preview` | Serves the production build locally |
| `npm run typecheck` | Generates routes and runs `tsc --noEmit` for the SPA, `shared/` and scripts. For functions: `npm --prefix functions run typecheck` |
| `npm run routes` | Regenerates `src/routeTree.gen.ts` from `src/routes/` (TanStack Router file routes) |
| `npm run lint` | ESLint. Includes a rule that forbids importing Firestore write APIs into the SPA |
| `npm run format` | Prettier, applied to the whole repo |
| `npm test` | Unit tests (Vitest): `shared/` domain logic and the migration mappers. No emulators needed |
| `npm run test:watch` | The same in watch mode |
| `npm run test:rules` | Starts the Firestore and Storage emulators and tests `firestore.rules` and `storage.rules` |
| `npm run test:functions` | Starts the Firestore and Auth emulators and tests the Cloud Functions (dispatcher and storefront callables) |
| `npm run test:migration` | Starts the Firestore and Storage emulators and runs the Supabase migration end to end against a fake Supabase REST API |
| `npm run emulators` | Builds `functions/`, then starts all emulators with import/export to `.emulator-data/` |
| `npm run seed:emulator` | Loads demo data into the running emulators and prints a Super Admin login (`demo-*` projects only) |
| `npm run bootstrap:admin` | Creates the **first** Super Admin in a real project and prints a one-time password-setup link (deployment §7) |
| `npm run migrate:supabase` | Copies the legacy Supabase data into Firestore. Dry run by default (see [step 8](#8-cut-over)) |

The `test:*` scripts start and stop their own emulators. Stop `npm run emulators` first, because they use the same
ports.

### Latest results

| Suite | Result |
| --- | --- |
| `npm test` | 76 passed |
| `npm run test:rules` | 20 passed |
| `npm run test:functions` | 36 passed |
| `npm run test:migration` | 15 / 15 checks passed |
| Type check, lint, functions build, production build | pass / clean |
| Browser smoke test (all admin routes, sign-in and sign-out) | pass, 0 console errors |

What each suite covers, the smoke test, the `npm audit` outcome and the known gaps are in
[ADMIN_TESTING_REPORT.md](docs/admin/ADMIN_TESTING_REPORT.md).

---

## Deployment

The full procedure is [ADMIN_DEPLOYMENT.md](docs/admin/ADMIN_DEPLOYMENT.md). In short:

1. **Create the Firebase project** on the Blaze plan, with Firestore and Storage in `asia-south1`. Enable
   Email/Password auth. Register two web apps, "Admin" and "Storefront", and put the Admin config in
   `.env.production`.
2. **Configure functions**: `functions/.env.<project>` with `RATE_LIMIT_SALT` (random, 32+ characters) and
   `ENFORCE_APP_CHECK=false` for now.
3. **Deploy**, after lint and all test suites pass: rules and indexes, then functions, then
   `npm run build` and Hosting (a dedicated site such as `admin.theafterglow.lk`).
4. **App Check**: register both apps with reCAPTCHA Enterprise. Set `ENFORCE_APP_CHECK=true` only once both apps
   send tokens.
5. **Auth hardening**: authorised domains, sign-up off, enumeration protection, password policy, and **TOTP MFA**
   for every admin.
6. **First Super Admin**: `npm run bootstrap:admin` from a trusted machine. Add everyone else from Admin → Team.
7. **Migrate the legacy data** together with the storefront switch-over
   ([Storefront migration to Firebase](#storefront-migration-to-firebase)).
8. **Smoke check** in production, then turn on backups, budget alerts and monitoring.

Items to finish before launch (App Check enforcement, MFA, `RATE_LIMIT_SALT`) are tracked in
[ADMIN_SECURITY_REVIEW.md §4](docs/admin/ADMIN_SECURITY_REVIEW.md#4-open-items-and-accepted-risks).

---

## Project layout

```
.
├── src/                       Admin SPA
│   ├── routes/                TanStack Router file routes: /admin/login and /admin/_authed/* (one folder per module)
│   ├── components/admin/      Admin UI: shell, forms, tables, rich-text editor (RichTextView), media and product pickers
│   ├── components/ui/         shadcn/ui primitives
│   └── lib/                   firebase.ts (SDK + emulators + App Check), auth.tsx (session, idle sign-out,
│                              endSession), api.ts (admin callable + error messages), data.ts (Firestore read
│                              helpers), catalog.ts, types.ts, upload.ts (image optimise + Storage upload)
├── shared/                    Domain layer shared by SPA, functions and scripts
│   ├── schemas.ts             zod schemas for every document and every function input
│   ├── permissions.ts         Roles → permissions (single source of truth)
│   ├── orders.ts              Order statuses, transitions, effects, order references
│   ├── pricing.ts             Sale prices, discounts and bundles, delivery fees
│   ├── richtext.ts, urls.ts   Rich-text whitelist sanitiser, safe-link checks
│   └── courier.ts, text.ts, media.ts   Courier CSV export, search tokens and phones, media paths
├── functions/                 Cloud Functions (Node 22, esbuild bundle in functions/lib)
│   └── src/
│       ├── index.ts           `admin` dispatcher + exports
│       ├── admin/             One handler module per domain, registered in registry.ts
│       ├── public/            Storefront callables (storefront.ts) and server-side cart pricing (cart.ts)
│       ├── scheduled/         publishScheduled
│       └── lib/               Auth context, audit, stats, rate limiter, errors
├── scripts/                   bootstrap-super-admin, seed-emulator, migrate-from-supabase, gen-routes
│   └── lib/                   Legacy (Supabase) → Firestore mappers and the storefront seed catalogue
├── tests/
│   ├── rules/                 Firestore and Storage rules tests (emulator)
│   ├── functions/             Cloud Functions integration tests (emulator)
│   └── scripts/               Migration end-to-end test with a fake Supabase API
├── docs/admin/                Architecture, data mapping, permissions, publishing, security, deployment, testing
├── firestore.rules, storage.rules, firestore.indexes.json
├── firebase.json, .firebaserc  Emulator ports, Hosting headers, the `admin` hosting target
└── .env.example, .env.development
```

---

## Storefront migration to Firebase

This section is the plan for moving the storefront (`The-After-Glow`, a TanStack Start app with SSR on Cloudflare
Workers) from Supabase onto the Firebase project this repo defines. Until it's done, changes made in the admin are
saved in Firestore but **are not visible on the live site**.

The rules for the storefront:

* **Read** public data straight from Firestore. Rules expose only published, active or approved documents.
* **Write nothing directly.** Every write goes through a callable.
* **Never compute the amount the customer pays.** Show what `quoteCart` returns and submit `placeOrder`.

The field reference is [FIRESTORE_DATA_MAPPING.md](docs/admin/FIRESTORE_DATA_MAPPING.md). The contract summary is
[ADMIN_ARCHITECTURE.md §7](docs/admin/ADMIN_ARCHITECTURE.md#7-storefront-integration-contract).

The file names below are from the storefront repo as of 2026-12-02. Steps 1–7 can be built and tested against the
emulators and a migrated copy of the data while production keeps running on Supabase. Step 8 is the switch-over.

### 1. Add the Firebase web SDK and config

1. Install the SDK in the storefront: `bun add firebase`.
2. In the Firebase console, use the **Storefront** web app (deployment §1.5). Add its config as
   `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`,
   `VITE_FIREBASE_STORAGE_BUCKET` and `VITE_FIREBASE_APP_ID`. These are public identifiers, not secrets.
3. Create `src/lib/firebase.ts`, modelled on this repo's `src/lib/firebase.ts`:
   * `initializeApp(config)`;
   * a Firestore instance;
   * `getFunctions(app, "asia-south1")`. The region matters: the callables are deployed only there.
   * With `VITE_USE_EMULATORS=true`, connect to the same emulators as the admin (Firestore `127.0.0.1:8080`,
     Functions `127.0.0.1:5001`). The storefront can then run against `npm run emulators` + `npm run seed:emulator`.
   * Auth and Storage aren't needed until there are customer accounts or review photos.
4. **SSR reads.**
   * Route loaders call `ensureQueryData` in `src/routes/__root.tsx`, `index.tsx`, `shop.tsx` and
     `product.$id.tsx`, so they run inside the Cloudflare Worker on the first request.
   * For those one-off reads, use `firebase/firestore/lite`, which is REST over `fetch` with no streaming
     connection. Confirm it in a Cloudflare preview deploy.
   * Firestore `Timestamp`s don't survive SSR dehydration. Convert them to ISO strings or milliseconds in the
     query functions.
5. **Call the callables only from the browser** (`httpsCallable`), never from a server function or loader. Rate
   limits are keyed on the caller's IP. Calls from the Worker would all share the Worker's IP, so customers would
   block each other.

App Check is added in [step 6](#6-app-check-recaptcha-enterprise), after the reads and callables work.

### 2. Products from Firestore

Replace `listProducts` and `getProduct` in `src/lib/store.functions.ts`, and the `productsQuery` / `productQuery`
options in `src/lib/catalog.ts`.

* **List:** `query(collection(db, "products"), where("status", "==", "published"))`.
  * The `where` is required: rules reject a list query that could return drafts.
  * Sort newest first in code (the catalogue is small). Alternatively add a `status ASC, createdAt DESC` index to
    `firestore.indexes.json` in this repo; none exists today.
* **One product:** `getDoc(doc(db, "products", id))`. Document IDs are the legacy product ids, so `/product/$id`
  URLs keep working.
  * Reading a draft or archived product fails with `permission-denied`. Treat that the same as a missing document
    (`notFound()`).
* Replace the `Product` type (today inferred from the Supabase select) with an explicit type based on
  `products/{id}` in the data mapping.

| Storefront today (Supabase column, where used) | Firestore field |
| --- | --- |
| `id` | Document ID (also `slug`) |
| `name`, `description`, `benefits` | Same names. There is also a new `shortDescription` |
| `price` (what the customer pays) | `salePrice ?? price` |
| `original_price` (the higher "was" price) | `price`, but only when `salePrice` is set. Show the strike-through only then (and only if `showDiscountBadge`) |
| `image` (an asset key, resolved by `imageFor()` / `images` in `catalog.ts`) | `images[0].url` and `images[0].alt` (Storage URLs; up to 12 images, index 0 is the main one). Used by `ProductCard.tsx`, `CartDrawer.tsx`, `Recommendations.tsx`, `product.$id.tsx` |
| `category` (a display name such as `"Body Care"`) | `categoryId` (`"body-care"`) + `categoryName`. The shop filter in `src/lib/shop-sort.ts` and the `?category=` links should use the id |
| `how_to_use` | `howToUse` |
| `concerns` | `skincare.skinConcerns` for skincare, `tags` for other types |
| `bestseller` | `flags.bestseller` (also `flags.featured`, `flags.newArrival`, which can drive the "New Arrivals" filter in `shop.tsx`) |
| — (new) | `origin`, `authenticity.{boughtFrom, batch, expiry}` (expiry `"MM / YYYY"`), `bestsellerRank` (1–999 or null). Optional: `""`/missing means not set |
| `in_stock` | `availability === "in_stock"` (other values: `out_of_stock`, `preorder`, `discontinued`). Display only; checkout re-checks stock |
| `counts_toward_free_delivery` (`useBag.ts`) | `countsTowardFreeDelivery` |
| `created_at` | `createdAt`, `publishedAt` (Timestamps) |
| `product_relationships` (`listProductRelationships`, `relationshipsQuery`, `src/lib/recommendations.ts`) | `related.completeRoutine`, `related.pairsWith`, `related.frequentlyBoughtTogether`, `related.similar` on each product: ordered id lists, up to 8 each. Kinds change from `complete_routine` to `completeRoutine` and so on. Drop ids that aren't in the published product list |

Products can also have `variants` (`hasVariants`). The storefront has no variant picker yet; see
[Known limits](#known-limits).

### 3. Settings, content, banners, promotions, reviews, categories and gift boxes

Each list query **must include the same filter the rules check**, or Firestore rejects it.

| Read | Replaces | Notes |
| --- | --- | --- |
| `settings/public` (one document) | `getStoreSettings` / `settingsQuery` (`store_settings`). Used in `__root.tsx`, `Header.tsx`, `Footer.tsx`, `useBag.ts`, `checkout.tsx`, `order-confirmation.tsx`, `product.$id.tsx` | Fields: `free_delivery_threshold` → `delivery.freeThreshold` (can be `null`, meaning no free delivery). `delivery_fee` → `delivery.defaultFee`, with optional `districtFees` / `cityFees` that only `quoteCart` can apply once the address is known. `delivery_estimate` → `delivery.estimatedMessage`. `whatsapp_number` → `business.whatsapp` (already digits only). `cod_enabled` → `checkout.codEnabled`. `max_quantity_per_item` → `checkout.maxQtyPerItem`. `currency` → `currency.code` / `currency.symbol`. New: `business.email`, `phone`, `address` and `social`, which stay empty until the team fills them in. Render each only when present |
| `contentPublished/homepage` | The hardcoded hero, category tiles, concerns and journal teasers in `src/routes/index.tsx` | `{ hero[], sections[] }`, schemas `heroSlide` / `homeSection` in `shared/schemas.ts` |
| `contentPublished/navigation` | The `nav` and mega-menu arrays in `Header.tsx`, and the `shop` list in `Footer.tsx` | `{ items[] }`: `label`, `href`, `parentId`, `order`, `active`, `megaMenu` |
| `contentPublished/page_*` | Nothing yet | `page_our-story`, `page_about`, `page_contact`, `page_faq`, `page_shipping`, `page_returns`, `page_privacy`, `page_terms`. Needs new storefront routes |
| `banners` with `where("status", "==", "active")` | The announcement bar in `Header.tsx` | **Also filter in code**: show only if `startAt <= now` (or null) and `now < endAt` (or null). The scheduler expires banners only every 15 minutes. Use `placement` (`announcement`, `home`, `shop`) to choose where each one shows |
| `promotionsPublic` (no filter needed) | Nothing yet | Labels for active promotions such as the routine-builder bundle. Display only, never used to compute a price |
| `reviews` with `where("productId", "==", id)` and `where("status", "==", "approved")` | Nothing yet | Sort in code, or add a `productId, status, createdAt` index. Show the average from the product's `rating { count, sum }` |
| `categories` with `where("status", "==", "active")` | `CATEGORIES` (step 5) | Sort by `displayOrder` in code (no composite index exists) |
| `giftBoxes` with `where("active", "==", true)` | Nothing yet | Offered at checkout. Send the chosen id as `giftBoxId` to `quoteCart` / `placeOrder` |
| `collections` and `journalArticles` with `where("status", "==", "published")` | Nothing yet | Optional new pages |

Cache content and settings in TanStack Query with a short stale time (about 60 s). Publishing in the admin then
appears on the site without a redeploy.

**Before the switch-over, publish the content at least once in the admin** (homepage, navigation, pages). Until
then, `contentPublished/*` documents don't exist. The storefront must also handle a missing document without
crashing.

### 4. Replace the server functions with callables

The storefront's `createServerFn` handlers in `src/lib/store.functions.ts` (`quoteCart`, `placeOrder`,
`trackOrder`, `subscribeNewsletter`) are replaced by Firebase callables with the same names. Call them from the
browser with `httpsCallable(functions, "<name>")`.

**What changes for every callable:**

* Field names are **camelCase**.
* **Rate limits throw `resource-exhausted`** (except `trackOrder`, below). They no longer return
  `{ ok: false, code: "rate_limited" }`. Show "Too many attempts. Please wait a few minutes and try again."
* **Cart problems throw `failed-precondition`** with a message ready to show to the customer, for example
  "Only 2 of Cloud Cream left.". This covers unavailable items, too little stock, the quantity cap and items with no
  variant chosen. There is **no `issues` array** any more, so `QuoteIssue` and `issueMessage()` in
  `src/lib/orders.ts` go away.
* Input errors, invalid discount codes and settings that require an email or district throw `invalid-argument`, also
  with a customer-readable message. Any other code gets a generic "Something went wrong".

| Callable | Input now | Returns now (was) |
| --- | --- | --- |
| `quoteCart` | `{ items: [{ productId, variantId: null, qty }], discountCode, city, district, giftBoxId, customerPhone }`. Everything except `items` may be `null` | `{ subtotal, discountTotal, discount, discountError, deliveryFee, freeDeliveryRemaining, giftBoxFee, total, lines: [{ productId, variantId, name, variantLabel, unitPrice, qty, lineTotal }], giftBox }`. Was snake_case with `issues`, `eligible_subtotal` and `free_delivery_threshold` |
| `placeOrder` | `{ items, discountCode, giftBoxId, giftMessage, customer: { name, phone, email }, recipient: null, shipping: { address, city, district, instructions }, customerNote, paymentMethod: "cod", idempotencyKey }`. `email` may be `""`. `district` is one of the 25 district names in `SRI_LANKA_DISTRICTS` (`shared/schemas.ts`) or `null`. `idempotencyKey` is 16–64 characters from `[A-Za-z0-9_-]` (`crypto.randomUUID()` works), and stays the same when the customer retries | `{ orderId, orderNumber, total, duplicate }`. Was `{ ok, order_reference, subtotal, delivery_fee, total }` or `{ ok: false, code }`. **`cart_changed` is gone**: on `failed-precondition`, call `quoteCart` again and show the new totals. Pass `orderNumber` and `total` to `order-confirmation.tsx` |
| `trackOrder` | `{ reference, phone }` (unchanged) | `{ found: true, order: { orderNumber, status, paymentStatus, createdAt, city, subtotal, discountTotal, deliveryFee, giftBoxFee, total, paymentMethod, courierName, trackingNumber, estimatedDeliveryDate, items: [{ name, variantLabel, qty }], history: [{ status, at }] } }` or `{ found: false, reason: "not_found" \| "rate_limited" }`. Rate limits here are a **result, not an error**, as today. Update `TrackedOrder` and `track-order.tsx` |
| `subscribeNewsletter` | `{ email, consent: true, source: "footer" \| "homepage" \| "checkout" \| "popup" }` | `{ ok: true }`, whether or not the address was already subscribed. **Consent must be explicit**: add an unticked checkbox to `Newsletter.tsx` and send `consent: true` only when it is ticked |
| `submitReview` (new) | `{ productId, rating (1–5), title, body (10–3000 characters), customerName, orderNumber, phone }`. The last two are optional | `{ id, verifiedPurchase }`. Reviews appear only after a moderator approves them, so tell the customer that |

Order statuses are the same as the storefront's `ORDER_FLOW`, except that **`refunded` is no longer a status**. A
refunded order is `returned` with `paymentStatus: "refunded"`. Update `ORDER_EXCEPTIONS` and `STATUS_LABEL` in
`src/lib/orders.ts`.

`useBag.ts` may keep its display-only delivery maths for the progress bar, fed from `settings/public`. The checkout
must show the `quoteCart` totals, and the order total is whatever `placeOrder` returns.

### 5. Remove hardcoded business values

Every value below must come from Firestore, so that the admin controls it:

* **`MAX_QTY`** (`src/lib/orders.ts`, used in `ShopContext.tsx`, `product.$id.tsx`, `cartItemsSchema` and
  `issueMessage`) → `settings/public.checkout.maxQtyPerItem`. The server enforces the same value.
* **`CATEGORIES`** (`src/lib/catalog.ts`), plus the copies hardcoded in `Header.tsx` (nav and mega menu),
  `Footer.tsx` (`shop`), the category tiles in `routes/index.tsx`, and the filter chips in `routes/shop.tsx` → the
  `categories` collection and `contentPublished/navigation`. `CONCERNS` should come from the products' skin
  concerns or the homepage content.
* **`FREE_DELIVERY_FROM` and `DELIVERY_FEE`.** The current storefront no longer defines these constants: delivery
  figures already come from `store_settings` through `src/lib/pricing.ts`. Point `pricing.ts` at
  `settings/public.delivery`, remembering `freeThreshold` can be `null`. Don't reintroduce constants as fallbacks.
  If the settings haven't loaded, show nothing rather than a guessed number.
* **Announcement copy** in `Header.tsx` ("Complimentary island-wide delivery on orders over …") → an active banner
  with `placement: "announcement"`.
* **Homepage copy and the static images** in `src/assets/` used through `images` / `imageFor()` → homepage content
  and product images. Keep local assets only for purely decorative use.

### 6. App Check (reCAPTCHA Enterprise)

1. Register the Storefront web app in App Check with reCAPTCHA Enterprise
   ([deployment §4](docs/admin/ADMIN_DEPLOYMENT.md#4-app-check)). Add the storefront domains and `localhost`.
2. Add `VITE_APPCHECK_SITE_KEY`, and initialise App Check **in the browser only**, before the first callable:

   ```ts
   if (typeof window !== "undefined" && !useEmulators && siteKey) {
     initializeAppCheck(app, { provider: new ReCaptchaEnterpriseProvider(siteKey), isTokenAutoRefreshEnabled: true });
   }
   ```

   This is the same as the admin's `src/lib/firebase.ts`. Skip it with the emulators.
3. Deploy, and watch Firebase console → App Check → Metrics until almost all callable requests are **verified**.
4. Only then set `ENFORCE_APP_CHECK=true` ([step 8](#8-cut-over)).

**SSR caveat:** reads made inside the Worker during SSR carry no App Check token. Leave App Check *enforcement* for
**Firestore** off while the storefront reads Firestore server-side. Enforcing it for the **callables**
(`ENFORCE_APP_CHECK`) is safe, because callables are only called from the browser (step 1).

If the storefront sends a Content-Security-Policy, allow the Google origins listed in
[deployment §6](docs/admin/ADMIN_DEPLOYMENT.md#6-hosting-headers-and-csp-optional-hardening).

### 7. Render rich text safely

Journal articles (`content`) and page sections (`body`) are stored as **TipTap JSON**. The server has already
sanitised them to a whitelist (`shared/richtext.ts`).

Render them with a whitelist renderer: a function that maps each allowed node and mark to a React element and
ignores everything else. `RichTextView` in this repo's `src/components/admin/rich-text.tsx` is the reference
implementation:

* nodes: paragraphs, headings h2–h4, bullet and ordered lists, blockquote, horizontal rule, hard break, image,
  product reference;
* marks: bold, italic, underline, link.

Copy the renderer, not the whole file, because that file also contains the admin editor. Keep the `isSafeHref`
check from `shared/urls.ts` on links, and turn `productRef` nodes into links to `/product/$id`.

**Never use `dangerouslySetInnerHTML`**, and don't convert to an HTML string to inject it (e.g. with TipTap's
`generateHTML`).

### 8. Cut-over

Do these in order. Commands are in [deployment §8](docs/admin/ADMIN_DEPLOYMENT.md#8-migrate-the-legacy-data-once-coordinated-with-the-storefront-switch-over).
Credentials are read only from environment variables: never put the Supabase service-role key on a command line or
in a file in either repo.

1. **Deploy this repo** to the production Firebase project (deployment §1–7), with `ENFORCE_APP_CHECK=false`.
2. **Dry run:** `npm run migrate:supabase -- --project <id>`. It prints counts and warnings and writes nothing.
   Review the warnings, especially orders that can't be mapped. The script expects the storefront checked out next
   to this repo for product images; otherwise pass `--assets-dir`.
3. **Commit:** run the same command with `--commit`. Then, in the admin:
   * check the catalogue and the delivery settings;
   * fill in the business details (the migration never invents them);
   * publish the homepage, navigation and pages (step 3);
   * create the announcement banner (step 5).
4. **Test the migrated storefront** on a preview deployment pointed at the production Firebase project:
   * browse;
   * place a COD order, then confirm and cancel it in the admin;
   * track a migrated order with its old reference and phone;
   * subscribe to the newsletter;
   * submit a review.
5. **Final re-run, just before the switch:** `--commit` again, at a quiet time. Existing documents are skipped, so
   it only adds orders and subscribers created since the last run. Run it **before the new storefront takes its
   first order**:
   * Once Firestore holds orders placed through Firebase, the script refuses to rebuild the dashboard stats.
   * `--force` would rebuild the stats without those new orders.
   * Orders placed on the old site after the final run must be entered by hand.
6. **Switch the storefront:** deploy the Firebase version to production.
7. **Enforce App Check:** after the metrics show nearly all callable traffic verified, set
   `ENFORCE_APP_CHECK=true` in `functions/.env.<project>` and redeploy the functions.
8. Run the production **smoke check** in [deployment §9](docs/admin/ADMIN_DEPLOYMENT.md#9-after-deploying-smoke-check).

### 9. Remove Supabase

After the new storefront has run cleanly for a while:

* **Code** (storefront repo):
  * delete `src/integrations/supabase/` (browser and server clients, auth attacher and middleware, cron auth,
    generated types);
  * delete `src/lib/store.server.ts`, `src/lib/orders.server.ts`, and whatever is left of
    `src/lib/store.functions.ts`;
  * remove `attachSupabaseAuth` from `functionMiddleware` in `src/start.ts`;
  * port or delete `src/lib/notifications.server.ts` (see [Known limits](#known-limits));
  * delete the database tooling: `supabase/`, `drizzle/`, `drizzle.config.ts`;
  * delete the Postgres tests in `src/test/db/`, and update `src/test/store-rules.test.ts`, which tests the
    delivery maths in `pricing.ts`.
* **Dependencies:** `@supabase/supabase-js`, `drizzle-orm`, `drizzle-kit`, `postgres`.
* **Configuration and secrets:**
  * remove `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `VITE_SUPABASE_URL`,
    `VITE_SUPABASE_PUBLISHABLE_KEY` and the storefront's own `RATE_LIMIT_SALT` from `.env` files and from the
    Cloudflare project settings;
  * rate limiting now lives in the Cloud Functions, which have their own salt.
* **Supabase project:**
  * rotate, then revoke, the service-role key;
  * take a final database backup and keep the project paused for an agreed retention period before deleting it;
  * delete the migration credentials from the machine that ran the migration.

### Known limits

* **Email notifications are a stub.** No email provider is configured, so nothing sends order confirmations, admin
  invites or new-order alerts. Addresses saved in `settings/private.notificationEmails` aren't used yet.
  * The storefront's `notifyOrderPlaced` (`src/lib/notifications.server.ts`) is not called by `placeOrder`.
  * Customers confirm through the WhatsApp link on the confirmation page (`whatsappConfirmationUrl`), as today.
  * Adding a provider (e.g. the Firebase "Trigger Email" extension) is on the
    [roadmap](docs/admin/ADMIN_IMPLEMENTATION_ROADMAP.md#known-follow-ups).
* **No variant picker on the storefront.** The admin and `placeOrder` fully support variants. But a product with
  `hasVariants` can't be bought without a `variantId`: `quoteCart` answers "Please choose an available option …".
  Don't give products variants until the storefront has a picker.
* **No customer accounts yet.** Checkout is guest COD, so `customerUid` is always `null`, and Auth sign-up should
  stay disabled (deployment §5). The rules already let a signed-in customer read their own orders, ready for when
  accounts are added.
* **No draft preview on the storefront.** The admin previews drafts in-app. A token-protected `/preview` route on
  the storefront is planned.
