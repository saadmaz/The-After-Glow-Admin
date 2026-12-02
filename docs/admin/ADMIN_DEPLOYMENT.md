# Admin Deployment

How to take this repo from local emulators to a production Firebase project. Do the steps in order. Steps marked
**once** are only for the first deployment.

Prerequisites:

* Node 22.
* `npx firebase-tools` (bundled as a dev dependency). Sign in with `npx firebase login`.
* Owner access to the Firebase / Google Cloud project.
* A trusted machine for the service-account steps (bootstrap, migration).

---

## 1. Create the project (once)

1. Create a Firebase project and upgrade it to the **Blaze** plan. Cloud Functions v2, scheduled functions and
   Firestore TTL need it.
2. **Firestore**: create the `(default)` database in **`asia-south1`** (Mumbai), in Native mode. The location can't
   be changed later, and `firebase.json` expects it.
3. **Storage**: create the default bucket in `asia-south1`.
4. **Authentication**: enable the **Email/Password** provider. More auth settings are in §5.
5. Register **two web apps**, "Admin" and "Storefront". Copy the Admin app's config into `.env.production`
   (see `.env.example`). These values are public identifiers, not secrets. `.env.production` is git-ignored anyway,
   so each environment's values stay out of the repo.
6. Point the CLI at the project and map the hosting target:

   ```bash
   npx firebase use --add                 # choose the project, alias it e.g. "prod"
   npx firebase target:apply hosting admin <hosting-site-id>
   ```

   Use a **dedicated hosting site** for the admin (e.g. `afterglow-admin`), separate from the storefront. Then
   connect a custom domain such as `admin.theafterglow.lk` in Hosting.

## 2. Configure Cloud Functions (once per project)

Create `functions/.env.<project-id>` (or `functions/.env.<alias>`) from `functions/.env.example`. It is
git-ignored.

```ini
ENFORCE_APP_CHECK=false          # set to true in step 4, once both apps send App Check tokens
RATE_LIMIT_SALT=<64 random hex>  # node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

`RATE_LIMIT_SALT` keeps hashed client IPs private. Generate it once and don't change it casually: changing it resets
every rate-limit window.

## 3. Deploy

```bash
npm ci && npm --prefix functions ci
npm run lint && npm test && npm run test:rules && npm run test:functions   # all must pass

npx firebase deploy --only firestore:rules,firestore:indexes,storage --project prod
npx firebase deploy --only functions --project prod        # predeploy builds functions/lib with esbuild
npm run build                                               # routes + typecheck + vite build → dist/
npx firebase deploy --only hosting:admin --project prod
```

What this deploys:

* **Rules**: `firestore.rules`, `storage.rules`.
* **Indexes**: 32 composite indexes, plus a **TTL policy on `rateLimits.expiresAt`**. Index builds can take
  several minutes, and screens that need an index show an error until it is ready. Check under Firestore → Indexes.
  * Confirm the TTL policy under Firestore → TTL.
  * If it isn't there, create it with
    `gcloud firestore fields ttls update expiresAt --collection-group=rateLimits --enable-ttl --project <id>`.
* **Functions** (all in `asia-south1`):
  * `admin` — the dispatcher.
  * Storefront callables: `quoteCart`, `placeOrder`, `trackOrder`, `subscribeNewsletter`, `submitReview`.
  * `publishScheduled` — runs every 15 minutes and creates a Cloud Scheduler job.
* **Hosting**: the SPA, with security headers and long-cached hashed assets (`firebase.json`).

## 4. App Check

1. In Firebase Console → App Check, register **both web apps** with **reCAPTCHA Enterprise**. Create the keys in
   Google Cloud → reCAPTCHA, and add your domains plus `localhost` for testing.
2. Admin: put the site key in `VITE_APPCHECK_SITE_KEY` in `.env.production`, then rebuild and redeploy hosting.
3. Storefront: initialise App Check the same way (README, storefront migration step 6).
4. Watch App Check → Metrics until nearly all requests are **verified**.
5. Then:
   * set `ENFORCE_APP_CHECK=true` in `functions/.env.<project>` and redeploy functions;
   * optionally, turn on enforcement for **Firestore** and **Storage** in the App Check console.

   Admin SDK scripts (bootstrap, migration) are not affected.

Enforcing before both apps send tokens will break checkout and the admin.

## 5. Authentication settings

In Authentication → Settings (some options need the free Identity Platform upgrade):

* **Authorised domains**: add the admin domain and the storefront domain. Remove any you don't use.
* **User actions**: turn **off** "Enable create (sign-up)" until the storefront has customer accounts. Admin
  accounts are created only by functions, and nobody else needs to sign up.
* **Email enumeration protection**: on.
* **Password policy**: at least 12 characters, with mixed character types.
* **Multi-factor authentication**: enable **TOTP**, and have every team member enrol. Recommended before launch
  (security review item B).
* **Email templates**: set the sender name and the password-reset action URL to the admin domain.

## 6. Hosting headers and CSP (optional hardening)

`firebase.json` already sends `X-Frame-Options`, `nosniff`, Referrer-Policy, Permissions-Policy and HSTS. To add a
Content-Security-Policy, start from this, deploy to a **preview channel**
(`npx firebase hosting:channel:deploy csp-test --only admin`), and confirm that sign-in, uploads and App Check work
before going live:

```
default-src 'self';
script-src 'self' https://www.google.com https://www.gstatic.com https://apis.google.com;
connect-src 'self' https://*.googleapis.com https://*.cloudfunctions.net https://*.run.app https://www.google.com;
img-src 'self' data: blob: https://firebasestorage.googleapis.com https://*.firebasestorage.app;
media-src 'self' https://firebasestorage.googleapis.com;
style-src 'self' 'unsafe-inline';
frame-src https://www.google.com https://*.firebaseapp.com;
frame-ancestors 'none'; base-uri 'self'; form-action 'self'
```

## 7. First Super Admin (once)

From a trusted machine, with a service-account key stored **outside** the repo and never committed:

```bash
GOOGLE_APPLICATION_CREDENTIALS=/secure/path/sa.json \
  npm run bootstrap:admin -- --project <project-id> --email owner@yourdomain.lk --name "Owner Name"
