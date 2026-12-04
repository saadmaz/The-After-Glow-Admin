/**
 * Seeds the LOCAL EMULATORS with the storefront's catalogue plus a little sample activity, so every
 * admin screen has something to show. Refuses to run against anything but a `demo-*` project, so it
 * can never touch production.
 *
 *   npm run emulators            # terminal 1
 *   npm run seed:emulator        # terminal 2  (prints a Super Admin login with a random password)
 *
 * Options: --project demo-afterglow  --assets ../The-After-Glow/src/assets  --no-activity
 */
import { existsSync, readFileSync } from "node:fs";
import { randomBytes, randomUUID } from "node:crypto";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import { getStorage } from "firebase-admin/storage";
import { permissionsForRole } from "../shared/permissions";
import { DEFAULT_COURIER_TEMPLATES } from "../shared/courier";
import { searchTokens } from "../shared/text";
import { categoryDocs, mapProduct, mapSettings, type ImageRef } from "./lib/legacy";
import { SEED_PRODUCTS, SEED_RELATIONSHIPS, SEED_SETTINGS } from "./lib/legacy-seed";

const { values } = parseArgs({
  options: {
    project: { type: "string", default: "demo-afterglow" },
    assets: { type: "string", default: "../The-After-Glow/src/assets" },
    "no-activity": { type: "boolean", default: false },
  },
});
const project = values.project!;
if (!project.startsWith("demo-")) {
  console.error(`Refusing to seed "${project}": only demo-* (emulator-only) projects can be seeded.`);
  process.exit(1);
}
process.env["FIRESTORE_EMULATOR_HOST"] ??= "127.0.0.1:8080";
process.env["FIREBASE_AUTH_EMULATOR_HOST"] ??= "127.0.0.1:9099";
process.env["FIREBASE_STORAGE_EMULATOR_HOST"] ??= "127.0.0.1:9199";
process.env["GCLOUD_PROJECT"] = project;
const bucketName = `${project}.appspot.com`;

initializeApp({ projectId: project, storageBucket: bucketName });
const db = getFirestore();
const auth = getAuth();

async function uploadAssets(dir: string): Promise<Map<string, ImageRef>> {
  const out = new Map<string, ImageRef>();
  if (!existsSync(dir)) {
    console.warn(`  ! ${dir} not found — products will have no images (add them in the admin).`);
    return out;
  }
  const bucket = getStorage().bucket();
  for (const key of ["skincare", "fragrance", "body", "gifts"]) {
    const file = join(dir, `${key}.png`);
    if (!existsSync(file)) continue;
    const path = `products/legacy/${key}.png`;
    const token = randomUUID();
    const data = readFileSync(file);
    await bucket.file(path).save(data, { contentType: "image/png", metadata: { metadata: { firebaseStorageDownloadTokens: token } } });
    const host = process.env["FIREBASE_STORAGE_EMULATOR_HOST"];
    const url = `http://${host}/v0/b/${bucketName}/o/${encodeURIComponent(path)}?alt=media&token=${token}`;
    out.set(key, { path, url, alt: "" });
    await db.collection("media").add({ path, url, folder: "products", contentType: "image/png", size: data.length, width: null, height: null, label: `${key} (storefront image)`, alt: "", uploadedBy: "seed", createdAt: new Date() });
  }
  console.log(`  uploaded ${out.size} storefront images`);
  return out;
}

/**
 * Clearly fake authenticity data and best-seller ranks on a few products (all flagged Bestseller in the seed),
 * so the storefront's Authenticity card, origin pill and ranked rail can be checked locally.
 */
const SAMPLE_PRODUCT_EXTRAS: Record<string, { origin: string; authenticity: { boughtFrom: string; batch: string; expiry: string }; bestsellerRank: number }> = {
  "radiant-glow-serum": { origin: "Korea", authenticity: { boughtFrom: "DEMO store, Seoul", batch: "DEMO-001", expiry: "03 / 2027" }, bestsellerRank: 1 },
  "velvet-rouge-edp": { origin: "France", authenticity: { boughtFrom: "DEMO store, Paris", batch: "DEMO-002", expiry: "11 / 2028" }, bestsellerRank: 2 },
  "glow-ritual-set": { origin: "", authenticity: { boughtFrom: "", batch: "", expiry: "" }, bestsellerRank: 3 },
};

