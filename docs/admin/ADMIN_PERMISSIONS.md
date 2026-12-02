# Admin Permissions

`shared/permissions.ts` is the single source of truth. Roles map to permission codes, and the same file is used by:

| Layer | How it uses permissions | Authoritative? |
| --- | --- | --- |
| Cloud Functions (`admin` callable) | Every action declares one required permission. `requireAdmin` re-reads `adminUsers/{uid}`, recomputes permissions **from the stored role** (not from the token), and rejects the call if it is missing | **Yes**, for every write |
| Firestore / Storage rules | Read access is gated on `perms` in the caller's custom claims, and uploads need `media.write` | **Yes**, for reads and uploads |
| Admin SPA | Hides menu items, pages and buttons the user can't use (`<Can>`, `<RequirePerm>`) | No, this is a convenience only |

If you remove a check from the UI, nothing becomes possible that wasn't possible before. If you remove one from
functions or rules, it does.

## Roles

| Role | Intended for |
| --- | --- |
| **Super Admin** | The owner(s). Everything, including team members and business settings |
| **Admin** | Day-to-day operations: catalogue, orders, inventory, content, customers, promotions, newsletter, activity log |
| **Content Manager** | Homepage, banners, website pages, navigation, journal and media |
| **Order Manager** | Orders, COD confirmation, delivery and courier exports, customers. Sees customer delivery details |
| **Inventory Manager** | Views the catalogue and adjusts stock |
| **Review Moderator** | Moderates customer reviews |

## Permission matrix

✔ = granted. SA = Super Admin, AD = Admin, CM = Content Manager, OM = Order Manager, IM = Inventory Manager,
RM = Review Moderator.

| Permission | What it allows | SA | AD | CM | OM | IM | RM |
| --- | --- | :-: | :-: | :-: | :-: | :-: | :-: |
| `dashboard.read` | Overview dashboard and daily stats | ✔ | ✔ | | ✔ | | |
| `catalog.read` | See all products (incl. drafts), categories, collections, gift boxes | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ |
| `catalog.write` | Create and edit products, categories, collections, gift boxes | ✔ | ✔ | | | | |
| `catalog.publish` | Publish or unpublish products and collections, and edit live products | ✔ | ✔ | | | | |
| `inventory.read` | Inventory screen and stock movement history | ✔ | ✔ | | ✔ | ✔ | |
| `inventory.adjust` | Receive, write off or correct stock | ✔ | ✔ | | | ✔ | |
| `orders.read` | Order list and detail, including customer name, phone and address | ✔ | ✔ | | ✔ | | |
| `orders.update` | Change status, log confirmation calls, add notes, set courier and delivery date | ✔ | ✔ | | ✔ | | |
| `orders.export` | Download courier CSV sheets (also allows reading courier templates) | ✔ | ✔ | | ✔ | | |
| `customers.read` | Customer list and profiles | ✔ | ✔ | | ✔ | | |
| `content.read` | Drafts of homepage, pages, navigation, banners, journal | ✔ | ✔ | ✔ | | | |
| `content.write` | Edit those drafts | ✔ | ✔ | ✔ | | | |
| `content.publish` | Make content live, and edit content that is already live | ✔ | ✔ | ✔ | | | |
| `reviews.read` | All reviews, including pending and rejected | ✔ | ✔ | | | | ✔ |
| `reviews.moderate` | Approve, reject, flag or remove reviews | ✔ | ✔ | | | | ✔ |
| `promotions.read` | Discount codes and automatic promotions, with usage counts | ✔ | ✔ | | | | |
| `promotions.write` | Create, edit and delete them | ✔ | ✔ | | | | |
| `newsletter.read` | Subscriber list | ✔ | ✔ | | | | |
| `newsletter.manage` | Unsubscribe people, export the list | ✔ | ✔ | | | | |
| `media.read` | Media library | ✔ | ✔ | ✔ | | | |
| `media.write` | Upload media and edit alt text and labels | ✔ | ✔ | ✔ | | | |
| `media.delete` | Delete media that nothing uses | ✔ | ✔ | ✔ | | | |
| `settings.read` | View business, delivery and checkout settings | ✔ | ✔ | | | | |
| `settings.manage` | Change them | ✔ | | | | | |
| `team.manage` | Invite people, change roles, disable accounts, issue password links | ✔ | | | | | |
| `audit.read` | Activity Log | ✔ | ✔ | | | | |

