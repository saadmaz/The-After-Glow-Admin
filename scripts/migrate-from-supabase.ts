/**
 * One-off migration: legacy storefront database (Supabase Postgres) → Firestore.
 * Mapping rules live in scripts/lib/legacy.ts and docs/admin/FIRESTORE_DATA_MAPPING.md.
 *
 * Reads with the Supabase REST API using a SERVICE ROLE key from the environment (never pass it on
 * the command line, never commit it). Writes with the Firebase Admin SDK.
 *
 *   SUPABASE_URL=https://<ref>.supabase.co SUPABASE_SERVICE_ROLE_KEY=… \
 *   GOOGLE_APPLICATION_CREDENTIALS=/secure/path/sa.json \
 *     npm run migrate:supabase -- --project <firebase-project-id>            # dry run (default)
 *     npm run migrate:supabase -- --project <firebase-project-id> --commit   # write
 *
 * Options:
 *   --assets-dir <dir>   Storefront image assets to upload (default ../The-After-Glow/src/assets)
 *   --bucket <name>      Storage bucket (default <project>.firebasestorage.app)
 *   --only a,b           Subset of: products,settings,orders,newsletter
 *   --overwrite          Replace products/orders that already exist in Firestore (default: skip them)
 *   --force              Rebuild dashboard stats even if Firestore holds orders not from this migration
 *
 * Safe to re-run: documents keep their legacy IDs and existing ones are skipped unless --overwrite.
 */