async function seedCatalogue() {
  const now = new Date();
  const images = await uploadAssets(resolve(values.assets!));
  const batch = db.batch();
  for (const [id, doc] of categoryDocs(SEED_PRODUCTS, now)) batch.set(db.doc(`categories/${id}`), doc);
  for (const p of SEED_PRODUCTS) {
    const doc = mapProduct(p, SEED_RELATIONSHIPS, images.get(p.image) ?? null);
    delete doc["migratedFrom"];
    const extras = SAMPLE_PRODUCT_EXTRAS[p.id];
    if (extras) {
      Object.assign(doc, extras);
      // Searchable as saveProduct makes them: origin as a word, batch as an exact token.
      doc["searchTokens"] = [...new Set([...(doc["searchTokens"] as string[]), ...searchTokens({ words: [extras.origin], exact: [extras.authenticity.batch] })])];
    }
    batch.set(db.doc(`products/${p.id}`), { ...doc, updatedBy: "seed", publishedBy: "seed" });
    const inv = doc["inventory"] as { track: boolean; stock: number };
    if (inv.track && inv.stock > 0)
      batch.set(db.collection("inventoryMovements").doc(), { productId: p.id, productName: p.name, variantId: null, variantLabel: null, previous: 0, next: inv.stock, delta: inv.stock, reason: "received", note: "Initial stock (seed)", orderId: null, actorId: "seed", actorRole: "system", createdAt: now });
  }
  batch.set(db.doc("settings/public"), mapSettings(SEED_SETTINGS, undefined));
  batch.set(db.doc("settings/private"), { couriers: DEFAULT_COURIER_TEMPLATES, notificationEmails: [] });
  await batch.commit();
  console.log(`  ${SEED_PRODUCTS.length} products, 4 categories, settings`);
}

async function seedSuperAdmin() {
  const email = "owner@afterglow.test";
  const password = randomBytes(9).toString("base64url");
  let user;
  try {
    user = await auth.getUserByEmail(email);
    await auth.updateUser(user.uid, { password, disabled: false });
  } catch {
    user = await auth.createUser({ email, password, displayName: "Local Owner", emailVerified: true });
  }
  await db.doc(`adminUsers/${user.uid}`).set({ email, displayName: "Local Owner", role: "super_admin", disabled: false, claimsVersion: 1, createdAt: new Date(), createdBy: "seed", updatedAt: new Date(), lastLoginAt: null });
  await auth.setCustomUserClaims(user.uid, { admin: true, role: "super_admin", perms: permissionsForRole("super_admin"), cv: 1 });
  return { uid: user.uid, email, password };
}

