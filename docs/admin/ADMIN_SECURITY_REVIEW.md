# Admin Security Review

Scope: this repository, which includes:

* the admin SPA;
* Firestore and Storage rules;
* all Cloud Functions, including the public storefront callables;
* the migration and bootstrap scripts.

Reviewed 2026-12-02. The storefront repo is out of scope until it is migrated, but its integration contract is
covered in §5.

Severity: 🔴 must fix before launch · 🟠 should fix · 🟢 informational. Status: ✅ addressed · ⚠ open (action
listed) · ℹ accepted.

---

## 1. Threat model

| Actor | Can reach | Wants to |
| --- | --- | --- |
| Anonymous internet user | Public Firestore reads, public callables, Storage public reads | Scrape customer data, place fake or underpriced orders, look up other people's orders, spam reviews and newsletter, deface content |
| Customer | Same as above | Change the price of their order, get discounts they aren't entitled to |
| Low-privilege admin (e.g. Review Moderator) | Admin SPA, `admin` callable with their own token | Escalate to other modules, change their own role, read customer PII |
| Removed or disabled admin | A still-valid ID token (up to 1 h) and maybe a logged-in browser | Keep access |
| Someone at a shared computer after an admin leaves | The browser profile | Read cached customer data |

## 2. Controls in place

### Authentication and session

