/**
 * End-to-end check of scripts/migrate-from-supabase.ts: a fake Supabase REST API serves legacy rows
 * (incl. awkward cases) and the script runs for real against the emulators. Run: npm run test:migration
 */
import { createServer } from "node:http";
import { exec } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { SEED_PRODUCTS, SEED_RELATIONSHIPS, SEED_SETTINGS } from "../../scripts/lib/legacy-seed";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const O1 = "aaaaaaaa-1111-2222-3333-444444444444"; // oldest order: no reference, jsonb items only
const O2 = "bbbbbbbb-1111-2222-3333-444444444444"; // delivered, payment still "pending"
const O3 = "cccccccc-1111-2222-3333-444444444444"; // delivered → returned → refunded
const tables: Record<string, unknown[]> = {
  products: SEED_PRODUCTS,
  product_relationships: SEED_RELATIONSHIPS,
  store_settings: [{ ...SEED_SETTINGS, whatsapp_number: "+94770000000" }],
  orders: [
    { id: O1, customer_name: "Legacy One", phone: "0771111111", email: "one@example.test", address: "1 Old Road", city: "Colombo", items: [{ id: "cloud-cream", name: "Cloud Moisture Cream", price: 7600, qty: 1 }], subtotal: 7600, delivery_fee: 400, total: 8000, payment_method: "cod", status: "cancelled", created_at: "2026-10-01T05:00:00Z", order_reference: null, payment_status: "void" },
    { id: O2, customer_name: "Legacy Two", phone: "077 222 2222", email: "two@example.test", address: "2 Lake Road", city: "Kandy", items: [], subtotal: 17800, delivery_fee: 0, total: 17800, payment_method: "cod", status: "delivered", created_at: "2026-10-05T05:00:00Z", order_reference: "AG-7K2M9QXR", payment_status: "pending", courier_name: "Domex", courier_tracking_ref: "DX123", estimated_delivery_date: "2026-10-08" },
    { id: O3, customer_name: "Legacy Two", phone: "+94772222222", email: "two@example.test", address: "2 Lake Road", city: "Kandy", items: [], subtotal: 4900, delivery_fee: 400, total: 5300, payment_method: "cod", status: "refunded", created_at: "2026-10-10T05:00:00Z", order_reference: "AG-QQ11WW22", payment_status: "refunded" },
  ],
  order_items: [
    { order_id: O2, product_id: "radiant-glow-serum", product_name: "Radiant Glow Serum", unit_price: 8900, quantity: 2, line_total: 17800 },
    { order_id: O3, product_id: null, product_name: "Discontinued Toner", unit_price: 4900, quantity: 1, line_total: 4900 },
  ],
  order_status_history: [
    { order_id: O1, from_status: null, to_status: "pending_confirmation", actor: "system:migration-0001", reason: "Backfilled", created_at: "2026-10-01T05:00:00Z" },
    { order_id: O1, from_status: "pending_confirmation", to_status: "cancelled", actor: "admin", reason: "No answer", created_at: "2026-10-02T05:00:00Z" },
    { order_id: O2, from_status: null, to_status: "pending_confirmation", actor: "customer", reason: "Order placed", created_at: "2026-10-05T05:00:00Z" },
    { order_id: O2, from_status: "pending_confirmation", to_status: "confirmed", actor: "admin", reason: null, created_at: "2026-10-05T08:00:00Z" },
    { order_id: O2, from_status: "confirmed", to_status: "processing", actor: "admin", reason: null, created_at: "2026-10-06T05:00:00Z" },
    { order_id: O2, from_status: "processing", to_status: "packed", actor: "admin", reason: null, created_at: "2026-10-06T06:00:00Z" },
    { order_id: O2, from_status: "packed", to_status: "dispatched", actor: "admin", reason: null, created_at: "2026-10-06T07:00:00Z" },
    { order_id: O2, from_status: "dispatched", to_status: "delivered", actor: "admin", reason: null, created_at: "2026-10-08T05:00:00Z" },
    { order_id: O3, from_status: null, to_status: "pending_confirmation", actor: "customer", reason: "Order placed", created_at: "2026-10-10T05:00:00Z" },
    { order_id: O3, from_status: "pending_confirmation", to_status: "confirmed", actor: "admin", reason: null, created_at: "2026-10-10T06:00:00Z" },
    { order_id: O3, from_status: "confirmed", to_status: "processing", actor: "admin", reason: null, created_at: "2026-10-10T07:00:00Z" },
    { order_id: O3, from_status: "processing", to_status: "packed", actor: "admin", reason: null, created_at: "2026-10-10T08:00:00Z" },
    { order_id: O3, from_status: "packed", to_status: "dispatched", actor: "admin", reason: null, created_at: "2026-10-11T05:00:00Z" },
    { order_id: O3, from_status: "dispatched", to_status: "delivered", actor: "admin", reason: null, created_at: "2026-10-12T05:00:00Z" },
    { order_id: O3, from_status: "delivered", to_status: "returned", actor: "admin", reason: "Damaged", created_at: "2026-10-14T05:00:00Z" },
    { order_id: O3, from_status: "returned", to_status: "refunded", actor: "admin", reason: null, created_at: "2026-10-15T05:00:00Z" },
  ],
  newsletter_subscriptions: [
    { email: "one@example.test", source: "footer", consented_at: "2026-09-01T00:00:00Z", unsubscribed_at: null, created_at: "2026-09-01T00:00:00Z" },
    { email: "gone@example.test", source: "checkout", consented_at: "2026-09-02T00:00:00Z", unsubscribed_at: "2026-09-20T00:00:00Z", created_at: "2026-09-02T00:00:00Z" },
  ],
};
let sawKey = true;
const server = createServer((req, res) => {
  const table = new URL(req.url!, "http://x").pathname.replace("/rest/v1/", "");
  if (req.headers["apikey"] !== "test-service-key") sawKey = false;
  const rows = tables[table];
  if (!rows) {
    res.writeHead(404).end("{}");
    return;
  }
  const [from] = String(req.headers["range"] ?? "0-999").split("-").map(Number);
  res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(rows.slice(from!, from! + 1000)));
});
await new Promise<void>((r) => server.listen(54329, r));