/** Sample activity goes through the real Cloud Function handlers, so it is shaped exactly like production data. */
async function seedActivity(adminUid: string) {
  const fns = await import("../functions/src/index");
  // Each sample "customer" gets its own address so the public rate limits behave as in production.
  const req = (data: unknown, authCtx?: unknown, ip = "192.0.2.1") => ({ data, auth: authCtx, rawRequest: { headers: { "x-forwarded-for": ip } }, acceptsStreaming: false }) as never;
  const asOwner = { uid: adminUid, token: { admin: true, role: "super_admin", perms: permissionsForRole("super_admin"), cv: 1, email: "owner@afterglow.test", name: "Local Owner" }, rawToken: "" };
  const admin = (action: string, data: unknown) => fns.admin.run(req({ action, data }, asOwner));

  await admin("promotions.save", {
    code: "ROUTINE10", isNew: true, description: "Routine builder: 10% off 3+ skincare steps", type: "percent", value: 10,
    kind: "bundle", bundleMinItems: 3, eligibleProductIds: [], eligibleCategoryIds: ["skincare"], eligibleCollectionIds: [],
    minOrderValue: 0, automatic: true, active: true, startAt: null, endAt: null, usageLimit: null, perCustomerLimit: null,
    showOnStorefront: true, publicLabel: "Build a routine: 10% off 3+ steps",
  });

  const customers = [
    { name: "Sample Customer A", phone: "0770000001", city: "Colombo 05", district: "Colombo" },
    { name: "Sample Customer B", phone: "0770000002", city: "Kandy", district: "Kandy" },
    { name: "Sample Customer C", phone: "0770000003", city: "Galle", district: "Galle" },
  ] as const;
  const carts = [
    [{ productId: "radiant-glow-serum", qty: 1 }],
    [{ productId: "radiant-glow-serum", qty: 1 }, { productId: "cloud-cream", qty: 1 }, { productId: "clarifying-gel", qty: 1 }],
    [{ productId: "velvet-rouge-edp", qty: 1 }],
    [{ productId: "glow-ritual-set", qty: 1 }],
    [{ productId: "velvet-body-lotion", qty: 2 }],
    [{ productId: "white-tea-mist", qty: 1 }, { productId: "clarifying-gel", qty: 1 }],
  ];
  const ids: { orderId: string; orderNumber: string }[] = [];
  for (const [i, items] of carts.entries()) {
    const c = customers[i % customers.length]!;
    const r = (await fns.placeOrder.run(req({
      items: items.map((x) => ({ ...x, variantId: null })),
      customer: { name: c.name, phone: c.phone, email: `sample${(i % 3) + 1}@example.test` },
      shipping: { address: `${10 + i} Sample Road`, city: c.city, district: c.district, instructions: null },
      paymentMethod: "cod", idempotencyKey: `seed-${randomUUID()}`,
    }, undefined, `192.0.2.${10 + i}`))) as { orderId: string; orderNumber: string };
    ids.push(r);
  }
  const step = async (n: number, path: string[], reason?: string) => {
    for (const to of path) await admin("orders.updateStatus", { orderId: ids[n]!.orderId, to, reason: reason && ["cancelled", "returned", "delivery_failed"].includes(to) ? reason : null });
  };
  await step(1, ["confirmed", "processing", "packed", "dispatched", "out_for_delivery", "delivered"]);
  await step(2, ["confirmed", "processing", "packed", "dispatched"]);
  await admin("orders.setDelivery", { orderId: ids[2]!.orderId, courierName: "Domex", trackingNumber: "SAMPLE-0001", estimatedDeliveryDate: null });
  await step(3, ["cancelled"], "Sample: customer changed their mind");
  await step(4, ["confirmed"]);
  await admin("orders.recordAttempt", { orderId: ids[0]!.orderId, outcome: "no_answer", note: null });

  await fns.submitReview.run(req({ productId: "radiant-glow-serum", rating: 5, title: "Sample review", body: "Sample review text for local testing.", customerName: "Sample Customer B", orderNumber: ids[1]!.orderNumber, phone: "0770000002" }));
  await fns.submitReview.run(req({ productId: "cloud-cream", rating: 4, title: "", body: "Another sample review awaiting moderation.", customerName: "Sample Customer C", orderNumber: null, phone: null }));
  await fns.subscribeNewsletter.run(req({ email: "sample1@example.test", consent: true, source: "footer" }));
  console.log(`  ${ids.length} sample orders (various statuses), 2 pending reviews, 1 subscriber, ROUTINE10 bundle`);
}

async function main() {
  console.log(`Seeding emulators for ${project}…`);
  const existing = await db.collection("products").limit(1).get();
  if (!existing.empty) console.warn("  ! The emulator already has products; seed documents will be overwritten.");
  await seedCatalogue();
  const owner = await seedSuperAdmin();
  if (!values["no-activity"]) await seedActivity(owner.uid);
  console.log("\nSign in to the admin (http://localhost:5173/admin/login) with:");
  console.log(`  email:    ${owner.email}`);
  console.log(`  password: ${owner.password}   (random, emulator only — re-run the seed to get a new one)\n`);
}

main().then(() => process.exit(0)).catch((e) => {
  console.error("Seed failed:", e);
  process.exit(1);
});