```

The script:

* creates or finds the user and writes `adminUsers/{uid}`;
* sets the Super Admin claims and revokes old sessions;
* writes an audit entry;
* prints a **one-time password-setup link**. Open it, choose a password, and sign in at `/admin/login`.

The script refuses to run if an active Super Admin already exists. Use `--force` only to deliberately add a second
one. Afterwards, add everyone else from **Admin → Team**, and delete the service-account key or keep it in a
secrets manager.

## 8. Migrate the legacy data (once, coordinated with the storefront switch-over)

Use the procedure in the README section
[Storefront migration to Firebase](../../README.md#storefront-migration-to-firebase). In short:

```bash
export SUPABASE_URL=https://<ref>.supabase.co
export SUPABASE_SERVICE_ROLE_KEY=...        # paste into the shell; never put it on the command line or in a file in the repo
export GOOGLE_APPLICATION_CREDENTIALS=/secure/path/sa.json

npm run migrate:supabase -- --project <project-id>            # dry run: prints counts and warnings, writes nothing
npm run migrate:supabase -- --project <project-id> --commit   # writes
```

The migration is safe to re-run: existing documents are skipped unless `--overwrite`. Run it again right before
the storefront cut-over to pick up the last orders.

## 9. After deploying: smoke check

1. Sign in as the Super Admin. The dashboard loads, and Settings shows the migrated delivery settings.
2. **Settings** (business details): fill in the real contact details. The migration doesn't invent any.
3. **Settings** (courier export templates): check the courier CSV templates against each courier's current upload format.
4. Create a draft product. It is not visible on the storefront until published.
5. Place a test COD order from the storefront (after its migration), confirm it, then cancel it with a reason.
   Stock returns, and the Activity Log shows each step.
6. Check Cloud Logging for function errors, and check that `publishScheduled` ran (it logs `schedules`).

## 10. Operations

* **Backups**: enable Firestore **point-in-time recovery** and a daily scheduled backup (Firestore → Disaster
  recovery). Orders are the business record.
* **Budget alerts**: set a billing budget with email alerts. The read-heavy screens are capped or paginated, but
  alerts catch surprises.
* **Monitoring**: Cloud Functions error-rate alerts on `placeOrder` and `admin`.
* **Rotating `RATE_LIMIT_SALT`**: change the value and redeploy functions. Existing windows reset, which is harmless.
* **Removing a team member**: Admin → Team → Disable. This takes effect on their next action, and their open tab
  signs out at once.
* **Rolling back**: `npx firebase hosting:rollback` for the SPA (or redeploy an older commit). Functions and rules
  roll back by redeploying the previous commit. Data written in the meantime stays valid, because schemas only
  ever add optional fields.

## Local development (reference)

```bash
npm install && npm --prefix functions install
npm run emulators        # terminal 1: builds functions, starts Auth/Firestore/Functions/Storage/Hosting emulators + UI (:4000)
npm run seed:emulator    # terminal 2: storefront catalogue + sample activity; prints a Super Admin login
npm run dev              # terminal 3: http://localhost:5173/admin
```

`.env.development` points the SPA at the emulators (`demo-afterglow`, which never touches a real project).
