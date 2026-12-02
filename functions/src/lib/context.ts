import type { CallableRequest } from "firebase-functions/v2/https";
import { isRole, permissionsForRole, type Permission, type Role } from "@shared/permissions";
import { col } from "./firebase";
import { fail } from "./errors";

export type AdminContext = {
  uid: string;
  email: string;
  name: string;
  role: Role;
  perms: Permission[];
};

/**
 * Authorises an admin call. The custom claim says the caller is an admin, but the adminUsers doc is
 * authoritative: disabled or demoted users are rejected immediately, even with an unexpired token.
 */
export async function requireAdmin(req: CallableRequest<unknown>, perm: Permission | null): Promise<AdminContext> {
  const token = req.auth?.token;
  if (!req.auth || !token) throw fail.unauth();
  if (token["admin"] !== true) throw fail.denied();
  const snap = await col.adminUsers().doc(req.auth.uid).get();
  const doc = snap.data();
  if (!doc || doc["disabled"] === true || !isRole(doc["role"])) throw fail.denied("Your admin access has been removed.");
  if (doc["role"] !== token["role"] || (doc["claimsVersion"] ?? 0) !== (token["cv"] ?? 0)) {
    throw fail.conflict("Your permissions changed. Please sign out and sign in again.");
  }
  const role = doc["role"] as Role;
  const perms = permissionsForRole(role);
  if (perm && !perms.includes(perm)) throw fail.denied();
  return { uid: req.auth.uid, email: String(token["email"] ?? doc["email"] ?? ""), name: String(doc["displayName"] ?? ""), role, perms };
}

export function assertPerm(ctx: AdminContext, perm: Permission) {
  if (!ctx.perms.includes(perm)) throw fail.denied();
}
