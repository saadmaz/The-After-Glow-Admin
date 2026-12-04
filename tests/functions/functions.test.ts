/**
 * Integration tests for the trusted backend, run against the Firestore + Auth emulators:
 *   npm run test:functions
 * Handlers are invoked through the real callable wrappers (`fn.run`) so auth, permission checks,
 * validation, transactions and audit logging are all exercised.
 */
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { permissionsForRole, type Role } from "../../shared/permissions";

process.env["GCLOUD_PROJECT"] ??= "demo-afterglow";
const { db, auth } = await import("../../functions/src/lib/firebase");
const fns = await import("../../functions/src/index");
const { runSchedules } = await import("../../functions/src/scheduled/publishing");

type Req = Parameters<typeof fns.admin.run>[0];
const req = (data: unknown, authCtx: Req["auth"] = undefined, ip = "203.0.113.7"): Req =>
  ({ data, auth: authCtx, rawRequest: { headers: { "x-forwarded-for": `198.51.100.1, ${ip}` } } as never, acceptsStreaming: false }) as Req;
const adminAuth = (uid: string, role: Role, cv = 1) => ({ uid, token: { admin: true, role, perms: permissionsForRole(role), cv, email: `${uid}@ag.lk` } as never, rawToken: "" });
const callAdmin = (uid: string, role: Role, action: string, data: unknown) => fns.admin.run(req({ action, data }, adminAuth(uid, role)));
const code = async (p: Promise<unknown>) => {
  try {
    await p;
    return "ok";
  } catch (e) {
    return (e as { code?: string }).code ?? String(e);
  }
};

const settings = { business: { name: "The After Glow" }, delivery: { enabled: true, freeThreshold: 15000, defaultFee: 400, districtFees: {}, cityFees: {} }, checkout: { codEnabled: true, requireEmail: false, requireDistrict: false } };
const product = (over: Record<string, unknown> = {}) => ({
  name: "Radiant Glow Serum", status: "published", price: 8900, salePrice: null, categoryId: "skincare", categoryName: "Skincare",
  availability: "in_stock", inventory: { track: true, stock: 3, lowStockThreshold: 1 }, hasVariants: false, variants: [], images: [{ path: "products/a.webp", url: "https://x/a.webp", alt: "" }],
  description: "x", ...over,
});
const orderInput = (over: Record<string, unknown> = {}) => ({
  items: [{ productId: "serum", variantId: null, qty: 2 }],
  customer: { name: "Nimali Perera", phone: "077 123 4567", email: "" },
  shipping: { address: "12 Temple Road", city: "Kandy", district: "Kandy", instructions: null },
  paymentMethod: "cod", idempotencyKey: `key-${Math.random().toString(36).slice(2)}-xxxxxxxx`, ...over,
});

async function clear() {
  await fetch(`http://${process.env["FIRESTORE_EMULATOR_HOST"]}/emulator/v1/projects/${process.env["GCLOUD_PROJECT"]}/databases/(default)/documents`, { method: "DELETE" });
}
async function seedAdmin(uid: string, role: Role, extra: Record<string, unknown> = {}) {
  await db.doc(`adminUsers/${uid}`).set({ email: `${uid}@ag.lk`, displayName: uid, role, disabled: false, claimsVersion: 1, ...extra });
}

beforeAll(() => {
  if (!process.env["FIRESTORE_EMULATOR_HOST"]) throw new Error("Run via `npm run test:functions` (needs the emulators).");
});
beforeEach(async () => {
  await clear();
  await db.doc("settings/public").set(settings);
  await db.doc("categories/skincare").set({ name: "Skincare", status: "active", parentId: null });
  await db.doc("products/serum").set(product());
  await seedAdmin("boss", "super_admin");
  await seedAdmin("om", "order_manager");
  await seedAdmin("im", "inventory_manager");
});