const env = { ...process.env, SUPABASE_URL: "http://127.0.0.1:54329", SUPABASE_SERVICE_ROLE_KEY: "test-service-key", FIREBASE_STORAGE_EMULATOR_HOST: "127.0.0.1:9199" };
const run = async (args: string) => (await promisify(exec)(`npx tsx scripts/migrate-from-supabase.ts --project demo-afterglow --bucket demo-afterglow.appspot.com ${args}`, { cwd: ROOT, env, encoding: "utf8" })).stdout;
console.log("=== dry run ===\n" + await run(""));
initializeApp({ projectId: "demo-afterglow" });
const db = getFirestore();
const check = (label: string, ok: boolean) => { console.log(`${ok ? "PASS" : "FAIL"} ${label}`); if (!ok) process.exitCode = 1; };
check("dry run writes nothing", (await db.collection("products").count().get()).data().count === 0);
console.log("=== commit ===\n" + await run("--commit"));
console.log("=== re-run (idempotent) ===\n" + await run("--commit"));

const p = (await db.doc("products/clarifying-gel").get()).data()!;
check("product price/salePrice", p["price"] === 5600 && p["salePrice"] === 4900);
check("product image uploaded", String(p["images"]?.[0]?.url).includes("products%2Flegacy%2Fskincare.png"));
check("relationships", JSON.stringify(p["related"]["completeRoutine"]) === JSON.stringify(["radiant-glow-serum", "cloud-cream"]));
check("4 categories", (await db.collection("categories").count().get()).data().count === 4);
const s = (await db.doc("settings/public").get()).data()!;
check("settings", s["delivery"].freeThreshold === 15000 && s["business"].whatsapp === "94770000000" && s["checkout"].maxQtyPerItem === 20);
const o1 = (await db.doc(`orders/${O1}`).get()).data()!;
check("old order reference + jsonb items", o1["orderNumber"] === "AG-AAAAAAAA" && o1["items"][0].productId === "cloud-cream" && o1["payment"].status === "unpaid");
const o2 = (await db.doc(`orders/${O2}`).get()).data()!;
check("delivered order keeps reference, courier, paid", o2["orderNumber"] === "AG-7K2M9QXR" && o2["courier"].trackingNumber === "DX123" && o2["payment"].status === "paid" && o2["estimatedDeliveryDate"] === "2026-10-08");
const o3 = (await db.doc(`orders/${O3}`).get()).data()!;
check("refunded → returned + refunded payment, deleted product kept", o3["status"] === "returned" && o3["payment"].status === "refunded" && o3["items"][0].productId === "deleted-product");
check("events (6 for O2, no duplicates on re-run)", (await db.collection(`orders/${O2}/events`).count().get()).data().count === 6);
const c = (await db.doc("customers/p_94772222222").get()).data()!;
check("customer merged by phone, spend = delivered only", c["orderCount"] === 2 && c["totalSpent"] === 17800);
const d8 = (await db.doc("stats/daily/days/2026-10-08").get()).data()!;
const d14 = (await db.doc("stats/daily/days/2026-10-14").get()).data()!;
const d2 = (await db.doc("stats/daily/days/2026-10-02").get()).data()!;
check("stats: revenue on delivery day, reversed on return day, cancellations", d8["revenue"] === 17800 && d14["revenue"] === -5300 && d2["cancelledCount"] === 1);
const n = await db.collection("newsletterSubscribers").get();
check("newsletter status", n.docs.filter((d) => d.get("status") === "subscribed").length === 1 && n.size === 2);
check("re-run did not duplicate media records", (await db.collection("media").count().get()).data().count === 4);
check("service key sent on every request", sawKey);
server.close();
