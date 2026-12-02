/**
 * Creates (or promotes) the FIRST Super Admin. After that, manage the team from Admin → Team.
 *
 * Production (from a trusted machine, with a service-account key that is never committed):
 *   GOOGLE_APPLICATION_CREDENTIALS=/secure/path/sa.json \
 *     npm run bootstrap:admin -- --project <firebase-project-id> --email owner@yourdomain --name "Owner Name"
 *
 * Emulators:
 *   FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 \
 *     npm run bootstrap:admin -- --project demo-afterglow --email you@example.com --name "You"
 *
 * No password is set or printed. The script prints a one-time password-setup link instead.
 * Refuses to run if an active Super Admin already exists (pass --force to add another).
 */
import { parseArgs } from "node:util";
import { initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore, FieldValue } from "firebase-admin/firestore";
import { permissionsForRole } from "../shared/permissions";

const { values } = parseArgs({
  options: { project: { type: "string" }, email: { type: "string" }, name: { type: "string" }, force: { type: "boolean", default: false } },
});
const project = values.project;
const email = values.email?.trim().toLowerCase();
const name = values.name?.trim() || email?.split("@")[0] || "";
if (!project || !email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
  console.error('Usage: npm run bootstrap:admin -- --project <project-id> --email <email> [--name "Full Name"] [--force]');
  process.exit(1);
}
const usingEmulators = !!process.env["FIRESTORE_EMULATOR_HOST"] || !!process.env["FIREBASE_AUTH_EMULATOR_HOST"];
if (usingEmulators && !(process.env["FIRESTORE_EMULATOR_HOST"] && process.env["FIREBASE_AUTH_EMULATOR_HOST"])) {
  console.error("Set BOTH FIRESTORE_EMULATOR_HOST and FIREBASE_AUTH_EMULATOR_HOST, or neither.");
  process.exit(1);
}

initializeApp({ projectId: project });
const auth = getAuth();
const db = getFirestore();

async function main() {
  console.log(`Project: ${project}${usingEmulators ? " (emulators)" : ""}`);
  const supers = await db.collection("adminUsers").where("role", "==", "super_admin").where("disabled", "==", false).get();
  const others = supers.docs.filter((d) => d.get("email") !== email);
  if (others.length && !values.force) {
    console.error(`An active Super Admin already exists (${others.length}). Invite people from Admin → Team, or pass --force.`);
    process.exit(2);
  }

  let user;
  try {
    user = await auth.getUserByEmail(email!);
    console.log(`Found existing user ${user.uid}`);
  } catch {
    user = await auth.createUser({ email: email!, displayName: name, emailVerified: false });
    console.log(`Created user ${user.uid}`);
  }
  if (user.disabled) await auth.updateUser(user.uid, { disabled: false });

  const ref = db.collection("adminUsers").doc(user.uid);
  const existing = await ref.get();
  const cv = Number(existing.get("claimsVersion") ?? 0) + 1;
  await ref.set({
    email, displayName: name, role: "super_admin", disabled: false, claimsVersion: cv,
    createdAt: existing.get("createdAt") ?? FieldValue.serverTimestamp(), createdBy: "bootstrap-script",
    updatedAt: FieldValue.serverTimestamp(), lastLoginAt: existing.get("lastLoginAt") ?? null,
  });
  await auth.setCustomUserClaims(user.uid, { admin: true, role: "super_admin", perms: permissionsForRole("super_admin"), cv });
  await auth.revokeRefreshTokens(user.uid);
  await db.collection("adminAuditLogs").add({
    actorId: "bootstrap-script", actorEmail: null, actorRole: "system",
    action: "team.bootstrapped", targetType: "adminUser", targetId: user.uid,
    summary: `${email} made Super Admin by the bootstrap script`, changes: null, createdAt: FieldValue.serverTimestamp(),
  });

  const link = await auth.generatePasswordResetLink(email!);
  console.log(`\n✔ ${email} is now a Super Admin.`);
  console.log("Send them this one-time link to set their password (do not paste it anywhere public):\n");
  console.log(link + "\n");
}

main().catch((e) => {
  console.error("Bootstrap failed:", e instanceof Error ? e.message : e);
  process.exit(1);
});