describe("placeOrder (storefront checkout)", () => {
  it("prices on the server, takes stock, records the customer, stats and history", async () => {
    const r = (await fns.placeOrder.run(req(orderInput({ items: [{ productId: "serum", qty: 2, price: 1 }], total: 1 })))) as { orderId: string; total: number; orderNumber: string };
    expect(r.total).toBe(8900 * 2); // 17,800 is over the 15,000 free-delivery threshold
    expect(r.orderNumber).toMatch(/^AG-[0-9A-HJKMNP-TV-Z]{8}$/); // legacy alphabet: no I, L, O, U
    const o = (await db.doc(`orders/${r.orderId}`)).get();
    const order = (await o).data()!;
    expect(order["status"]).toBe("pending_confirmation");
    expect(order["payment"]).toEqual({ method: "cod", status: "unpaid" });
    expect((await db.doc("products/serum").get()).get("inventory.stock")).toBe(1);
    expect((await db.collection("inventoryMovements").get()).docs[0]!.get("delta")).toBe(-2);
    const cust = await db.doc("customers/p_94771234567").get();
    expect(cust.get("orderCount")).toBe(1);
    const stats = (await db.collection("stats/daily/days").get()).docs[0]!.data();
    expect(stats["ordersPlaced"]).toBe(1);
    expect(stats["revenue"]).toBeUndefined(); // a placed COD order is not revenue
    expect(stats["productUnits"]["serum"]).toBe(2);
  });
  it("refuses to oversell and leaves stock untouched", async () => {
    expect(await code(fns.placeOrder.run(req(orderInput({ items: [{ productId: "serum", qty: 4 }] }))))).toBe("failed-precondition");
    expect((await db.doc("products/serum").get()).get("inventory.stock")).toBe(3);
  });
  it("never sells drafts", async () => {
    await db.doc("products/serum").update({ status: "draft" });
    expect(await code(fns.placeOrder.run(req(orderInput())))).toBe("failed-precondition");
  });
  it("concurrent checkouts can't take the same last units", async () => {
    const results = await Promise.all([1, 2, 3].map(() => code(fns.placeOrder.run(req(orderInput({ items: [{ productId: "serum", qty: 2 }] }))))));
    expect(results.filter((r) => r === "ok")).toHaveLength(1);
    expect((await db.doc("products/serum").get()).get("inventory.stock")).toBe(1);
  });
  it("is idempotent for retried submissions", async () => {
    const input = orderInput({ items: [{ productId: "serum", qty: 1 }] });
    const a = (await fns.placeOrder.run(req(input))) as { orderId: string };
    const b = (await fns.placeOrder.run(req(input))) as { orderId: string; duplicate: boolean };
    expect(b.orderId).toBe(a.orderId);
    expect(b.duplicate).toBe(true);
    expect((await db.collection("orders").get()).size).toBe(1);
  });
  it("validates discount codes and per-customer limits on the server", async () => {
    await db.doc("discounts/GLOW10").set({ code: "GLOW10", description: "10% off", type: "percent", value: 10, kind: "standard", eligibleProductIds: [], eligibleCategoryIds: [], eligibleCollectionIds: [], minOrderValue: 0, automatic: false, active: true, usageLimit: 10, usageCount: 0, perCustomerLimit: 1 });
    const r = (await fns.placeOrder.run(req(orderInput({ items: [{ productId: "serum", qty: 1 }], discountCode: "glow10" })))) as { total: number };
    expect(r.total).toBe(8900 - 890 + 400);
    expect((await db.doc("discounts/GLOW10").get()).get("usageCount")).toBe(1);
    expect(await code(fns.placeOrder.run(req(orderInput({ items: [{ productId: "serum", qty: 1 }], discountCode: "GLOW10" }))))).toBe("invalid-argument");
  });
  it("enforces the per-item quantity limit from settings", async () => {
    await db.doc("products/serum").update({ "inventory.stock": 50 });
    await db.doc("settings/public").set({ ...settings, checkout: { ...settings.checkout, maxQtyPerItem: 5 } });
    expect(await code(fns.placeOrder.run(req(orderInput({ items: [{ productId: "serum", qty: 3 }, { productId: "serum", qty: 3 }] }))))).toBe("failed-precondition");
    expect(await code(fns.placeOrder.run(req(orderInput({ items: [{ productId: "serum", qty: 5 }] }))))).toBe("ok");
  });
  it("gift sets excluded from free delivery still pay the fee", async () => {
    await db.doc("products/set").set(product({ name: "Glow Ritual Set", price: 24500, categoryId: "gift-sets", countsTowardFreeDelivery: false }));
    const r = (await fns.quoteCart.run(req({ items: [{ productId: "set", qty: 1 }], discountCode: null, giftBoxId: null, city: "Kandy", district: null, customerPhone: null }))) as { deliveryFee: number; freeDeliveryRemaining: number };
    expect(r.deliveryFee).toBe(400);
    expect(r.freeDeliveryRemaining).toBe(15000);
  });
  it("uses the free-delivery threshold from settings", async () => {
    await db.doc("products/serum").update({ price: 16000 });
    const r = (await fns.placeOrder.run(req(orderInput({ items: [{ productId: "serum", qty: 1 }] })))) as { total: number };
    expect(r.total).toBe(16000);
  });
});

