import { describe, expect, it } from "vitest";
import { productInput } from "../../shared/schemas";
import { buildCustomers, buildStats, categoryDocs, mapNewsletter, mapOrder, mapPayment, mapProduct, mapSettings, mapStatus, type LegacyOrder, type LegacyStatusHistory } from "./legacy";
import { SEED_PRODUCTS, SEED_RELATIONSHIPS, SEED_SETTINGS } from "./legacy-seed";

const img = { path: "products/legacy/skincare.png", url: "https://example.test/skincare.png", alt: "" };

describe("legacy products", () => {
  it("maps the legacy 'original_price' (higher, was-price) to price + salePrice", () => {
    const gel = mapProduct(SEED_PRODUCTS.find((p) => p.id === "clarifying-gel")!, [], img);
    expect(gel).toMatchObject({ price: 5600, salePrice: 4900, categoryId: "skincare", productType: "skincare", status: "published" });
    const serum = mapProduct(SEED_PRODUCTS[0]!, [], img);
    expect(serum).toMatchObject({ price: 8900, salePrice: null });
  });
  it("leaves origin, authenticity and best-seller rank empty for staff to fill", () => {
    expect(mapProduct(SEED_PRODUCTS[0]!, [], img)).toMatchObject({ origin: "", authenticity: { boughtFrom: "", batch: "", expiry: "" }, bestsellerRank: null });
  });
  it("keeps stock tracking only where the legacy row had a stock count", () => {
    expect(mapProduct(SEED_PRODUCTS.find((p) => p.id === "white-tea-mist")!, [], img)["inventory"]).toEqual({ track: false, stock: 0, lowStockThreshold: 5 });
    expect(mapProduct(SEED_PRODUCTS.find((p) => p.id === "silk-body-oil")!, [], img)).toMatchObject({ availability: "out_of_stock", inventory: { track: true, stock: 0 } });
  });
  it("carries recommendations in position order, by kind", () => {
    const p = mapProduct(SEED_PRODUCTS.find((p) => p.id === "clarifying-gel")!, SEED_RELATIONSHIPS, img);
    expect(p["related"]).toEqual({ completeRoutine: ["radiant-glow-serum", "cloud-cream"], pairsWith: [], frequentlyBoughtTogether: [], similar: [] });
  });
  it("produces documents the admin product schema accepts on the next save", () => {
    for (const row of SEED_PRODUCTS) {
      const d = mapProduct(row, SEED_RELATIONSHIPS, img) as Record<string, any>;
      const asInput = { ...d, id: row.id, isNew: false, inventory: { track: d.inventory.track, initialStock: 0, lowStockThreshold: 5 } };
      const r = productInput.safeParse(asInput);
      expect(r.success, `${row.id}: ${r.success ? "" : JSON.stringify(r.error.issues)}`).toBe(true);
    }
  });
  it("creates the four storefront categories in storefront order", () => {
    const cats = categoryDocs(SEED_PRODUCTS, new Date());
    expect([...cats.keys()]).toEqual(["skincare", "fragrance", "body-care", "gift-sets"]);
    expect(cats.get("body-care")).toMatchObject({ name: "Body Care", productType: "body", displayOrder: 20 });
  });
});

describe("legacy settings", () => {
  it("maps store_settings and never invents business details", () => {
    const s = mapSettings({ ...SEED_SETTINGS, whatsapp_number: "+94771234567" }, undefined);
    expect(s.delivery).toMatchObject({ freeThreshold: 15000, defaultFee: 400, estimatedMessage: "2–4 working days" });
    expect(s.checkout).toMatchObject({ codEnabled: true, maxQtyPerItem: 20, requireEmail: true });
    expect(s.business).toMatchObject({ name: "The After Glow", whatsapp: "94771234567", email: "", phone: "", address: "" });
  });
  it("keeps details already entered in the admin", () => {
    const s = mapSettings(SEED_SETTINGS, { business: { name: "The After Glow", logo: null, email: "hello@x.lk", phone: "011", whatsapp: "9477", address: "Colombo", social: { instagram: "", facebook: "", tiktok: "" } } });
    expect(s.business.email).toBe("hello@x.lk");
    expect(s.business.whatsapp).toBe("9477");
  });
});

