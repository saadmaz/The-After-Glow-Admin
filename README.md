# The After Glow Admin Portal

The admin portal and CMS for **The After Glow**, a Sri Lankan skincare and fragrance store. Staff use it to manage
the catalogue, orders (cash on delivery), inventory, homepage and website content, journal, promotions, reviews,
newsletter, team and settings.

This repository also **owns the Firebase project's data layer** and runs the admin backend:

* Firestore rules and indexes;
* every admin write (`functions/src/admin/*`), executed by a **Cloudflare Worker** so the project can stay on the
  free Firebase (Spark) plan (see [Running on Cloudflare](#running-on-cloudflare-free-plan));
* media storage in **Cloudflare R2**.

The customer storefront lives in a separate repository, `The-After-Glow`, and reads and writes the same Firestore
project.

**Contents**

* [Overview](#overview)
* [Local setup](#local-setup)
* [Scripts and tests](#scripts-and-tests)
* [Deployment](#deployment)
* [Project layout](#project-layout)
* [Running on Cloudflare (free plan)](#running-on-cloudflare-free-plan)
* [Storefront cards: images and copy](#storefront-cards-images-and-copy)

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
| [FIRESTORE_DATA_MAPPING.md](docs/admin/FIRESTORE_DATA_MAPPING.md) | Every collection and field, who can read it, and indexes |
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

Then use two terminals:

```bash
npm run emulators       # 1. builds functions/, then starts Auth, Firestore, Functions, Storage and Hosting emulators
npm run dev             # 2. Vite dev server → http://localhost:5173/admin
```

Create a local Super Admin with `npm run bootstrap:admin -- --project demo-afterglow --email you@example.com`
(with `FIREBASE_AUTH_EMULATOR_HOST` and `FIRESTORE_EMULATOR_HOST` set), then add products from the admin.

The SPA calls `/api/admin`, which is served by the Cloudflare Worker. In plain `npm run dev` there is no Worker,
so to test writes locally build the SPA and run `npx wrangler dev` (it needs the secrets from
[Running on Cloudflare](#running-on-cloudflare-free-plan)), or test the actions with `npm run test:worker`.

`npm run emulators` saves emulator data to `.emulator-data/` (git-ignored) when you stop it with Ctrl+C, and loads
it again on the next start. To start from a clean slate, delete `.emulator-data/`.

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

* **"Couldn't load this: you're offline or the database is unreachable"** after many quick full-page reloads. This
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
* **`npm test` fails on every file with "Cannot read properties of undefined (reading 'config')"** (Windows). The
  terminal's working directory has a lowercase drive letter (`c:\…`, as VS Code opens it), so Vitest loads its
  runner twice. `cd` into the repo with an uppercase drive letter (`C:\…`) and run it again.

---

## Scripts and tests

| Script | What it does |
| --- | --- |
| `npm run dev` | Vite dev server for the admin SPA (regenerates the route tree on the fly) |
| `npm run build` | Generates routes and builds the SPA into `dist/` (run `npm run typecheck` separately) |
| `npm run preview` | Serves the production build locally |
| `npm run typecheck` | Generates routes and runs `tsc --noEmit` for the SPA, `shared/` and scripts. For functions: `npm --prefix functions run typecheck` |
| `npm run routes` | Regenerates `src/routeTree.gen.ts` from `src/routes/` (TanStack Router file routes) |
| `npm run lint` | ESLint. Includes a rule that forbids importing Firestore write APIs into the SPA |
| `npm run format` | Prettier, applied to the whole repo |
| `npm test` | Unit tests (Vitest): `shared/` domain logic. No emulators needed |
| `npm run test:watch` | The same in watch mode |
| `npm run test:rules` | Starts the Firestore and Storage emulators and tests `firestore.rules` and `storage.rules` |
| `npm run test:functions` | Starts the Firestore and Auth emulators and tests the Cloud Functions (dispatcher and storefront callables) |
| `npm run test:worker` | Starts the Firestore and Auth emulators and tests the admin actions running on the Worker's REST stand-ins |
| `npm run emulators` | Builds `functions/`, then starts all emulators with import/export to `.emulator-data/` |
| `npm run bootstrap:admin` | Creates the **first** Super Admin in a real project and prints a one-time password-setup link (deployment §7) |

The `test:*` scripts start and stop their own emulators. Stop `npm run emulators` first, because they use the same
ports.

### Latest results

| Suite | Result |
| --- | --- |
| `npm test` | 76 passed |
| `npm run test:rules` | 20 passed |
| `npm run test:functions` | 36 passed |
| `npm run test:worker` | 7 passed |
| Type check, lint, functions build, production build | pass / clean |
| Browser smoke test (all admin routes, sign-in and sign-out) | pass, 0 console errors |

What each suite covers, the smoke test, the `npm audit` outcome and the known gaps are in
[ADMIN_TESTING_REPORT.md](docs/admin/ADMIN_TESTING_REPORT.md).

---

## Deployment

Production runs entirely on **Cloudflare + the free Firebase (Spark) plan**:

* `the-after-glow-admin` Worker: the admin SPA, `/api/admin` (all writes), `/api/upload` and `/media/*` (R2), and a
  15-minute cron for scheduled publishing. Domain: `admin.theafterglow.lk`.
* `the-after-glow` Worker (storefront repository). Domain: `theafterglow.lk`.
* Firebase: Firestore (`asia-south1`) and Authentication only. No Cloud Functions, no Storage, no billing.

```bash
npm ci
npm run build                                  # reads .env.production (git-ignored; public Firebase web config)
npx wrangler deploy                            # SPA + Worker + R2 binding + cron
npx wrangler secret put FIREBASE_SERVICE_ACCOUNT   # service-account JSON or base64
npx wrangler secret put FIREBASE_PROJECT_ID
npx firebase deploy --only firestore:rules,firestore:indexes --project <id>   # TTL policy needs billing; omit it
npm run bootstrap:admin -- --project <id> --email you@example.com --name "Your Name"   # first Super Admin, once
```

`.env.production` needs `VITE_FIREBASE_API_KEY`, `_AUTH_DOMAIN`, `_PROJECT_ID`, `_STORAGE_BUCKET`, `_APP_ID` and
`VITE_STOREFRONT_URL`. Add both domains (and any `workers.dev` URL you use) under Firebase Authentication →
Authorized domains, and turn off public sign-up. Items to finish before launch (MFA, backups, App Check) are in
[ADMIN_SECURITY_REVIEW.md §4](docs/admin/ADMIN_SECURITY_REVIEW.md#4-open-items-and-accepted-risks). The original
Cloud Functions procedure for the paid plan is [ADMIN_DEPLOYMENT.md](docs/admin/ADMIN_DEPLOYMENT.md).

---

## Project layout

```
.
├── src/                       Admin SPA
│   ├── routes/                TanStack Router file routes: /admin/login and /admin/_authed/* (one folder per module)
│   ├── components/admin/      Admin UI: shell, forms, tables, rich-text editor (RichTextView), media and product pickers
│   ├── components/ui/         shadcn/ui primitives
│   └── lib/                   firebase.ts (SDK + emulators + App Check), auth.tsx (session, idle sign-out,
│                              endSession), api.ts (calls /api/admin + error messages), data.ts (Firestore read
│                              helpers), catalog.ts, types.ts, upload.ts (image optimise + R2 upload)
├── shared/                    Domain layer shared by SPA, functions and scripts
│   ├── schemas.ts             zod schemas for every document and every function input
│   ├── permissions.ts         Roles → permissions (single source of truth)
│   ├── orders.ts              Order statuses, transitions, effects, order references
│   ├── pricing.ts             Sale prices, discounts and bundles, delivery fees
│   ├── richtext.ts, urls.ts   Rich-text whitelist sanitiser, safe-link checks
│   └── courier.ts, text.ts, media.ts   Courier CSV export, search tokens and phones, media paths
├── worker/                    Cloudflare Worker: index.ts (/api/admin, /api/upload, /media, cron), handler.ts,
│   └── shims/                 REST stand-ins for firebase-admin (Firestore, Auth) and R2 storage
├── functions/                 Admin action code (also deployable as Cloud Functions on the paid plan)
│   └── src/
│       ├── index.ts           `admin` dispatcher + exports
│       ├── admin/             One handler module per domain, registered in registry.ts
│       ├── public/            Storefront callables (storefront.ts) and server-side cart pricing (cart.ts)
│       ├── scheduled/         publishScheduled
│       └── lib/               Auth context, audit, stats, rate limiter, errors
├── scripts/                   bootstrap-super-admin, gen-routes
├── tests/
│   ├── rules/                 Firestore and Storage rules tests (emulator)
│   ├── functions/             Cloud Functions integration tests (emulator)
│   └── worker/                Admin actions on the Worker stand-ins (emulator)
├── docs/admin/                Architecture, data mapping, permissions, publishing, security, deployment, testing
├── firestore.rules, storage.rules, firestore.indexes.json
├── wrangler.jsonc             Worker config: assets, R2 binding, cron, firebase-admin aliases
├── firebase.json, .firebaserc  Emulator ports and Firebase Hosting config (unused in production)
└── .env.example, .env.development
```

---

## Running on Cloudflare (free plan)

Cloud Functions and Firebase Storage need the paid Blaze plan, so the admin backend runs in the same Worker that
serves the SPA ([details](docs/admin/CLOUDFLARE_FREE_PLAN.md)):

* `POST /api/admin` verifies the caller's Firebase ID token and runs the action code in `functions/src/admin`
  unchanged. `wrangler.jsonc` aliases `firebase-admin/*` and `firebase-functions/*` to REST stand-ins in
  `worker/shims/`, authenticated with the service account.
* `POST /api/upload` stores images and video in the R2 bucket `after-glow-media` (binding `MEDIA`); `GET /media/*`
  serves them publicly with long-lived caching. New URLs use `MEDIA_PUBLIC_BASE` (`https://admin.theafterglow.lk`).
* A cron trigger runs the publication schedule every 15 minutes.
* Firestore rules still deny every client write, so `/api/admin` is the only write path.

Not available on the free plan: the Firestore TTL policy on `rateLimits` (delete old documents occasionally).
The storefront callables in `functions/src/public` are unused: the storefront Worker serves checkout itself.

Keep `functions/` and `worker/shims/` in step: if an action starts using a Firestore feature the stand-in doesn't
implement, `npm run test:worker` is where it shows up.

---

## Storefront cards: images and copy

The storefront shows Best sellers, Shop by category and the homepage product grids ("Just landed", offers,
collections) as one card design: a 6:7 portrait panel with a large lowercase word at the top left, a small tag at
the top right and details along the bottom. On hover the details fade and a white "Shop {name}" pill appears. The
data model is unchanged; this is how existing fields are used. The admin's field hints say the same, and the
homepage editor's preview approximates the card.

| Field | How the card uses it | What to upload or write |
| --- | --- | --- |
| Product `images[0]` | Shown whole (uncropped) on a white card | The product on a plain white or light background |
| Product `images[1]` | Fades in to fill the whole card on hover (homepage cards) | A lifestyle or close-up shot |
| Product `shortDescription` | Only the first line shows on homepage cards | Put the key point in the first ~50 characters |
| Product category name | The big word on product cards (homepage grids leave it out) | Set on the category; see below |
| Best sellers section `image` | The tile before the best-seller cards, under a dark fade with "loved on repeat" in white; empty keeps the built-in photo | Portrait, at least 800 × 1000 px, subject in the upper half |
| Category `name` | Set large at the top of the category card, in white or dark ink (`cardText`) | One or two short words |
| Category `cardText` | "Card text" in the category form: white text over a soft dark wash, or dark text over a soft white wash, on the category's image (default white; without an image the card uses the shop's art with dark text) | Dark for pale or white-background photos, white for darker ones |
| Category `image` (else `banner`) | Fills the whole 6:7 card under a soft dark wash (white text) or a soft white wash (dark text), per `cardText` | Portrait 6:7, calm at the top, subject centred |
| Category `description` | The first two lines show at the bottom, with up to two subcategory names | Lead with the most useful line |

Layout notes for the homepage editor:

* **Shop by category:** four cards across on desktop.
* **Best sellers:** three cards show beside the image tile on desktop, so add at least four to give shoppers something to swipe to. The section's Tile image replaces the tile's built-in photo.
* **Collection sections:** a grid of product cards, up to six across on wide screens.

## Known limits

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