describe("public abuse limits & order tracking", () => {
  it("limits order attempts per caller (5 per 10 minutes), keyed on the proxy-appended IP", async () => {
    await db.doc("products/serum").update({ "inventory.stock": 100 });
    for (let i = 0; i < 5; i++) expect(await code(fns.placeOrder.run(req(orderInput({ items: [{ productId: "serum", qty: 1 }] }))))).toBe("ok");
    expect(await code(fns.placeOrder.run(req(orderInput({ items: [{ productId: "serum", qty: 1 }] }))))).toBe("resource-exhausted");
    expect(await code(fns.placeOrder.run(req(orderInput({ items: [{ productId: "serum", qty: 1 }] }), undefined, "203.0.113.99")))).toBe("ok");
    const limits = await db.collection("rateLimits").get();
    expect(JSON.stringify(limits.docs.map((d) => [d.id, d.data()]))).not.toContain("203.0.113"); // no raw IPs stored
  });
  it("tracks an order by reference + phone, tolerating how customers type them", async () => {
    const { orderNumber } = (await fns.placeOrder.run(req(orderInput({ items: [{ productId: "serum", qty: 1 }] })))) as { orderNumber: string };
    const r = (await fns.trackOrder.run(req({ reference: ` #${orderNumber.toLowerCase().replace("-", " ")} `, phone: "+94 77 123 4567" }))) as any;
    expect(r.found).toBe(true);
    expect(r.order).toMatchObject({ orderNumber, status: "pending_confirmation", city: "Kandy", total: 9300, items: [{ name: "Radiant Glow Serum", qty: 1 }] });
    expect(r.order.history[0].status).toBe("pending_confirmation");
    const json = JSON.stringify(r);
    expect(json).not.toContain("Temple Road"); // no address
    expect(json).not.toContain("Nimali"); // no name
  });
  it("gives the same answer for a wrong phone or unknown reference, and rate-limits guessing", async () => {
    const { orderNumber } = (await fns.placeOrder.run(req(orderInput({ items: [{ productId: "serum", qty: 1 }] })))) as { orderNumber: string };
    const wrongPhone = await fns.trackOrder.run(req({ reference: orderNumber, phone: "0779999999" }, undefined, "203.0.113.50"));
    const unknown = await fns.trackOrder.run(req({ reference: "AG-00000000", phone: "0771234567" }, undefined, "203.0.113.50"));
    expect(wrongPhone).toEqual({ found: false, reason: "not_found" });
    expect(unknown).toEqual(wrongPhone);
    // Per-reference limit (8 / 15 min) applies even across many callers: lookups 9+ are refused.
    for (let i = 0; i < 7; i++) await fns.trackOrder.run(req({ reference: orderNumber, phone: "0779999999" }, undefined, `203.0.113.${60 + i}`));
    expect(await fns.trackOrder.run(req({ reference: orderNumber, phone: "0771234567" }, undefined, "203.0.113.80"))).toEqual({ found: false, reason: "rate_limited" });
  });
});