| Control | Where | Status |
| --- | --- | --- |
| No hardcoded or default passwords anywhere | The bootstrap script prints a password-**reset link** and never sets a password. The emulator seed generates a random password per run, refuses any non-`demo-*` project, and uses only `@afterglow.test` accounts | ✅ |
| Accounts are created only by a Super Admin (`team.invite`) or the one-time bootstrap | `functions/src/admin/system.ts`, `scripts/bootstrap-super-admin.ts` (refuses if an active Super Admin exists) | ✅ |
| 30-minute idle sign-out | `src/lib/auth.tsx` | ✅ |
| Sign-out wipes the offline Firestore cache (IndexedDB), which holds orders and customer addresses | `endSession()` in `src/lib/auth.tsx` (added during this review) | ✅ |
| A disabled admin's open tab signs out at once (it listens to its own `adminUsers` doc) | `src/lib/auth.tsx` | ✅ |
| Multi-factor authentication | Not enabled. Firebase Auth supports TOTP/SMS MFA through Identity Platform | ⚠ 🟠 Enable TOTP MFA for all admin accounts before launch (see [ADMIN_DEPLOYMENT.md](ADMIN_DEPLOYMENT.md#5-authentication-settings)) |

### Authorisation

| Control | Where | Status |
| --- | --- | --- |
| Custom claims (`admin`, `role`, `perms`, `cv`) set only by functions | `applyRole()`. No client path writes claims or `adminUsers` | ✅ |
| Every write goes through one dispatcher that re-reads `adminUsers/{uid}`, rejects disabled users and stale claims (`role`/`claimsVersion` mismatch), and recomputes permissions **from the stored role** | `functions/src/lib/context.ts` | ✅ Tested: forged claim, disabled, stale claims, wrong role |
| Unknown actions rejected, every input validated with zod (strict lengths, enums, regexes) | `functions/src/index.ts`, `shared/schemas.ts` | ✅ |
| Publish permissions also enforced when *editing* live content (not only on the publish button) | `catalog.ts`, `content.ts` | ✅ Tested |
| Can't change your own role, disable yourself, or disable the last Super Admin | `system.ts` | ✅ Tested (own role) |
| Frontend permission checks are cosmetic only | `<Can>`, `<RequirePerm>` | ✅ By design |

### Data access (rules)

| Control | Where | Status |
| --- | --- | --- |
| Every client write denied, for every collection | `firestore.rules` (`allow write: if false` everywhere; unmatched paths denied) | ✅ Tested |
| ESLint forbids importing Firestore write APIs in the SPA, so a direct client write can't come back by accident | `eslint.config.js` (`no-restricted-imports`) | ✅ |
| Public reads limited to published / active / approved docs. Drafts, discounts, customers, orders, media metadata, audit logs, stats and rate-limit buckets are never public | `firestore.rules` | ✅ Tested |
| Customer PII (orders, customers) readable only with `orders.read` / `customers.read` | `firestore.rules` | ✅ Tested |
| `settings/private` (courier templates, notification emails) not public | `firestore.rules` | ✅ |
| Storage: uploads need `media.write`, only images (≤ 10 MB, jpeg/png/webp/avif/gif) or video (≤ 50 MB, mp4/webm), only into known folders, never overwriting; deletes only through `media.delete`, which checks usage | `storage.rules`, `system.ts` | ✅ Tested |

### Public callables (storefront)

| Control | Where | Status |
| --- | --- | --- |
| Prices, discounts, delivery fees and totals computed **only on the server** from Firestore. Client-sent prices are ignored | `functions/src/public/cart.ts`, `shared/pricing.ts` | ✅ Tested |
| Stock decremented in the same transaction as order creation, so concurrent orders can't oversell | `storefront.ts` | ✅ Tested (concurrency) |
| Idempotency key: a double-submitted checkout returns the original order | `orderRequests` | ✅ Tested |
| Discount usage and per-customer limits enforced in the transaction | `storefront.ts` | ✅ Tested |
| Only published, available products can be ordered; per-item quantity capped by `settings.checkout.maxQtyPerItem` | `cart.ts` | ✅ Tested |
| Rate limits per hashed client IP: order 5 / 10 min, tracking 10 / 15 min, newsletter 5 / h, reviews 5 / h, quotes 120 / 10 min. Limits fail closed | `functions/src/lib/ratelimit.ts` | ✅ Tested |
| The rate limiter keys on the **last** `X-Forwarded-For` entry (appended by Google's front end), so a client can't spoof its address by sending the header itself | `clientKey()` | ✅ Tested |
| Raw IPs never stored: buckets are `sha256(salt:ip)`, and a TTL deletes them | `rateLimits`, `firestore.indexes.json` | ✅ Tested |
| `trackOrder` needs reference **and** phone, returns an identical answer for wrong phone and unknown reference, is limited per reference across all callers, and never returns name, address or email | `storefront.ts` | ✅ Tested |
| `verifiedPurchase` on reviews computed server-side (reference + phone must match a delivered order with that product); reviews start `pending` | `storefront.ts` | ✅ Tested |
| Newsletter needs explicit consent (`consent: true`); orders never subscribe anyone; admins can unsubscribe but not subscribe | `storefront.ts`, `marketing.ts` | ✅ Tested |
| Unexpected errors return a generic message; details go only to Cloud Logging | `functions/src/index.ts` | ✅ |
| App Check | Enforced when `ENFORCE_APP_CHECK=true` | ⚠ 🔴 Must be `true` in production `functions/.env.<project>` **after** the storefront sends App Check tokens. See deployment §4 |

### Content injection

| Control | Where | Status |
| --- | --- | --- |
| Rich text stored as TipTap JSON, whitelisted (nodes, marks, heading levels, max size and depth), sanitised on save **and** publish | `shared/richtext.ts` | ✅ Tested |
| Links: only site paths, `#`, `https:`, `mailto:`, `tel:`. Rejects `javascript:`, `data:`, `vbscript:`, protocol-relative and control-character tricks | `shared/urls.ts` | ✅ Tested |
| No `dangerouslySetInnerHTML` anywhere in the SPA | grep | ✅ |
| CSV exports neutralise spreadsheet formula injection: cells starting with `=`, `@`, tab or CR, or with `+`/`-` followed by a non-digit. `+94…` phone numbers stay usable | `shared/courier.ts` | ✅ Tested |

### Audit and privacy

| Control | Where | Status |
| --- | --- | --- |
| Every admin change produces an audit entry (who, role, action, target, field-level changes). Scheduled changes are logged as `system` | `functions/src/lib/audit.ts` | ✅ Tested |
| Audit log readable only with `audit.read`. No code path edits or deletes entries | rules + no such action | ✅ |
| Audit entries never contain customer PII (order numbers and IDs only) | `audit.ts` callers | ✅ |
| Migration and bootstrap read the Supabase service key and Firebase credentials **only from environment variables**. They never print them or take them on the command line | `scripts/*.ts` | ✅ |
| `functions/.env.*` (holds `RATE_LIMIT_SALT`) and root `.env*` files are git-ignored, except the examples | `.gitignore`, `functions/.gitignore` | ✅ |

### Hosting

| Control | Where | Status |
| --- | --- | --- |
| `X-Frame-Options: DENY`, `nosniff`, strict referrer policy, Permissions-Policy, HSTS | `firebase.json` | ✅ |
| Content-Security-Policy | Not set: Firebase Auth, App Check (reCAPTCHA) and Storage need several Google origins, and a wrong CSP breaks sign-in | ⚠ 🟢 Add a CSP once the production origins are known, and test it on a preview channel first (suggested starting point in deployment §6) |
| Admin served from its own host (e.g. `admin.theafterglow.lk`), separate from the storefront | Hosting target `admin` | ✅ |

## 3. Findings fixed during this work

| # | Finding | Severity | Fix |
| --- | --- | --- | --- |
| 1 | `functions/.gitignore` ignored `lib`, which also matched **`functions/src/lib/`** (auth context, audit, rate limiter). A fresh clone would build without them | 🔴 | Now ignores `/lib` only |
| 2 | Signing out left orders and customer addresses in the browser's offline Firestore cache | 🟠 | `endSession()` terminates Firestore and clears IndexedDB on every sign-out (manual, idle, disabled) |
| 3 | An editor without publish rights could change a live product, article or banner by editing it in place | 🟠 | Handlers require the publish permission when the target is already live |
| 4 | Public callables had no abuse limits | 🟠 | Firestore sliding-window rate limiter, hashed IPs, TTL cleanup |
| 5 | New order numbers were derived from the document ID, in a different format from the references customers already hold | 🟢 | Random `AG-XXXXXXXX` in the storefront's Crockford alphabet (~1.1 × 10¹² possibilities), with an in-transaction uniqueness check. Legacy references are kept as they are |
| 6 | Dashboard day buckets used UTC, so orders after 18:30 Sri Lanka time were counted on the previous day | 🟢 | `businessDay()` uses Asia/Colombo |
| 7 | Signing out froze the tab in a redirect loop (`/admin/login?redirect=/admin/login?…`), so the cache wipe from #2 and the reload never finished. Found by the browser smoke test | 🟠 | `_authed.tsx` navigates once per sign-out; the login page rejects redirects to itself. See [ADMIN_TESTING_REPORT.md §3.1](ADMIN_TESTING_REPORT.md#31-bug-found-and-fixed-by-this-run) |

## 4. Open items and accepted risks

| # | Item | Severity | Action |
| --- | --- | --- | --- |
| A | App Check not yet enforced | 🔴 | Set `ENFORCE_APP_CHECK=true` once the storefront sends App Check tokens (README storefront step 6). Until then the rate limits are the main abuse protection |
| B | No MFA for admins | 🟠 | Enable TOTP MFA in Identity Platform and require it for all team members |
| C | `RATE_LIMIT_SALT` falls back to a project-derived value if unset | 🟠 | Set a random 32+ character value in `functions/.env.<project>`. Without it, hashed IPs are only as private as the project ID |
| D | `npm audit` reports 4 "high" advisories, all for `@grpc/grpc-js@1.9.16` via `firebase` → `@firebase/firestore` | ℹ | Not exploitable here. Both advisories concern gRPC *servers*, and the web SDK uses WebChannel in browsers; grpc-js never ships in the admin bundle. The suggested `npm audit fix --force` would *downgrade* `firebase` to v9. Re-check on the next `firebase` release. `functions/` has 0 advisories |
| E | Team-invite and password links are returned to the Super Admin to pass on, because no email provider is configured | 🟢 | Treat them as passwords: send privately and don't post in group chats. They are short-lived and single-use. Configure email delivery later (roadmap) |
| F | `placeOrder` is callable without sign-in (guest COD checkout is a business requirement) | ℹ | Mitigated by rate limits, server pricing, stock transactions, COD confirmation calls, and App Check once enforced |
| G | Customer PII is visible to Order Managers and Admins | ℹ | Needed to deliver orders. Access is permission-gated, and order exports are audited |
| H | Product list loads up to 500 products client-side | ℹ | A performance limit, not a security one. Product docs contain no secrets |

## 5. Requirements for the storefront (when migrated)

* Never hold a service-account key or any admin credential. It needs only the public web config, plus App Check.
* Never compute the payable total. Show `quoteCart`, submit `placeOrder`, and display the totals it returns.
* Render rich text with a whitelist renderer, never as HTML strings.
* Treat `resource-exhausted` from callables as "too many attempts, try again later".
* Don't log or store order-tracking phone numbers client-side.

## 6. How to re-verify

```bash
npm run lint            # includes the no-client-writes import rule
npm test                # domain logic: pricing, transitions, sanitiser, URL safety, CSV injection, permissions
npm run test:rules      # Firestore + Storage rules against the emulator
npm run test:functions  # dispatcher authz, order integrity, rate limits, tracking privacy, publishing rules
npm audit --omit=dev
```
