# Running the admin on Cloudflare with the free Firebase plan

Cloud Functions and Storage need the paid Blaze plan. To stay on Spark, the admin's trusted backend runs in the
same Cloudflare Worker that serves the SPA:

* `POST /api/admin` (`worker/index.ts`) verifies the caller's Firebase ID token, then runs the **same action code**
  as `functions/src/admin/*` (permissions, validation, transactions, audit log).
* `wrangler.jsonc` aliases `firebase-admin/*` and `firebase-functions/*` to REST-based stand-ins in
  `worker/shims/` (Firestore and Identity Toolkit REST APIs, authenticated with the service account). The action
  code is not duplicated or modified.
* A cron trigger (every 15 minutes) replaces the `publishScheduled` function.
* The Firestore rules still deny every client write, so `/api/admin` remains the only write path.

Worker secrets: `FIREBASE_SERVICE_ACCOUNT` (key JSON or base64) and `FIREBASE_PROJECT_ID`.

Not available on the free plan: file uploads (Storage; use image URLs) and the Firestore TTL policy on
`rateLimits` (delete old documents occasionally). The storefront callables in `functions/src/public` are not used:
the storefront Worker serves checkout itself.

Tests: `npm run test:worker` runs the actions on the stand-ins against the Firestore and Auth emulators.
Keep `functions/` in step with `worker/shims/` if you ever use new Firestore API features in an action.