describe("admin dispatcher: authentication and authorisation", () => {
  const save = { id: "new-cream", isNew: true, name: "Cream", sku: "", shortDescription: "", description: "Rich cream", howToUse: "", categoryId: "skincare", productType: "skincare", brand: null, tags: [], benefits: [], price: 5000, salePrice: null, taxIncluded: true, showDiscountBadge: true, inventory: { track: true, initialStock: 4, lowStockThreshold: 1 }, availability: "in_stock", images: [], video: null, flags: { featured: false, bestseller: false, newArrival: true }, skincare: null, fragrance: null, hasVariants: false, variants: [], countsTowardFreeDelivery: true, related: { completeRoutine: ["serum"], pairsWith: [], frequentlyBoughtTogether: [], similar: [] } };

  it("rejects unauthenticated callers and customers", async () => {
    expect(await code(fns.admin.run(req({ action: "products.save", data: save })))).toBe("unauthenticated");
    expect(await code(fns.admin.run(req({ action: "products.save", data: save }, { uid: "c", token: { email: "c@x" } as never, rawToken: "" })))).toBe("permission-denied");
  });
  it("rejects a forged admin claim with no adminUsers record", async () => {
    expect(await code(callAdmin("intruder", "super_admin", "products.save", save))).toBe("permission-denied");
  });
  it("rejects disabled admins immediately even with a valid token", async () => {
    await seedAdmin("gone", "admin", { disabled: true });
    expect(await code(callAdmin("gone", "admin", "products.save", save))).toBe("permission-denied");
  });
  it("rejects stale claims after a role change", async () => {
    await seedAdmin("demoted", "review_moderator", { claimsVersion: 2 });
    expect(await code(callAdmin("demoted", "admin", "products.save", save))).toBe("failed-precondition");
  });
  it("enforces role permissions server-side", async () => {
    expect(await code(callAdmin("om", "order_manager", "products.save", save))).toBe("permission-denied");
    expect(await code(callAdmin("om", "order_manager", "team.invite", { email: "x@y.lk", displayName: "X", role: "super_admin" }))).toBe("permission-denied");
    expect(await code(callAdmin("im", "inventory_manager", "settings.savePublic", settings))).toBe("permission-denied");
  });
  it("validates input and rejects unknown actions", async () => {
    expect(await code(callAdmin("boss", "super_admin", "products.save", { ...save, price: -5 }))).toBe("invalid-argument");
    expect(await code(callAdmin("boss", "super_admin", "db.dropEverything", {}))).toBe("invalid-argument");
  });
  it("creates products as drafts, records opening stock and audits", async () => {
    await callAdmin("boss", "super_admin", "products.save", save);
    const p = await db.doc("products/new-cream").get();
    expect(p.get("status")).toBe("draft");
    expect(p.get("inventory.stock")).toBe(4);
    expect((await db.collection("inventoryMovements").where("productId", "==", "new-cream").get()).size).toBe(1);
    const logs = await db.collection("adminAuditLogs").where("targetId", "==", "new-cream").get();
    expect(logs.docs[0]!.get("action")).toBe("product.created");
    expect(logs.docs[0]!.get("actorRole")).toBe("super_admin");
  });
  it("stores origin, authenticity and best-seller rank, and makes origin and batch searchable", async () => {
    const extras = { origin: "Korea", authenticity: { boughtFrom: "Olive Young, Seoul", batch: "AB-123", expiry: "03 / 2027" }, bestsellerRank: 2 };
    await callAdmin("boss", "super_admin", "products.save", { ...save, ...extras, flags: { ...save.flags, bestseller: true } });
    const p = await db.doc("products/new-cream").get();
    expect(p.get("origin")).toBe("Korea");
    expect(p.get("authenticity")).toEqual(extras.authenticity);
    expect(p.get("bestsellerRank")).toBe(2);
    expect(p.get("searchTokens")).toEqual(expect.arrayContaining(["korea", "ab-123"]));
    const log = (await db.collection("adminAuditLogs").where("targetId", "==", "new-cream").get()).docs[0]!;
    expect(log.get("changes.authenticity.to")).toEqual(extras.authenticity);
  });
  it("defaults the new fields for old inputs and drops the rank when not a bestseller", async () => {
    await callAdmin("boss", "super_admin", "products.save", save);
    let p = await db.doc("products/new-cream").get();
    expect(p.get("origin")).toBe("");
    expect(p.get("authenticity")).toEqual({ boughtFrom: "", batch: "", expiry: "" });
    expect(p.get("bestsellerRank")).toBeNull();
    await callAdmin("boss", "super_admin", "products.save", { ...save, isNew: false, bestsellerRank: 4 });
    p = await db.doc("products/new-cream").get();
    expect(p.get("bestsellerRank")).toBeNull();
  });
  it("rejects a malformed expiry or rank", async () => {
    expect(await code(callAdmin("boss", "super_admin", "products.save", { ...save, authenticity: { expiry: "3/27" } }))).toBe("invalid-argument");
    expect(await code(callAdmin("boss", "super_admin", "products.save", { ...save, bestsellerRank: 0 }))).toBe("invalid-argument");
  });
  it("won't create a collection with an automatic collection id", async () => {
    const col = { id: "offers", isNew: true, name: "Offers", description: "", banner: null, productIds: [], displayOrder: 0, featured: false, status: "draft", publishAt: null, unpublishAt: null };
    expect(await code(callAdmin("boss", "super_admin", "collections.save", col))).toBe("invalid-argument");
    expect(await code(callAdmin("boss", "super_admin", "collections.save", { ...col, id: "summer-edit" }))).toBe("ok");
  });
  it("won't publish a product with no images", async () => {
    await callAdmin("boss", "super_admin", "products.save", save);
    expect(await code(callAdmin("boss", "super_admin", "products.setStatus", { ids: ["new-cream"], status: "published" }))).toBe("failed-precondition");
  });
  it("a super admin can't change their own role", async () => {
    expect(await code(callAdmin("boss", "super_admin", "team.setRole", { uid: "boss", role: "admin" }))).toBe("failed-precondition");
  });
});

