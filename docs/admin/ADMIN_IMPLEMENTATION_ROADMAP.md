# Admin Implementation Roadmap

Legend: ✅ done in this repo · 🟡 done here· ⏳ not started

| Phase | Scope | Status |
| --- | --- | --- |
| 0 — Audit | Repo audit, data mapping, architecture, security model | ✅ |
| 1 — Foundation | Vite SPA, `/admin` routing, Firebase Auth, custom-claim RBAC, layout, sidebar, dashboard, `admin` dispatcher, audit log, rules | ✅ |
| 2 — Catalogue | Products (conditional skincare/fragrance sections, variants, publishing), categories, collections, media library, inventory with movement history | ✅ |
| 3 — Content | Homepage manager (hero, sections, ordering, preview, publish), banners with scheduling, pages + Our Story, navigation, journal with TipTap editor and scheduling | ✅ / 🟡 |
| 4 — Commerce | Orders list and detail, state machine, COD queue, internal notes, courier and delivery-date editing, courier CSV exports, customers. Storefront callables, including public order tracking and rate limiting | ✅ / 🟡 |
| 5 — Marketing | Reviews moderation, promotions (incl. automatic 10 % bundle), gift boxes, newsletter | ✅ / 🟡 |
| 6 — Configuration | Business, delivery and checkout settings (including max quantity per item); team and permissions; Activity Log viewer | ✅ |
| 7 — Hardening | Unit tests (domain logic), rules tests, Cloud Function and Worker integration tests, a browser smoke test, lint, the security review and the deployment guide | ✅ (see [ADMIN_TESTING_REPORT.md](ADMIN_TESTING_REPORT.md)) |
| 8 — Cloudflare, free plan | Admin backend on a Cloudflare Worker, media in R2, cron for scheduled publishing | ✅ |

## Order of work inside each phase

1. `shared/` schema and domain logic (+ unit tests)
2. Cloud Function action(s) in `functions/src/admin/*`
3. Firestore/Storage rules + indexes (+ rules tests)
4. SPA screens

## Known follow-ups

* Reserved stock: not implemented. Stock is decremented when an order is placed and restocked on
  cancellation or return.
* Live courier APIs: not integrated. Only CSV exports exist.
* Email notifications need an email provider (e.g. the Firebase "Trigger Email" extension). This covers order
  confirmations, admin invites, and new-order alerts to `settings/private.notificationEmails`.
  * Notification addresses can be saved, but nothing sends to them yet.
  * Invite links are shown to the Super Admin to pass on securely.
* Customer accounts: rules already let a signed-in customer read orders where `customerUid` matches, but the
  storefront has no customer login yet, so `customerUid` is always `null`.
* Product variants are fully supported by the admin and the order functions, but the current storefront UI has
  no variant picker. Avoid giving products variants until the storefront can select them.
* Draft preview on the real storefront: the admin has an in-app homepage preview. A token-protected
  `/preview` route on the storefront is planned for phase 8.