describe("legacy orders", () => {
  const order = (over: Partial<LegacyOrder> = {}): LegacyOrder => ({
    id: "3f2a9c1e-1111-2222-3333-444455556666", customer_name: "Nimali Perera", phone: "077 123 4567", email: "n@x.lk",
    address: "12 Temple Rd", city: "Kandy", items: null, subtotal: 8900, delivery_fee: 400, total: 9300, payment_method: "cod",
    status: "pending_confirmation", created_at: "2026-11-01T04:00:00Z", order_reference: "AG-7K2M9QXR", payment_status: "pending", ...over,
  });
  const items = [{ order_id: "3f2a9c1e-1111-2222-3333-444455556666", product_id: "radiant-glow-serum", product_name: "Radiant Glow Serum", unit_price: 8900, quantity: 1, line_total: 8900 }];
  const products = new Map([["radiant-glow-serum", { categoryId: "skincare", tracked: true }]]);
  const h = (from: string | null, to: string, at: string): LegacyStatusHistory => ({ order_id: "3f2a9c1e-1111-2222-3333-444455556666", from_status: from, to_status: to, actor: "admin@x", reason: null, created_at: at });

  it("maps statuses, including legacy 'pending' and 'refunded'", () => {
    expect(mapStatus("pending").status).toBe("pending_confirmation");
    expect(mapStatus("refunded")).toEqual({ status: "returned", refunded: true });
    expect(() => mapStatus("lost")).toThrow();
    expect(mapPayment("void", "cancelled", false).status).toBe("unpaid");
    expect(mapPayment("pending", "delivered", false)).toEqual({ status: "paid", adjusted: true });
  });
  it("keeps the customer-facing order reference and builds history events", () => {
    const m = mapOrder(order({ status: "delivered" }), items, [h(null, "pending_confirmation", "2026-11-01T04:00:00Z"), h("pending_confirmation", "confirmed", "2026-11-01T06:00:00Z"), h("confirmed", "delivered", "2026-11-03T06:00:00Z")], products);
    expect(m.doc).toMatchObject({ orderNumber: "AG-7K2M9QXR", customerId: "p_94771234567", status: "delivered", payment: { status: "paid" } });
    expect((m.doc["items"] as any[])[0]).toMatchObject({ productId: "radiant-glow-serum", categoryId: "skincare", stockDeducted: true });
    expect(m.events.map((e) => e["type"])).toEqual(["created", "status_change", "status_change"]);
  });
  it("falls back to the jsonb items and the uuid-based reference for the oldest orders", () => {
    const m = mapOrder(order({ order_reference: null, items: [{ id: "cloud-cream", name: "Cloud Moisture Cream", price: 7600, qty: 2 }] }), [], [], products);
    expect(m.doc["orderNumber"]).toBe("AG-3F2A9C1E");
    expect((m.doc["items"] as any[])[0]).toMatchObject({ productId: "cloud-cream", qty: 2, lineTotal: 15200, stockDeducted: false });
  });
  it("rebuilds dashboard stats: revenue on the delivery day, reversed on return", () => {
    const delivered = mapOrder(order({ status: "returned" }), items, [h(null, "pending_confirmation", "2026-11-01T04:00:00Z"), h("pending_confirmation", "delivered", "2026-11-03T06:00:00Z"), h("delivered", "returned", "2026-11-05T06:00:00Z"), h("returned", "refunded", "2026-11-06T06:00:00Z")], products);
    const stats = buildStats([delivered]);
    expect(stats.get("2026-11-01")).toMatchObject({ ordersPlaced: 1, orderValue: 9300, newCustomers: 1, revenue: 0, productUnits: { "radiant-glow-serum": 1 } });
    expect(stats.get("2026-11-03")).toMatchObject({ revenue: 9300, deliveredCount: 1 });
    expect(stats.get("2026-11-05")).toMatchObject({ revenue: -9300, returnedCount: 1 });
    expect(stats.has("2026-11-06")).toBe(false);
  });
  it("aggregates guest customers by phone; spend counts delivered orders only", () => {
    const a = mapOrder(order({ id: "a", status: "delivered" }), [], [], products);
    const b = mapOrder(order({ id: "b", phone: "+94 77 123 4567", created_at: "2026-11-10T04:00:00Z", city: "Galle", address: "1 Fort" }), [], [], products);
    const c = buildCustomers([a, b]).get("p_94771234567")!;
    expect(c).toMatchObject({ orderCount: 2, totalSpent: 9300 });
    expect((c["addresses"] as any[])[0]).toMatchObject({ city: "Galle" });
  });
});

describe("legacy newsletter", () => {
  it("keeps consent source/time and unsubscribes", () => {
    const n = mapNewsletter({ email: "A@B.lk", source: "footer", consented_at: "2026-10-01T00:00:00Z", unsubscribed_at: "2026-10-02T00:00:00Z", created_at: "2026-10-01T00:00:00Z" });
    expect(n.doc).toMatchObject({ email: "a@b.lk", status: "unsubscribed", consent: { given: true, text: null, source: "footer" } });
    expect(n.id).toMatch(/^[a-f0-9]{64}$/);
  });
});