describe("order status management", () => {
  async function newOrder(qty = 2) {
    return ((await fns.placeOrder.run(req(orderInput({ items: [{ productId: "serum", qty }] })))) as { orderId: string }).orderId;
  }
  it("enforces valid transitions", async () => {
    const id = await newOrder();
    expect(await code(callAdmin("om", "order_manager", "orders.updateStatus", { orderId: id, to: "delivered", reason: null }))).toBe("failed-precondition");
  });
  it("requires a reason to cancel, then restocks and logs history", async () => {
    const id = await newOrder();
    expect(await code(callAdmin("om", "order_manager", "orders.updateStatus", { orderId: id, to: "cancelled", reason: null }))).toBe("invalid-argument");
    await callAdmin("om", "order_manager", "orders.updateStatus", { orderId: id, to: "cancelled", reason: "Customer declined on call" });
    expect((await db.doc("products/serum").get()).get("inventory.stock")).toBe(3);
    const events = await db.collection(`orders/${id}/events`).where("type", "==", "status_change").get();
    expect(events.docs[0]!.data()).toMatchObject({ from: "pending_confirmation", to: "cancelled", reason: "Customer declined on call", actorId: "om", actorRole: "order_manager" });
  });
  it("delivery marks COD paid and books revenue; a later return reverses it", async () => {
    const id = await newOrder(1);
    for (const to of ["confirmed", "processing", "packed", "dispatched", "delivered"]) await callAdmin("om", "order_manager", "orders.updateStatus", { orderId: id, to, reason: null });
    const o = await db.doc(`orders/${id}`).get();
    expect(o.get("payment.status")).toBe("paid");
    let day = (await db.collection("stats/daily/days").get()).docs[0]!.data();
    expect(day["revenue"]).toBe(8900 + 400);
    await callAdmin("om", "order_manager", "orders.updateStatus", { orderId: id, to: "returned", reason: "Damaged in transit" });
    day = (await db.collection("stats/daily/days").get()).docs[0]!.data();
    expect(day["revenue"]).toBe(0);
    expect((await db.doc(`orders/${id}`).get()).get("payment.status")).toBe("refunded");
    expect((await db.doc("products/serum").get()).get("inventory.stock")).toBe(3);
  });
  it("logging a confirmation attempt does not confirm the order", async () => {
    const id = await newOrder(1);
    await callAdmin("om", "order_manager", "orders.recordAttempt", { orderId: id, outcome: "no_answer", note: null });
    const o = await db.doc(`orders/${id}`).get();
    expect(o.get("status")).toBe("pending_confirmation");
    expect(o.get("confirmationAttempts")).toBe(1);
  });
  it("exports courier CSV and refuses roles without orders.export", async () => {
    const id = await newOrder(1);
    await callAdmin("om", "order_manager", "orders.updateStatus", { orderId: id, to: "confirmed", reason: null });
    const r = (await callAdmin("om", "order_manager", "orders.export", { orderIds: [id], templateId: "domex", markCourier: true })) as { csv: string; count: number };
    expect(r.count).toBe(1);
    expect(r.csv).toContain("Nimali Perera");
    expect(r.csv).toContain(",9300,");
    expect((await db.doc(`orders/${id}`).get()).get("courier.name")).toBe("Domex");
    expect(await code(callAdmin("im", "inventory_manager", "orders.export", { orderIds: [id], templateId: "domex", markCourier: false }))).toBe("permission-denied");
  });
});