import { existsSync, readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { initializeApp } from "firebase-admin/app";
import { getFirestore, type Firestore } from "firebase-admin/firestore";
import { getStorage } from "firebase-admin/storage";
import { DEFAULT_COURIER_TEMPLATES } from "../shared/courier";
import {
  buildCustomers, buildStats, categoryDocs, mapNewsletter, mapOrder, mapProduct, mapSettings,
  type ImageRef, type LegacyNewsletter, type LegacyOrder, type LegacyOrderItem, type LegacyProduct,
  type LegacyRelationship, type LegacySettings, type LegacyStatusHistory, type MappedOrder,
} from "./lib/legacy";

const { values } = parseArgs({
  options: {
    project: { type: "string" },
    commit: { type: "boolean", default: false },
    "assets-dir": { type: "string", default: "../The-After-Glow/src/assets" },
    bucket: { type: "string" },
    only: { type: "string" },
    overwrite: { type: "boolean", default: false },
    force: { type: "boolean", default: false },
  },
});
const project = values.project;
const SUPABASE_URL = process.env["SUPABASE_URL"]?.replace(/\/+$/, "");
const KEY = process.env["SUPABASE_SERVICE_ROLE_KEY"];
if (!project || !SUPABASE_URL || !KEY) {
  console.error("Usage: SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… npm run migrate:supabase -- --project <id> [--commit]");
  process.exit(1);
}
const STEPS = new Set((values.only ?? "products,settings,orders,newsletter").split(",").map((s) => s.trim()));
const COMMIT = values.commit!;
const bucketName = values.bucket ?? `${project}.firebasestorage.app`;

initializeApp({ projectId: project, storageBucket: bucketName });
const db = getFirestore();

// ── Supabase REST (PostgREST) ────────────────────────────────────────────────
async function fetchAll<T>(table: string, order?: string): Promise<T[]> {
  const out: T[] = [];
  const page = 1000;
  for (let from = 0; ; from += page) {
    const qs = new URLSearchParams({ select: "*" });
    if (order) qs.set("order", order);
    const res = await fetch(`${SUPABASE_URL}/rest/v1/${table}?${qs}`, {
      headers: { apikey: KEY!, Authorization: `Bearer ${KEY}`, Range: `${from}-${from + page - 1}`, "Range-Unit": "items", Accept: "application/json" },
    });
    // Never echo request headers: they contain the service key.
    if (res.status === 404) throw new Error(`Table "${table}" not found (has migration 0001/0002 been applied?)`);
    if (!res.ok) throw new Error(`Reading ${table} failed: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
    const rows = (await res.json()) as T[];
    out.push(...rows);
    if (rows.length < page) break;
  }
  return out;
}
async function fetchOptional<T>(table: string, order?: string): Promise<T[]> {
  try {
    return await fetchAll<T>(table, order);
  } catch (e) {
    console.warn(`  ! ${(e as Error).message} — skipping ${table}`);
    return [];
  }
}

// ── Firestore writes ─────────────────────────────────────────────────────────
type Write = { path: string; data: Record<string, unknown> };
async function commitWrites(firestore: Firestore, writes: Write[], label: string) {
  if (!COMMIT) {
    console.log(`  [dry run] would write ${writes.length} ${label}`);
    return;
  }
  const w = firestore.bulkWriter();
  w.onWriteError((err) => err.failedAttempts < 5);
  for (const x of writes) void w.set(firestore.doc(x.path), x.data);
  await w.close();
  console.log(`  wrote ${writes.length} ${label}`);
}
async function existingIds(collection: string, ids: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  for (let i = 0; i < ids.length; i += 300) {
    const snaps = await db.getAll(...ids.slice(i, i + 300).map((id) => db.collection(collection).doc(id)));
    for (const s of snaps) if (s.exists) out.add(s.id);
  }
  return out;
}

async function uploadImages(products: LegacyProduct[]): Promise<Map<string, ImageRef>> {
  const out = new Map<string, ImageRef>();
  const dir = resolve(values["assets-dir"]!);
  if (!existsSync(dir)) {
    console.warn(`  ! Assets dir ${dir} not found. Products will be migrated WITHOUT images; add them in the admin before editing those products.`);
    return out;
  }
  const keys = [...new Set(products.map((p) => p.image))];
  for (const key of keys) {
    const file = [".png", ".jpg", ".jpeg", ".webp"].map((ext) => join(dir, `${key}${ext}`)).find(existsSync);
    if (!file) {
      console.warn(`  ! No asset file for image key "${key}"`);
      continue;
    }
    const ext = file.slice(file.lastIndexOf(".") + 1).replace("jpg", "jpeg");
    const path = `products/legacy/${key}.${ext === "jpeg" ? "jpg" : ext}`;
    const object = getStorage().bucket().file(path);
    const [already] = await object.exists();
    // Re-runs reuse the uploaded file (and its download token) instead of uploading a duplicate.
    const existingToken = already ? String((await object.getMetadata())[0].metadata?.["firebaseStorageDownloadTokens"] ?? "").split(",")[0] : "";
    const token = existingToken || randomUUID();
    const host = process.env["FIREBASE_STORAGE_EMULATOR_HOST"];
    const base = host ? `http://${host}` : "https://firebasestorage.googleapis.com";
    const url = `${base}/v0/b/${bucketName}/o/${encodeURIComponent(path)}?alt=media&token=${token}`;
    out.set(key, { path, url, alt: "" });
    if (COMMIT && !existingToken) {
      const data = readFileSync(file);
      await object.save(data, { contentType: `image/${ext}`, metadata: { metadata: { firebaseStorageDownloadTokens: token }, cacheControl: "public, max-age=31536000" } });
      await db.collection("media").add({ path, url, folder: "products", contentType: `image/${ext}`, size: data.length, width: null, height: null, label: `${key} (migrated)`, alt: "", uploadedBy: "migration", createdAt: new Date() });
    }
  }
  console.log(`  ${COMMIT ? "images ready" : "[dry run] would upload"}: ${out.size} image(s) in gs://${bucketName}/products/legacy/`);
  return out;
}

// ── steps ────────────────────────────────────────────────────────────────────
async function migrateProducts(products: LegacyProduct[]) {
  console.log("\nProducts & categories");
  const rels = await fetchOptional<LegacyRelationship>("product_relationships", "product_id.asc,position.asc");
  const images = await uploadImages(products);
  const now = new Date();
  const cats = categoryDocs(products, now);
  const existingCats = await existingIds("categories", [...cats.keys()]);
  const existingProducts = await existingIds("products", products.map((p) => p.id));
  const writes: Write[] = [];
  for (const [id, doc] of cats) if (!existingCats.has(id)) writes.push({ path: `categories/${id}`, data: doc });
  let skipped = 0;
  for (const p of products) {
    if (existingProducts.has(p.id) && !values.overwrite) {
      skipped++;
      continue;
    }
    const doc = mapProduct(p, rels, images.get(p.image) ?? null);
    writes.push({ path: `products/${p.id}`, data: doc });
    const inv = doc["inventory"] as { track: boolean; stock: number };
    if (inv.track && inv.stock > 0)
      writes.push({ path: `inventoryMovements/migr-${p.id}`, data: { productId: p.id, productName: p.name, variantId: null, variantLabel: null, previous: 0, next: inv.stock, delta: inv.stock, reason: "correction", note: "Opening stock migrated from the previous store", orderId: null, actorId: "migration", actorRole: "system", createdAt: now } });
  }
  if (skipped) console.log(`  skipping ${skipped} product(s) already in Firestore (use --overwrite to replace)`);
  console.log(`  ${products.length} legacy products, ${rels.length} relationships, ${cats.size} categories`);
  await commitWrites(db, writes, "catalogue documents");
}

async function migrateSettings() {
  console.log("\nSettings");
  const rows = await fetchOptional<LegacySettings>("store_settings");
  const legacy = rows[0];
  if (!legacy) return console.warn("  ! No store_settings row; leaving settings unchanged.");
  const existing = (await db.doc("settings/public").get()).data();
  const settings = mapSettings(legacy, existing as never);
  const writes: Write[] = [{ path: "settings/public", data: settings as never }];
  const priv = await db.doc("settings/private").get();
  if (!priv.exists) writes.push({ path: "settings/private", data: { couriers: DEFAULT_COURIER_TEMPLATES, notificationEmails: [] } });
  console.log(`  free delivery from LKR ${settings.delivery.freeThreshold}, fee LKR ${settings.delivery.defaultFee}, COD ${settings.checkout.codEnabled ? "on" : "off"}, max ${settings.checkout.maxQtyPerItem}/item`);
  await commitWrites(db, writes, "settings documents");
}

async function migrateOrders(products: LegacyProduct[]) {
  console.log("\nOrders, customers & dashboard stats");
  const orders = await fetchAll<LegacyOrder>("orders", "created_at.asc");
  const items = await fetchOptional<LegacyOrderItem>("order_items", "order_id.asc");
  const history = await fetchOptional<LegacyStatusHistory>("order_status_history", "order_id.asc,created_at.asc");
  const productInfo = new Map(products.map((p) => [p.id, { categoryId: mapProduct(p, [], null)["categoryId"] as string, tracked: p.stock_quantity != null }]));
  const itemsByOrder = new Map<string, LegacyOrderItem[]>();
  for (const i of items) itemsByOrder.set(i.order_id, [...(itemsByOrder.get(i.order_id) ?? []), i]);
  const histByOrder = new Map<string, LegacyStatusHistory[]>();
  for (const h of history) histByOrder.set(h.order_id, [...(histByOrder.get(h.order_id) ?? []), h]);

  const mapped: MappedOrder[] = [];
  const failures: string[] = [];
  for (const o of orders) {
    try {
      mapped.push(mapOrder(o, itemsByOrder.get(o.id) ?? [], histByOrder.get(o.id) ?? [], productInfo));
    } catch (e) {
      failures.push(`${o.order_reference ?? o.id}: ${(e as Error).message}`);
    }
  }
  if (failures.length) {
    console.error(`  ✖ ${failures.length} order(s) could not be mapped:\n    ${failures.join("\n    ")}`);
    throw new Error("Fix the orders above (or the mapping) and re-run. Nothing was written for orders.");
  }

  // Stats are rebuilt from scratch, so refuse if Firestore already holds orders placed through Firebase.
  const total = (await db.collection("orders").count().get()).data().count;
  const migrated = (await db.collection("orders").where("migratedFrom", "==", "supabase").count().get()).data().count;
  const hasNative = total > migrated;
  if (hasNative && !values.force) throw new Error("Firestore already has orders placed through Firebase; rebuilding stats would drop them. Re-run with --force only if you understand the dashboard impact.");

  const existing = await existingIds("orders", mapped.map((m) => m.id));
  const writes: Write[] = [];
  let skipped = 0;
  for (const m of mapped) {
    if (existing.has(m.id) && !values.overwrite) {
      skipped++;
      continue;
    }
    writes.push({ path: `orders/${m.id}`, data: m.doc });
    m.events.forEach((e, i) => writes.push({ path: `orders/${m.id}/events/legacy-${String(i).padStart(3, "0")}`, data: e }));
  }
  for (const [id, doc] of buildCustomers(mapped)) writes.push({ path: `customers/${id}`, data: doc });
  const stats = buildStats(mapped);
  for (const [day, s] of stats) writes.push({ path: `stats/daily/days/${day}`, data: { ...s, updatedAt: new Date() } });

  const adjusted = mapped.filter((m) => m.paymentAdjusted).length;
  const byStatus = mapped.reduce<Record<string, number>>((a, m) => ((a[String(m.doc["status"])] = (a[String(m.doc["status"])] ?? 0) + 1), a), {});
  console.log(`  ${orders.length} orders (${items.length} item rows, ${history.length} history rows)`);
  console.log(`  by status: ${Object.entries(byStatus).map(([k, v]) => `${k} ${v}`).join(", ")}`);
  if (adjusted) console.log(`  ${adjusted} delivered COD order(s) had payment "pending" and are marked paid (cash collected on delivery)`);
  if (skipped) console.log(`  skipping ${skipped} order(s) already in Firestore (use --overwrite to replace)`);
  console.log(`  ${stats.size} day(s) of dashboard stats`);
  await commitWrites(db, writes, "order/customer/stats documents");
}

async function migrateNewsletter() {
  console.log("\nNewsletter");
  const rows = await fetchOptional<LegacyNewsletter>("newsletter_subscriptions", "created_at.asc");
  const writes = rows.map((r) => {
    const m = mapNewsletter(r);
    return { path: `newsletterSubscribers/${m.id}`, data: m.doc };
  });
  const subscribed = writes.filter((w) => w.data["status"] === "subscribed").length;
  console.log(`  ${rows.length} subscriber(s), ${subscribed} currently subscribed`);
  await commitWrites(db, writes, "newsletter documents");
}

async function main() {
  console.log(`${COMMIT ? "MIGRATING" : "DRY RUN (add --commit to write)"}: ${SUPABASE_URL} → Firestore project ${project}`);
  const products = await fetchAll<LegacyProduct>("products", "created_at.asc");
  if (STEPS.has("products")) await migrateProducts(products);
  if (STEPS.has("settings")) await migrateSettings();
  if (STEPS.has("orders")) await migrateOrders(products);
  if (STEPS.has("newsletter")) await migrateNewsletter();
  console.log(`\n${COMMIT ? "Done." : "Dry run complete — nothing was written."}`);
}

main().catch((e) => {
  console.error("\nMigration failed:", e instanceof Error ? e.message : e);
  process.exit(1);
});
