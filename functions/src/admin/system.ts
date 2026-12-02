import { FieldValue } from "firebase-admin/firestore";
import { z } from "zod";
import { mediaRegisterInput, mediaUpdateInput, docId, privateSettingsInput, publicSettingsInput, teamDisableInput, teamInviteInput, teamRoleInput, teamUidInput } from "@shared/schemas";
import { collectMediaPaths } from "@shared/media";
import { permissionsForRole, ROLE_LABELS, type Role } from "@shared/permissions";
import { db, col, auth, storage } from "../lib/firebase";
import { fail } from "../lib/errors";
import { audit, diff } from "../lib/audit";
import { action } from "./action";

// ── media ────────────────────────────────────────────────────────────────────
const registerMedia = action("media.write", mediaRegisterInput, async (input, ctx) => {
  // Confirm the object really exists in Storage (and take size/type from Storage, not the client).
  const file = storage().file(input.path);
  const [exists] = await file.exists();
  if (!exists) throw fail.invalid("Upload not found in storage.");
  const [meta] = await file.getMetadata();
  const ref = col.media().doc();
  await ref.set({
    ...input,
    contentType: meta.contentType ?? input.contentType,
    size: Number(meta.size ?? input.size),
    uploadedBy: ctx.uid,
    createdAt: FieldValue.serverTimestamp(),
  });
  await audit(ctx, { action: "media.uploaded", targetType: "media", targetId: ref.id, summary: `Uploaded ${input.path}` });
  return { id: ref.id };
});

const updateMedia = action("media.write", mediaUpdateInput, async (input, ctx) => {
  const ref = col.media().doc(input.id);
  if (!(await ref.get()).exists) throw fail.notFound("Asset");
  await ref.update({ label: input.label, alt: input.alt, updatedAt: FieldValue.serverTimestamp() });
  await audit(ctx, { action: "media.updated", targetType: "media", targetId: input.id, summary: `Updated label/alt text` });
  return { ok: true };
});

/** Collections whose documents keep a server-maintained `mediaPaths` array. */
const REFERENCING = ["products", "categories", "collections", "journalArticles", "contentDrafts", "contentPublished", "banners", "giftBoxes"];

export async function mediaUsage(path: string): Promise<string[]> {
  const hits = await Promise.all(
    REFERENCING.map(async (c) => {
      const s = await db.collection(c).where("mediaPaths", "array-contains", path).limit(3).get();
      return s.docs.map((d) => `${c}/${d.id}`);
    }),
  );
  const settings = await col.settings().doc("public").get();
  const extra = settings.exists && collectMediaPaths(settings.data()).has(path) ? ["settings/public"] : [];
  return [...hits.flat(), ...extra];
}

const mediaUsageAction = action("media.read", z.object({ id: docId }), async ({ id }) => {
  const snap = await col.media().doc(id).get();
  if (!snap.exists) throw fail.notFound("Asset");
  return { usedBy: await mediaUsage(String(snap.get("path"))) };
});

const deleteMedia = action("media.delete", z.object({ id: docId }), async ({ id }, ctx) => {
  const ref = col.media().doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw fail.notFound("Asset");
  const path = String(snap.get("path"));
  const usedBy = await mediaUsage(path);
  if (usedBy.length) throw fail.conflict(`This asset is still used by: ${usedBy.join(", ")}. Remove it there first.`);
  await storage().file(path).delete({ ignoreNotFound: true });
  await ref.delete();
  await audit(ctx, { action: "media.deleted", targetType: "media", targetId: id, summary: `Deleted ${path}` });
  return { ok: true };
});

// ── settings ─────────────────────────────────────────────────────────────────
const savePublicSettings = action("settings.manage", publicSettingsInput, async (input, ctx) => {
  const ref = col.settings().doc("public");
  const prev = (await ref.get()).data();
  await ref.set({ ...input, updatedAt: FieldValue.serverTimestamp(), updatedBy: ctx.uid });
  const changes = diff(
    { threshold: prev?.["delivery"]?.["freeThreshold"], fee: prev?.["delivery"]?.["defaultFee"], cod: prev?.["checkout"]?.["codEnabled"], delivery: prev?.["delivery"]?.["enabled"] },
    { threshold: input.delivery.freeThreshold, fee: input.delivery.defaultFee, cod: input.checkout.codEnabled, delivery: input.delivery.enabled },
    ["threshold", "fee", "cod", "delivery"],
  );
  await audit(ctx, { action: "settings.updated", targetType: "settings", targetId: "public", summary: "Updated business, delivery and checkout settings", changes });
  return { ok: true };
});

const savePrivateSettings = action("settings.manage", privateSettingsInput, async (input, ctx) => {
  await col.settings().doc("private").set({ ...input, updatedAt: FieldValue.serverTimestamp(), updatedBy: ctx.uid }, { merge: true });
  await audit(ctx, { action: "settings.private_updated", targetType: "settings", targetId: "private", summary: `Updated courier templates (${input.couriers.length}) and notification emails` });
  return { ok: true };
});