describe("delivery details", () => {
  it("saves courier, tracking and ETA with history + audit; rejects bad input and other roles", async () => {
    const { orderId } = (await fns.placeOrder.run(req(orderInput({ items: [{ productId: "serum", qty: 1 }] })))) as { orderId: string };
    await callAdmin("om", "order_manager", "orders.setDelivery", { orderId, courierName: "Domex", trackingNumber: "DX-123/4", estimatedDeliveryDate: "2026-12-10" });
    const o = await db.doc(`orders/${orderId}`).get();
    expect(o.get("courier")).toMatchObject({ name: "Domex", trackingNumber: "DX-123/4" });
    expect(o.get("estimatedDeliveryDate")).toBe("2026-12-10");
    expect((await db.collection(`orders/${orderId}/events`).where("type", "==", "courier").get()).size).toBe(1);
    expect((await db.collection("adminAuditLogs").where("action", "==", "order.delivery_updated").get()).size).toBe(1);
    expect(await code(callAdmin("om", "order_manager", "orders.setDelivery", { orderId, courierName: null, trackingNumber: "<script>", estimatedDeliveryDate: null }))).toBe("invalid-argument");
    expect(await code(callAdmin("im", "inventory_manager", "orders.setDelivery", { orderId, courierName: null, trackingNumber: null, estimatedDeliveryDate: null }))).toBe("permission-denied");
  });
});

describe("inventory adjustments", () => {
  it("prevents negative stock", async () => {
    expect(await code(callAdmin("im", "inventory_manager", "inventory.adjust", { productId: "serum", variantId: null, mode: "delta", amount: -4, reason: "damaged", note: null }))).toBe("failed-precondition");
    expect((await db.doc("products/serum").get()).get("inventory.stock")).toBe(3);
  });
  it("concurrent adjustments stay consistent", async () => {
    const results = await Promise.all([1, 2, 3].map(() => code(callAdmin("im", "inventory_manager", "inventory.adjust", { productId: "serum", variantId: null, mode: "delta", amount: -1, reason: "damaged", note: null }))));
    expect(results.every((r) => r === "ok")).toBe(true);
    const p = await db.doc("products/serum").get();
    expect(p.get("inventory.stock")).toBe(0);
    expect(p.get("availability")).toBe("out_of_stock");
    const moves = (await db.collection("inventoryMovements").get()).docs.map((d) => d.data());
    expect(moves).toHaveLength(3);
    expect(moves.every((m) => m["next"] === m["previous"] - 1)).toBe(true);
  });
});