Every role has `catalog.read`, because product names and images appear on orders, reviews and stock screens.

## Action → permission

Every admin write is one of these actions on the `admin` callable (`functions/src/admin/registry.ts`). Anything not
listed is impossible from the client.

| Action | Required permission | Extra server-side checks |
| --- | --- | --- |
| `products.save` | `catalog.write` | Also `catalog.publish` if the product is currently published |
| `products.setStatus` | `catalog.write` | Also `catalog.publish` when publishing, or when changing a published product. Publishing needs at least one image |
| `categories.save`, `categories.delete` | `catalog.write` | A category still used by products or sub-categories can't be deleted |
| `collections.save` | `catalog.write` | Also `catalog.publish` for `published` or `scheduled` |
| `giftBoxes.save`, `giftBoxes.delete` | `catalog.write` | |
| `inventory.adjust` | `inventory.adjust` | Stock can't go negative (transaction) |
| `orders.updateStatus` | `orders.update` | Only transitions allowed by `ORDER_TRANSITIONS`. Cancel, return and failed delivery need a reason |
| `orders.recordAttempt`, `orders.addNote`, `orders.setDelivery` | `orders.update` | |
| `orders.export` | `orders.export` | |
| `content.saveDraft`, `content.discardDraft` | `content.write` | Rich text is sanitised |
| `content.publish` | `content.publish` | The draft is re-validated before going live |
| `banners.save`, `banners.delete` | `content.write` | Also `content.publish` when the banner is or becomes `active` |
| `journal.save` | `content.write` | Also `content.publish` if the article is published |
| `journal.setStatus` | `content.write` | Also `content.publish` for `published` or `scheduled`, or when moving away from `published` |
| `reviews.moderate` | `reviews.moderate` | |
| `promotions.save`, `promotions.delete` | `promotions.write` | |
| `newsletter.setStatus`, `newsletter.export` | `newsletter.manage` | Admins can unsubscribe people but never subscribe them |
| `media.register`, `media.update` | `media.write` | The file must already exist in Storage. Size and type are taken from Storage, not the client |
| `media.usage` | `media.read` | |
| `media.delete` | `media.delete` | Refused while any product, article, page, banner, etc. still uses the file |
| `settings.savePublic`, `settings.savePrivate` | `settings.manage` | |
| `team.invite`, `team.setRole`, `team.setDisabled`, `team.resetLink` | `team.manage` | You can't change your own role or disable yourself, and the last active Super Admin can't be disabled |
| `session.touch` | none (any active admin) | Records `lastLoginAt` |

## How roles reach a user

1. A Super Admin invites someone (`team.invite`) or changes their role (`team.setRole`).
2. The function writes `adminUsers/{uid}` with `role` and an incremented `claimsVersion`. It then sets custom claims
   `{ admin: true, role, perms, cv }` and revokes the user's refresh tokens.
3. The user's open admin tab is watching their own `adminUsers` doc, so it refreshes its token straight away (or
   signs out, if disabled).
4. Until the new token arrives, the dispatcher compares the token's `role` and `cv` with the stored doc, and rejects
   any mismatch with "Your permissions changed. Please sign out and sign in again." A demoted user can't use their
   old token for writes, even for the up-to-an-hour lifetime of an ID token.

The first Super Admin is created with `npm run bootstrap:admin` (see [ADMIN_DEPLOYMENT.md](ADMIN_DEPLOYMENT.md)).
The script refuses to run if an active Super Admin already exists.

## Changing the matrix

1. Edit `ROLE_PERMISSIONS` (or add a code to `PERMISSIONS`) in `shared/permissions.ts`.
2. If you added a permission, use it in a function action (`action("x.y", …)`) and/or `firestore.rules`.
3. Run `npm test` (the permission unit tests), `npm run test:rules` and `npm run test:functions`.
4. Deploy functions **and** rules.
5. Existing users keep their old `perms` claim until their role is re-applied. From the Team screen, change each
   affected user's role and change it back (saving the same role is a no-op). The dispatcher always uses the stored
   role, so writes follow the new matrix immediately. Only rule-gated **reads** wait for the claim refresh.
