/**
 * Single source of truth for admin roles and permissions.
 *
 * Permissions are written into Firebase Auth custom claims (`perms`) by trusted Cloud Functions only.
 * Firestore/Storage rules check `perms`; the `admin` callable re-checks them server-side.
 * The SPA uses them purely to hide UI the user can't use.
 */

export const PERMISSIONS = [
  "dashboard.read",
  "catalog.read",
  "catalog.write",
  "catalog.publish",
  "inventory.read",
  "inventory.adjust",
  "orders.read",
  "orders.update",
  "orders.export",
  "customers.read",
  "content.read",
  "content.write",
  "content.publish",
  "reviews.read",
  "reviews.moderate",
  "promotions.read",
  "promotions.write",
  "newsletter.read",
  "newsletter.manage",
  "media.read",
  "media.write",
  "media.delete",
  "settings.read",
  "settings.manage",
  "team.manage",
  "audit.read",
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export const ROLES = [
  "super_admin",
  "admin",
  "content_manager",
  "order_manager",
  "inventory_manager",
  "review_moderator",
] as const;

export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  super_admin: "Super Admin",
  admin: "Admin",
  content_manager: "Content Manager",
  order_manager: "Order Manager",
  inventory_manager: "Inventory Manager",
  review_moderator: "Review Moderator",
};

export const ROLE_DESCRIPTIONS: Record<Role, string> = {
  super_admin: "Full access, including team members, permissions and business settings.",
  admin: "Runs day-to-day operations: catalogue, orders, inventory, content, customers, promotions.",
  content_manager: "Homepage, banners, website pages, navigation, journal and media.",
  order_manager: "Orders, COD confirmation, delivery and courier exports; sees customer delivery details.",
  inventory_manager: "Views the catalogue and adjusts stock.",
  review_moderator: "Moderates customer reviews.",
};

const ALL = [...PERMISSIONS];

export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  super_admin: ALL,
  admin: ALL.filter((p) => p !== "team.manage" && p !== "settings.manage"),
  content_manager: [
    "catalog.read",
    "content.read",
    "content.write",
    "content.publish",
    "media.read",
    "media.write",
    "media.delete",
  ],
  order_manager: [
    "dashboard.read",
    "catalog.read",
    "inventory.read",
    "orders.read",
    "orders.update",
    "orders.export",
    "customers.read",
  ],
  inventory_manager: ["catalog.read", "inventory.read", "inventory.adjust"],
  review_moderator: ["catalog.read", "reviews.read", "reviews.moderate"],
};

export function permissionsForRole(role: Role): Permission[] {
  return [...ROLE_PERMISSIONS[role]];
}

export function isRole(value: unknown): value is Role {
  return typeof value === "string" && (ROLES as readonly string[]).includes(value);
}

export function hasPermission(perms: readonly string[] | undefined, perm: Permission): boolean {
  return !!perms && perms.includes(perm);
}

/** Shape of the custom claims set on admin accounts. */
export type AdminClaims = { admin: true; role: Role; perms: Permission[]; cv: number };