describe("content publishing and scheduling", () => {
  it("drafts don't touch the published homepage until publish", async () => {
    const data = { hero: [], sections: [{ id: "s1", type: "bestsellers", enabled: true, eyebrow: "", heading: "Bestsellers", text: "", productIds: [], collectionId: null, image: null, cta: { label: "Shop", href: "javascript:alert(1)" } }] };
    expect(await code(callAdmin("boss", "super_admin", "content.saveDraft", { key: "homepage", data }))).toBe("invalid-argument");
    data.sections[0]!.cta = { label: "Shop", href: "/shop" };
    await callAdmin("boss", "super_admin", "content.saveDraft", { key: "homepage", data });
    expect((await db.doc("contentPublished/homepage").get()).exists).toBe(false);
    await callAdmin("boss", "super_admin", "content.publish", { key: "homepage" });
    const pub = await db.doc("contentPublished/homepage").get();
    expect(pub.get("version")).toBe(1);
    expect(pub.get("data.sections")[0].heading).toBe("Bestsellers");
    expect((await db.doc("contentVersions/homepage/versions/1").get()).exists).toBe(true);
  });
  it("page rich text is sanitised before saving", async () => {
    const body = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Hi", marks: [{ type: "link", attrs: { href: "javascript:x" } }] }] }, { type: "iframe" }] };
    await callAdmin("boss", "super_admin", "content.saveDraft", { key: "page_faq", data: { title: "FAQ", intro: "", sections: [{ id: "1", heading: "Q", body, image: null, quote: null }], cta: null, seo: { title: "", description: "", canonicalUrl: null } } });
    const saved = (await db.doc("contentDrafts/page_faq").get()).get("data.sections")[0].body;
    expect(saved).toEqual({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Hi" }] }] });
  });
  it("scheduler publishes due articles and expires ended banners", async () => {
    const past = new Date(Date.now() - 60_000);
    await db.doc("journalArticles/a1").set({ title: "A", status: "scheduled", publishAt: past });
    await db.doc("banners/b1").set({ title: "Sale", status: "active", endAt: past });
    const r = await runSchedules();
    expect(r).toMatchObject({ articles: 1, bannersExpired: 1 });
    expect((await db.doc("journalArticles/a1").get()).get("status")).toBe("published");
    expect((await db.doc("banners/b1").get()).get("status")).toBe("expired");
  });
});

describe("newsletter & reviews (public)", () => {
  it("subscribes with explicit consent only", async () => {
    expect(await code(fns.subscribeNewsletter.run(req({ email: "a@b.lk", consent: false })))).toBe("invalid-argument");
    await fns.subscribeNewsletter.run(req({ email: "A@B.lk", consent: true }));
    const subs = await db.collection("newsletterSubscribers").get();
    expect(subs.docs[0]!.data()).toMatchObject({ email: "a@b.lk", status: "subscribed", consent: { given: true } });
  });
  it("placing an order never subscribes the customer", async () => {
    await fns.placeOrder.run(req(orderInput({ items: [{ productId: "serum", qty: 1 }], customer: { name: "Ann", phone: "0771111111", email: "ann@x.lk" } })));
    expect((await db.collection("newsletterSubscribers").get()).size).toBe(0);
  });
  it("reviews start pending and are only verified with a delivered order", async () => {
    const r = (await fns.submitReview.run(req({ productId: "serum", rating: 5, title: "", body: "Lovely serum, works well", customerName: "Ann", orderNumber: "AG-NOPE", phone: "0771234567" }))) as { verifiedPurchase: boolean };
    expect(r.verifiedPurchase).toBe(false);
    const rev = (await db.collection("reviews").get()).docs[0]!;
    expect(rev.get("status")).toBe("pending");
    await callAdmin("boss", "super_admin", "reviews.moderate", { id: rev.id, to: "approved", reason: null });
    expect((await db.doc("products/serum").get()).get("rating")).toEqual({ count: 1, sum: 5 });
  });
});

describe("team", () => {
  it("invites set claims from the server and return a setup link", async () => {
    const r = (await callAdmin("boss", "super_admin", "team.invite", { email: "Writer@AG.lk", displayName: "Writer", role: "content_manager" })) as { uid: string; link: string };
    expect(r.link).toMatch(/^http/);
    const user = await auth.getUser(r.uid);
    expect(user.customClaims).toMatchObject({ admin: true, role: "content_manager", cv: 1 });
    expect(user.customClaims?.["perms"]).toEqual(permissionsForRole("content_manager"));
    expect((await db.doc(`adminUsers/${r.uid}`).get()).get("email")).toBe("writer@ag.lk");
    await auth.deleteUser(r.uid);
  });
});