// ── team ─────────────────────────────────────────────────────────────────────
export async function applyRole(uid: string, role: Role, cv: number) {
  await auth.setCustomUserClaims(uid, { admin: true, role, perms: permissionsForRole(role), cv });
  await auth.revokeRefreshTokens(uid);
}

async function superAdminCount() {
  const s = await col.adminUsers().where("role", "==", "super_admin").where("disabled", "==", false).count().get();
  return s.data().count;
}

const invite = action("team.manage", teamInviteInput, async (input, ctx) => {
  let user;
  try {
    user = await auth.getUserByEmail(input.email);
  } catch {
    user = await auth.createUser({ email: input.email, displayName: input.displayName, emailVerified: false });
  }
  const existing = await col.adminUsers().doc(user.uid).get();
  if (existing.exists && existing.get("disabled") !== true) throw fail.exists("This person is already a team member.");
  const cv = Number(existing.get("claimsVersion") ?? 0) + 1;
  await col.adminUsers().doc(user.uid).set({
    email: input.email, displayName: input.displayName, role: input.role, disabled: false, claimsVersion: cv,
    createdAt: existing.get("createdAt") ?? FieldValue.serverTimestamp(), createdBy: ctx.uid, updatedAt: FieldValue.serverTimestamp(), lastLoginAt: null,
  });
  if (user.disabled) await auth.updateUser(user.uid, { disabled: false });
  await applyRole(user.uid, input.role, cv);
  const link = await auth.generatePasswordResetLink(input.email);
  await audit(ctx, { action: "team.invited", targetType: "adminUser", targetId: user.uid, summary: `Invited ${input.email} as ${ROLE_LABELS[input.role]}` });
  return { uid: user.uid, link };
});

const setRole = action("team.manage", teamRoleInput, async (input, ctx) => {
  if (input.uid === ctx.uid) throw fail.conflict("You can't change your own role. Ask another Super Admin.");
  const ref = col.adminUsers().doc(input.uid);
  const snap = await ref.get();
  if (!snap.exists) throw fail.notFound("Team member");
  const from = snap.get("role") as Role;
  if (from === input.role) return { ok: true };
  const cv = Number(snap.get("claimsVersion") ?? 0) + 1;
  await ref.update({ role: input.role, claimsVersion: cv, updatedAt: FieldValue.serverTimestamp() });
  await applyRole(input.uid, input.role, cv);
  await audit(ctx, { action: "team.role_changed", targetType: "adminUser", targetId: input.uid, summary: `${snap.get("email")}: ${ROLE_LABELS[from]} → ${ROLE_LABELS[input.role]}`, changes: { role: { from, to: input.role } } });
  return { ok: true };
});

const setDisabled = action("team.manage", teamDisableInput, async (input, ctx) => {
  if (input.uid === ctx.uid) throw fail.conflict("You can't disable your own account.");
  const ref = col.adminUsers().doc(input.uid);
  const snap = await ref.get();
  if (!snap.exists) throw fail.notFound("Team member");
  if (input.disabled && snap.get("role") === "super_admin" && (await superAdminCount()) <= 1) throw fail.conflict("You can't disable the last Super Admin.");
  await ref.update({ disabled: input.disabled, updatedAt: FieldValue.serverTimestamp() });
  await auth.updateUser(input.uid, { disabled: input.disabled });
  if (input.disabled) await auth.revokeRefreshTokens(input.uid);
  await audit(ctx, { action: input.disabled ? "team.disabled" : "team.enabled", targetType: "adminUser", targetId: input.uid, summary: `${input.disabled ? "Disabled" : "Re-enabled"} ${snap.get("email")}` });
  return { ok: true };
});

const resetLink = action("team.manage", teamUidInput, async ({ uid }, ctx) => {
  const snap = await col.adminUsers().doc(uid).get();
  if (!snap.exists) throw fail.notFound("Team member");
  const link = await auth.generatePasswordResetLink(String(snap.get("email")));
  await audit(ctx, { action: "team.reset_link", targetType: "adminUser", targetId: uid, summary: `Generated password link for ${snap.get("email")}` });
  return { link };
});

// ── session ──────────────────────────────────────────────────────────────────
const touch = action(null, z.object({}).passthrough(), async (_input, ctx) => {
  await col.adminUsers().doc(ctx.uid).update({ lastLoginAt: FieldValue.serverTimestamp() });
  return { role: ctx.role, perms: ctx.perms };
});

export const systemActions = {
  "media.register": registerMedia,
  "media.update": updateMedia,
  "media.usage": mediaUsageAction,
  "media.delete": deleteMedia,
  "settings.savePublic": savePublicSettings,
  "settings.savePrivate": savePrivateSettings,
  "team.invite": invite,
  "team.setRole": setRole,
  "team.setDisabled": setDisabled,
  "team.resetLink": resetLink,
  "session.touch": touch,
};
