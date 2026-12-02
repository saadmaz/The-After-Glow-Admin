# Admin Testing Report

What was tested in this repository, how, and what is still untested. Last full run: **2026-12-02**, on Windows 11
with Node 24, Java 23 and firebase-tools 15 (emulators project `demo-afterglow`).

The commands are listed in the [README](../../README.md#scripts-and-tests). How to re-run the security-relevant
checks is in [ADMIN_SECURITY_REVIEW.md §6](ADMIN_SECURITY_REVIEW.md#6-how-to-re-verify).

---

## 1. Results

| Check | Command | Result |
| --- | --- | --- |
| Type check (SPA, `shared/`, scripts, and `functions/`) | `npm run typecheck`, `npm --prefix functions run typecheck` | ✅ pass |
| Lint, including the "no client Firestore writes" import rule | `npm run lint` | ✅ clean |
| Unit tests | `npm test` | ✅ **76** passed (`shared/domain.test.ts`, `scripts/lib/legacy.test.ts`) |
| Firestore and Storage rules | `npm run test:rules` | ✅ **20** passed (13 Firestore, 7 Storage) |
| Cloud Functions integration | `npm run test:functions` | ✅ **36** passed |
| Migration end to end | `npm run test:migration` | ✅ **15 / 15** checks PASS |
| Functions bundle | `npm --prefix functions run build` | ✅ ok |
| Production build | `npm run build` | ✅ ok. Largest chunk: `firebase`, 720 kB (215 kB gzip), cached long-term |
| Browser smoke test (headless Chrome) | see §3 | ✅ 37 page visits, 0 console or page errors, sign-out verified |
| Dependency audit | `npm audit --omit=dev` | ⚠ root: 4 "high" (accepted, see §4). `functions/`: 0 |

These checks were re-run after the last code changes: the `endSession()` cache wipe and the sign-out redirect fix
in §3.1.

---

## 2. What each suite covers

### 2.1 Unit tests: `npm test` (Vitest, no emulators)

**`shared/domain.test.ts`**: the pure domain layer that the SPA, the functions and the migration share.

| Area | Covered |
| --- | --- |
| Permissions | Super Admin has every permission. Only Super Admins manage the team and settings. Least privilege for specialist roles. Custom claims stay under Firebase's 1000-byte limit. Missing claims grant nothing |
| Order state machine | The happy path; no skipping steps or reviving terminal states; every status has transitions. Effects: delivery books revenue and marks COD paid, cancellation restocks without revenue, a return after delivery reverses revenue and refunds |
| Order references | Legacy uuid-based references are reproduced. New references use the storefront's Crockford alphabet (no I, L, O, U) and round-trip its normaliser. Customer typing is normalised |
| Delivery fee | Matches today's storefront (free from LKR 15,000, otherwise LKR 400). City overrides district overrides default. A null threshold is never free. Excluded items (gift sets) don't unlock free delivery. Remaining-to-free amount |
| Discounts | Percentage and capped fixed amounts. Dates, limits and minimum order. Eligible lines only. The routine builder's 10% bundle needs enough distinct items. The quote applies the single best discount. Failure reasons. Sale prices apply only when lower |
| Rich text | Unknown nodes and script-like links are dropped. Safe links, images and product references are kept. Garbage input becomes an empty document |
| Link safety | `https:`-only images. The navigation schema rejects `javascript:` and similar |
| CSV exports | Spreadsheet formulas are neutralised while `+94…` phone numbers survive. Commas and newlines are quoted. Courier sheet from a template |
| Text helpers | Slugs, Sri Lankan phone normalisation, search tokens for prefixes, phones and order numbers |
| Media references | Storage paths from download URLs. Paths collected from nested documents (used for safe deletion) |
| Input schemas | A valid product passes. A product can't recommend itself. Sale price above the regular price, fractional rupees, negative stock and discounts over 100% are rejected. Orders never accept client prices |

**`scripts/lib/legacy.test.ts`**: the Supabase → Firestore mappers used by the migration.

* Products: legacy `original_price` (the higher "was" price) → `price` + `salePrice`; stock tracking only where the
  legacy row had a count; recommendations kept in position order by kind; output accepted by the admin product
  schema on the next save; the four storefront categories in storefront order.
* Settings: `store_settings` mapped, business details never invented, details already entered in the admin kept.
* Orders: statuses mapped (legacy `pending` and `refunded`); the customer-facing reference kept, with history events
  built; the oldest orders fall back to the `items` jsonb and the uuid-based reference; dashboard stats rebuilt with
  revenue on the delivery day, reversed on return; guest customers aggregated by phone, with spend counting
  delivered orders only.
* Newsletter: consent source and time kept, unsubscribes respected.

### 2.2 Rules tests: `npm run test:rules` (Firestore + Storage emulators)

Files: `tests/rules/firestore.test.ts` and `tests/rules/storage.test.ts`. They run the real `firestore.rules` and
`storage.rules` against signed-in test users with different custom claims.

| Actor | Verified |
| --- | --- |
| Public visitor | Can read the published catalogue, `settings/public` and published content. Can't see drafts, unapproved reviews or inactive content. Can't read private business data. Can't write anything |
| Signed-in customer | Reads only their own orders. Can't escalate by writing `adminUsers` or editing orders. A forged `admin` claim without `perms` grants nothing |
| Super Admin | Reads everything but still can't write directly (writes only go through functions) |
| Admin | Can't read other team members' records |
| Content Manager | Content and catalogue only |
| Order Manager | Orders, customers and courier templates. No content drafts or marketing |
| Inventory Manager | Stock, but not orders or customers |
| Review Moderator | Reviews only |
| Storage | Anyone reads site assets; nothing outside the asset folders is readable. Visitors, customers and roles without `media.write` can't upload. Admins with `media.write` can upload images to known folders. Non-image types, unknown folders, oversized files and overwrites are rejected. Clients can never delete (only the `media.delete` action can, after a usage check) |

### 2.3 Cloud Functions tests: `npm run test:functions` (Firestore + Auth emulators)

File: `tests/functions/functions.test.ts`. It calls the real handlers (dispatcher and storefront callables) against
the emulators.

| Group | Verified |
| --- | --- |
| `placeOrder` (9) | Prices on the server, takes stock, records the customer, stats and history. Refuses to oversell and leaves stock untouched. Never sells drafts. Concurrent checkouts can't take the same last units. Idempotent for retried submissions. Discount codes and per-customer limits checked server-side. Per-item quantity limit from settings. Gift sets excluded from free delivery still pay the fee. Free-delivery threshold read from settings |
| Abuse limits and tracking (3) | 5 order attempts per 10 minutes per caller, keyed on the proxy-appended IP (a client-sent `X-Forwarded-For` can't spoof it). Tracking by reference + phone tolerates how customers type them. A wrong phone and an unknown reference get the same answer, and guessing is rate-limited |
| Dispatcher authz (9) | Rejects unauthenticated callers and customers; forged admin claims with no `adminUsers` record; disabled admins, immediately, even with a valid token; stale claims after a role change. Enforces role permissions. Validates input and rejects unknown actions. Creates products as drafts with opening stock and an audit entry. Won't publish a product with no images. A Super Admin can't change their own role |
| Order status (5) | Valid transitions only. Cancelling needs a reason, restocks and logs history. Delivery marks COD paid and books revenue, and a later return reverses it. Logging a confirmation attempt doesn't confirm the order. Courier CSV export, refused for roles without `orders.export` |
| Delivery details (1) | Courier, tracking and ETA saved with history and audit. Bad input and other roles rejected |
| Inventory (2) | No negative stock. Concurrent adjustments stay consistent |
| Content (3) | Drafts don't touch the published homepage until publish. Page rich text sanitised before saving. The scheduler publishes due articles and expires ended banners |
| Newsletter and reviews (3) | Subscribes only with explicit consent. Placing an order never subscribes the customer. Reviews start `pending` and are verified only against a delivered order |
| Team (1) | Invites set claims from the server and return a setup link |

### 2.4 Migration end-to-end test: `npm run test:migration` (Firestore + Storage emulators)

File: `tests/scripts/migrate-e2e.ts`. It starts a fake Supabase PostgREST server with legacy-shaped rows, runs
`scripts/migrate-from-supabase.ts` against it (dry run, then `--commit`, then a second `--commit`), and checks the
Firestore result:

1. The dry run writes nothing.
2. Product `price` / `salePrice` mapped from the legacy prices.
3. The product image is uploaded to Storage and referenced.
4. Recommendations (`related.completeRoutine`) in order.
5. Four categories created.
6. Settings: free-delivery threshold, WhatsApp digits, max quantity per item.
7. The oldest order keeps a uuid-based reference and is built from the `items` jsonb.
8. A delivered order keeps its reference, courier and tracking number, and is marked paid.
9. `refunded` becomes `returned` with a refunded payment, and a deleted product is kept as a line.
10. History events (6 for the sample order) are not duplicated on re-run.
11. The customer is merged by phone, with spend counting delivered orders only.
12. Stats: revenue on the delivery day, reversed on the return day, cancellations counted.
13. Newsletter statuses.
14. A re-run doesn't duplicate media records.
15. The service key is sent on every request to Supabase.

---

## 3. Browser smoke test

Not part of `npm` scripts. It is a manual check, run with puppeteer-core 24.10.0 driving the locally installed
Chrome in headless mode, against `npm run emulators` + `npm run seed:emulator` + `npm run dev`. The script lived in
a temporary folder outside the repo.

Steps and results (2026-12-02):

1. **Sign in** as the seeded Super Admin → redirected to `/admin`. The dashboard shows revenue of **LKR 19,260**
   (seeded orders, including the ROUTINE10 bundle). The earlier run, before `endSession()`, also confirmed that the
   order pipeline counts, low-stock alerts and activity log render.
2. **Every static admin route** (22): dashboard, orders, customers, products, new product, categories, collections,
   inventory, media, homepage, website content, journal, new article, reviews, promotions, new promotion, gift
   boxes, newsletter, activity log, team, settings, delivery settings.
3. **Dynamic routes**, opened from the first item of each list: an order, a customer, a product editor, a content
   page (`page_our-story`) and a promotion (`ROUTINE10`). The seed has no collections or journal articles, so the
   collection and article editors weren't opened with existing data. Their "new" forms were.
4. **Sign out** through the header's **Account menu → Sign out** → lands on `/admin/login`.
5. **Visiting `/admin/orders` after sign-out** → redirected to `/admin/login?redirect=%2Fadmin%2Forders`.

Totals: 37 page visits, **0 console errors, 0 page errors**.

### 3.1 Bug found and fixed by this run

The first run froze the tab on sign-out ("Maximum update depth exceeded"). This happened before
`window.location.assign` and before the Firestore cache wipe could finish.

* **Cause:** while the router was moving to `/admin/login`, the old `_authed` layout rendered again with the new
  location. Its `<Navigate search={{ redirect: href }}>` re-fired with `redirect=/admin/login?redirect=…`. The login
  page accepted any redirect starting with `/admin`, so the URL nested without end.
* **Fix:**
  * `src/routes/admin/_authed.tsx` navigates once per sign-out and remembers the page the admin was on.
  * `src/routes/admin/login.tsx` no longer accepts a redirect back to `/admin/login`.
* After the fix, sign-out reaches the login page in about 150 ms. Then `endSession()` reloads the page.

### 3.2 Emulator note: "Could not reach Cloud Firestore backend"

During many rapid **full-page** reloads (`page.goto` for every route), one page (`/admin/settings`) showed
"Couldn't load this — you're offline or the database is unreachable". The console logged
`Could not reach Cloud Firestore backend`.

* **Why:** the Firestore emulator serves over plain HTTP/1.1. Browsers allow only 6 connections per host on
  HTTP/1.1, and each reload leaves Firestore's streaming connections draining for a moment.
* **Re-checked:** the same page loaded cleanly in a fresh session.
* **Production is not affected:** Firestore serves over HTTP/2. Normal in-app (client-side) navigation also keeps
  one connection and takes about 0.6 s per page.
* **If you hit it locally:** reload once, or navigate inside the app instead of reloading.

### 3.3 Not observable in the emulator

The emulator build uses Firestore's memory cache (`src/lib/firebase.ts`), so there is no IndexedDB cache for the
smoke test to inspect. The IndexedDB wipe in `endSession()` runs only in production builds, and it was checked by
code review only.

---

## 4. Dependency audit

`npm audit --omit=dev`:

* **Root: 4 "high" advisories**, all for `@grpc/grpc-js@1.9.16`, pulled in by `firebase` → `@firebase/firestore`.
  * **Accepted.** grpc-js is the Node transport. In the browser, the Firestore SDK uses WebChannel, and grpc-js is
    never in the admin bundle.
  * The suggested `npm audit fix --force` would *downgrade* `firebase` to v9.
  * Re-check on the next `firebase` release. Tracked as item D in
    [ADMIN_SECURITY_REVIEW.md §4](ADMIN_SECURITY_REVIEW.md#4-open-items-and-accepted-risks).
* **`functions/`: 0 advisories.**

---

## 5. Gaps: what is not tested

| Gap | Risk | Suggested next step |
| --- | --- | --- |
| No automated UI component tests (forms, tables, editors). The SPA is covered only by type checking, lint and the manual smoke test | UI regressions are caught late | Add Testing Library tests for the product form, order detail actions and homepage editor (`@testing-library/react` and `jsdom` are already dev dependencies) |
| The smoke test is not automated or run in CI | Regressions like the sign-out loop in §3.1 slip through | Turn it into a Playwright or puppeteer suite run against the emulators |
| No load or performance test | Unknown behaviour under a traffic spike (rate-limiter contention on `rateLimits` docs, transaction retries on hot product docs during a sale) | Load-test `quoteCart` / `placeOrder` against a staging project before a big campaign |
| App Check not tested end to end | Enforcement is off in every test (the emulators don't issue App Check tokens) | Test on staging with real reCAPTCHA Enterprise keys before `ENFORCE_APP_CHECK=true` (deployment §4) |
| MFA not tested | Not enabled yet (security review item B) | Enrol a test admin in TOTP on staging and confirm sign-in and re-authentication |
| Real courier upload formats unverified | Courier CSV templates follow common columns but haven't been uploaded to the couriers' portals | Export a sheet per courier and upload it to each portal once (deployment §9, step 3) |
| Storefront not migrated | Nothing customer-facing reads Firestore yet. The callables are tested only through the test harness, not from the real storefront | Do the [storefront migration](../../README.md#storefront-migration-to-firebase), then repeat the smoke check in deployment §9 with a real COD order |
| Migration only tested against a fake PostgREST | Real production data may contain shapes the fixtures don't | Run the dry run against production Supabase and review its warnings before `--commit` |
