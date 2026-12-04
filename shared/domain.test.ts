import { describe, expect, it } from "vitest";
import { PERMISSIONS, ROLES, ROLE_PERMISSIONS, permissionsForRole, hasPermission } from "./permissions";
import { canTransition, ORDER_STATUSES, ORDER_TRANSITIONS, transitionEffects, orderNumberFromId, generateOrderReference, normalizeOrderReference } from "./orders";
import { deliveryFeeFor, evaluateDiscount, quote, effectivePrice, type DiscountRule, type PricedLine, type DeliverySettings } from "./pricing";
import { sanitizeRichText, richTextWordCount } from "./richtext";
import { isSafeHref, isSafeImageSrc } from "./urls";
import { csvCell, courierCsv, DEFAULT_COURIER_TEMPLATES } from "./courier";
import { normalizeExpiry, normalizePhone, searchTokens, searchQueryToken, slugify } from "./text";
import { collectMediaPaths, storagePathFromUrl } from "./media";
import { productInput, collectionInput, discountInput, navItem, placeOrderInput } from "./schemas";

describe("permissions", () => {
  it("super admin has every permission", () => expect(permissionsForRole("super_admin")).toEqual([...PERMISSIONS]));
  it("only super admins manage the team and settings", () => {
    for (const r of ROLES.filter((r) => r !== "super_admin")) {
      expect(ROLE_PERMISSIONS[r]).not.toContain("team.manage");
      expect(ROLE_PERMISSIONS[r]).not.toContain("settings.manage");
    }
  });
  it("least privilege for specialist roles", () => {
    expect(ROLE_PERMISSIONS.review_moderator).not.toContain("orders.read");
    expect(ROLE_PERMISSIONS.inventory_manager).not.toContain("customers.read");
    expect(ROLE_PERMISSIONS.content_manager).not.toContain("orders.read");
    expect(ROLE_PERMISSIONS.order_manager).toContain("orders.export");
    expect(ROLE_PERMISSIONS.order_manager).not.toContain("catalog.write");
  });
  it("custom claims stay under Firebase's 1000-byte limit", () => {
    for (const r of ROLES) expect(JSON.stringify({ admin: true, role: r, perms: permissionsForRole(r), cv: 999 }).length).toBeLessThan(1000);
  });
  it("hasPermission handles missing claims", () => expect(hasPermission(undefined, "orders.read")).toBe(false));
});

describe("order state machine", () => {
  it("allows the happy path", () => {
    const path = ["pending_confirmation", "confirmed", "processing", "packed", "dispatched", "out_for_delivery", "delivered"] as const;
    for (let i = 0; i < path.length - 1; i++) expect(canTransition(path[i]!, path[i + 1]!)).toBe(true);
  });
  it("rejects skipping and reviving terminal states", () => {
    expect(canTransition("pending_confirmation", "delivered")).toBe(false);
    expect(canTransition("cancelled", "confirmed")).toBe(false);
    expect(canTransition("returned", "delivered")).toBe(false);
    expect(canTransition("delivered", "cancelled")).toBe(false);
  });
  it("every status has a transition entry", () => ORDER_STATUSES.forEach((s) => expect(ORDER_TRANSITIONS[s]).toBeDefined()));
  it("delivery books revenue and marks COD paid", () => expect(transitionEffects("out_for_delivery", "delivered", "unpaid")).toMatchObject({ payment: "paid", revenueDelta: 1, restock: false }));
  it("cancellation restocks and never books revenue", () => expect(transitionEffects("confirmed", "cancelled", "unpaid")).toMatchObject({ restock: true, revenueDelta: 0, cancelled: true }));
  it("return after delivery reverses revenue and refunds", () => expect(transitionEffects("delivered", "returned", "paid")).toMatchObject({ restock: true, revenueDelta: -1, payment: "refunded" }));
  it("legacy uuid-based references are reproduced for old orders", () => expect(orderNumberFromId("3f2a9c1e-aaaa-bbbb")).toBe("AG-3F2A9C1E"));
  it("new references use the legacy alphabet (no I, L, O, U) and round-trip the storefront normaliser", () => {
    for (let i = 0; i < 200; i++) {
      const r = generateOrderReference();
      expect(r).toMatch(/^AG-[0-9A-HJKMNP-TV-Z]{8}$/);
      expect(normalizeOrderReference(r.toLowerCase().replace("-", " "))).toBe(r);
    }
  });
  it("normalises what customers type", () => {
    expect(normalizeOrderReference("#ag-1a2b 3c4o")).toBe("AG-1A2B3C40");
    expect(normalizeOrderReference("AG-7K2M9QXR")).toBe("AG-7K2M9QXR");
    expect(normalizeOrderReference("hello")).toBeNull();
  });
});

const delivery: DeliverySettings = { enabled: true, freeThreshold: 15000, defaultFee: 400, districtFees: { Jaffna: 650 }, cityFees: { Colombo: 300 } };
const line = (productId: string, unitPrice: number, qty = 1, categoryId = "skincare"): PricedLine => ({ productId, variantId: null, categoryId, collectionIds: [], unitPrice, qty });
const rule = (over: Partial<DiscountRule> = {}): DiscountRule => ({
  code: "GLOW10", description: "10% off", type: "percent", value: 10, kind: "standard", bundleMinItems: null,
  eligibleProductIds: [], eligibleCategoryIds: [], eligibleCollectionIds: [], minOrderValue: 0, automatic: false, active: true,
  startAt: null, endAt: null, usageLimit: null, usageCount: 0, perCustomerLimit: null, ...over,
});

describe("delivery fee (matches current storefront: free from LKR 15,000, else LKR 400)", () => {
  it("is free from the threshold", () => expect(deliveryFeeFor(delivery, 15000, {})).toBe(0));
  it("charges the default below it", () => expect(deliveryFeeFor(delivery, 8900, {})).toBe(400));
  it("city overrides district overrides default (case-insensitive)", () => {
    expect(deliveryFeeFor(delivery, 1000, { city: "colombo", district: "Jaffna" })).toBe(300);
    expect(deliveryFeeFor(delivery, 1000, { district: "jaffna" })).toBe(650);
  });
  it("never free when threshold is null", () => expect(deliveryFeeFor({ ...delivery, freeThreshold: null }, 99999, {})).toBe(400));
  it("empty cart costs nothing", () => expect(deliveryFeeFor(delivery, 0, {})).toBe(0));
  it("excluded items (e.g. gift sets) don't unlock free delivery", () => {
    const q = quote({ lines: [line("serum", 8900), { ...line("glow-set", 24500, 1, "gift-sets"), countsTowardFreeDelivery: false }], code: null, automatic: [], delivery, location: {}, giftBoxFee: 0, now: 0 });
    expect(q.deliveryFee).toBe(400);
    expect(q.freeDeliveryRemaining).toBe(15000 - 8900);
    expect(q.total).toBe(8900 + 24500 + 400);
  });
  it("reports nothing remaining once free delivery is reached", () => {
    const q = quote({ lines: [line("serum", 8900, 2)], code: null, automatic: [], delivery, location: {}, giftBoxFee: 0, now: 0 });
    expect(q).toMatchObject({ deliveryFee: 0, freeDeliveryRemaining: null });
  });
});

describe("discounts", () => {
  const now = Date.UTC(2026, 11, 1);
  it("applies a percentage", () => expect(evaluateDiscount(rule(), [line("a", 8900)], now, 0)).toEqual({ ok: true, amount: 890 }));
  it("caps fixed discounts at the eligible subtotal", () => expect(evaluateDiscount(rule({ type: "fixed", value: 5000 }), [line("a", 3000)], now, 0)).toEqual({ ok: true, amount: 3000 }));
  it("respects dates, limits and minimums", () => {
    expect(evaluateDiscount(rule({ active: false }), [line("a", 100)], now, 0)).toMatchObject({ ok: false, reason: "inactive" });
    expect(evaluateDiscount(rule({ startAt: now + 1 }), [line("a", 100)], now, 0)).toMatchObject({ reason: "not_started" });
    expect(evaluateDiscount(rule({ endAt: now }), [line("a", 100)], now, 0)).toMatchObject({ reason: "expired" });
    expect(evaluateDiscount(rule({ usageLimit: 5, usageCount: 5 }), [line("a", 100)], now, 0)).toMatchObject({ reason: "usage_limit" });
    expect(evaluateDiscount(rule({ perCustomerLimit: 1 }), [line("a", 100)], now, 1)).toMatchObject({ reason: "customer_limit" });
    expect(evaluateDiscount(rule({ minOrderValue: 10000 }), [line("a", 9999)], now, 0)).toMatchObject({ reason: "min_order" });
  });
  it("only discounts eligible lines", () => {
    const r = rule({ eligibleCategoryIds: ["fragrance"] });
    expect(evaluateDiscount(r, [line("a", 10000, 1, "skincare"), line("b", 20000, 1, "fragrance")], now, 0)).toEqual({ ok: true, amount: 2000 });
    expect(evaluateDiscount(r, [line("a", 10000)], now, 0)).toMatchObject({ reason: "not_eligible" });
  });
  it("bundle (routine builder 10%) needs enough distinct items", () => {
    const b = rule({ kind: "bundle", bundleMinItems: 3, automatic: true, eligibleCategoryIds: ["skincare"] });
    expect(evaluateDiscount(b, [line("a", 1000, 3)], now, 0)).toMatchObject({ ok: false });
    expect(evaluateDiscount(b, [line("a", 1000), line("b", 2000), line("c", 3000)], now, 0)).toEqual({ ok: true, amount: 600 });
  });
  it("quote applies the single best discount and recomputes totals", () => {
    const q = quote({ lines: [line("a", 8000), line("b", 8000)], code: { rule: rule({ value: 5 }), customerRedemptions: 0 }, automatic: [rule({ code: "AUTO", value: 10, automatic: true })], delivery, location: {}, giftBoxFee: 500, now });
    expect(q).toMatchObject({ subtotal: 16000, discountTotal: 1600, deliveryFee: 0, total: 16000 - 1600 + 500 });
    expect(q.discount?.code).toBe("AUTO");
  });
  it("reports why a code failed", () => {
    const q = quote({ lines: [line("a", 100)], code: { rule: rule({ active: false }), customerRedemptions: 0 }, automatic: [], delivery, location: {}, giftBoxFee: 0, now });
    expect(q.discountError).toMatch(/not active/);
    expect(q.total).toBe(500);
  });
  it("sale prices only apply when lower", () => {
    expect(effectivePrice(5600, 4900)).toBe(4900);
    expect(effectivePrice(5600, 6000)).toBe(5600);
    expect(effectivePrice(5600, null)).toBe(5600);
  });
});

describe("rich text sanitiser", () => {
  it("drops unknown nodes and script-y links", () => {
    const doc = sanitizeRichText({
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "hi", marks: [{ type: "link", attrs: { href: "javascript:alert(1)" } }, { type: "bold" }] }] },
        { type: "script", content: [{ type: "text", text: "alert(1)" }] },
        { type: "image", attrs: { src: "data:image/png;base64,xx", alt: "x" } },
        { type: "heading", attrs: { level: 1, onclick: "x" }, content: [{ type: "text", text: "Title" }] },
      ],
    });
    expect(doc.content).toEqual([
      { type: "paragraph", content: [{ type: "text", text: "hi", marks: [{ type: "bold" }] }] },
      { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Title" }] },
    ]);
  });
  it("keeps safe links, images and product references", () => {
    const input = {
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "shop", marks: [{ type: "link", attrs: { href: "/shop", target: "_blank" } }] }, { type: "productRef", attrs: { productId: "radiant-glow-serum" } }] },
        { type: "image", attrs: { src: "https://firebasestorage.googleapis.com/v0/b/x/o/journal%2Fa.webp?alt=media", alt: "A", caption: "Cap" } },
      ],
    };
    const out = sanitizeRichText(input);
    expect(out.content[0]!.content![0]!.marks).toEqual([{ type: "link", attrs: { href: "/shop" } }]);
    expect(out.content[0]!.content![1]).toEqual({ type: "productRef", attrs: { productId: "radiant-glow-serum" } });
    expect(out.content[1]!.attrs).toMatchObject({ caption: "Cap", alt: "A" });
    expect(richTextWordCount(out)).toBe(1);
  });
  it("returns an empty doc for garbage", () => expect(sanitizeRichText("<script>").content).toHaveLength(1));
});

describe("link safety", () => {
  it.each(["/shop", "/product/x?y=1", "https://instagram.com/theafterglow", "mailto:hi@x.lk", "tel:+94771234567", "#faq"])("allows %s", (h) => expect(isSafeHref(h)).toBe(true));
  it.each(["javascript:alert(1)", "JAVASCRIPT:alert(1)", " javascript:alert(1)", "//evil.com", "/\\evil.com", "data:text/html,x", "java\tscript:x", "vbscript:x", ""])("rejects %s", (h) => expect(isSafeHref(h)).toBe(false));
  it("images must be https", () => {
    expect(isSafeImageSrc("https://x.com/a.webp")).toBe(true);
    expect(isSafeImageSrc("http://evil.com/a.png")).toBe(false);
  });
  it("navigation schema rejects unsafe links", () => expect(navItem.safeParse({ id: "1", label: "x", href: "javascript:x", parentId: null, order: 0, active: true, megaMenu: false }).success).toBe(false));
});

describe("CSV exports", () => {
  it("neutralises spreadsheet formulas but keeps phone numbers", () => {
    expect(csvCell("=HYPERLINK(\"x\")")).toBe("\"'=HYPERLINK(\"\"x\"\")\"");
    expect(csvCell("@SUM(A1)")).toBe("'@SUM(A1)");
    expect(csvCell("+94771234567")).toBe("+94771234567");
    expect(csvCell("-cmd")).toBe("'-cmd");
  });
  it("quotes commas and newlines", () => expect(csvCell("12, Main St\nColombo")).toBe('"12, Main St\nColombo"'));
  it("builds a courier sheet from a template", () => {
    const csv = courierCsv(DEFAULT_COURIER_TEMPLATES[0]!, [{ orderNumber: "AG-1", recipientName: "A", recipientPhone: "0771234567", address: "1 Rd", city: "Kandy", district: "Kandy", codAmount: 8900, itemCount: 1, itemsSummary: "Serum x1", deliveryInstructions: "", orderDate: "2026-12-01" }]);
    expect(csv.split("\r\n")[1]).toBe("AG-1,A,0771234567,1 Rd,Kandy,Kandy,8900,1,Serum x1,");
  });
});

describe("text helpers", () => {
  it("slugifies", () => expect(slugify("Velvet Rouge Eau de Parfum & Co.")).toBe("velvet-rouge-eau-de-parfum-and-co"));
  it("normalises Sri Lankan phones", () => {
    expect(normalizePhone("077 123 4567")).toBe("94771234567");
    expect(normalizePhone("+94 77 123 4567")).toBe("94771234567");
  });
  it("search tokens find prefixes, phones and order numbers", () => {
    const t = searchTokens({ words: ["Nimali Perera"], exact: ["AG-3F2A9C1E"], phones: ["077 123 4567"] });
    expect(t).toEqual(expect.arrayContaining(["ni", "nimali", "per", "ag-3f2a9c1e", "94771234567", "0771234567"]));
    expect(searchQueryToken("077-123 4567")).toBe("94771234567");
    expect(searchQueryToken("Nimali P")).toBe("nimali");
  });
});

describe("media references", () => {
  it("extracts storage paths from download URLs", () => expect(storagePathFromUrl("https://firebasestorage.googleapis.com/v0/b/b/o/products%2Fx%2F1.webp?alt=media&token=t")).toBe("products/x/1.webp"));
  it("collects paths from nested documents", () => {
    const paths = collectMediaPaths({ images: [{ path: "products/a.webp", url: "https://x" }], variants: [{ imagePath: "products/b.webp" }], body: { type: "doc", content: [{ type: "image", attrs: { src: "https://firebasestorage.googleapis.com/v0/b/b/o/journal%2Fc.webp" } }] } });
    expect([...paths].sort()).toEqual(["journal/c.webp", "products/a.webp", "products/b.webp"]);
  });
});

describe("input schemas", () => {
  const base = { id: "serum", isNew: true, name: "Serum", sku: "", shortDescription: "", description: "", howToUse: "", categoryId: "skincare", productType: "skincare", brand: null, tags: [], benefits: [], price: 8900, salePrice: null, taxIncluded: true, showDiscountBadge: true, inventory: { track: true, initialStock: 5, lowStockThreshold: 2 }, availability: "in_stock", images: [], video: null, flags: { featured: false, bestseller: false, newArrival: false }, skincare: null, fragrance: null, hasVariants: false, variants: [], countsTowardFreeDelivery: true, related: { completeRoutine: ["cloud-cream"], pairsWith: [], frequentlyBoughtTogether: [], similar: [] } };
  it("accepts a valid product", () => expect(productInput.safeParse(base).success).toBe(true));
  it("a product can't recommend itself", () => expect(productInput.safeParse({ ...base, related: { ...base.related, similar: ["serum"] } }).success).toBe(false));
  it("rejects a sale price above the regular price", () => expect(productInput.safeParse({ ...base, salePrice: 9000 }).success).toBe(false));
  it("rejects fractional rupees and negative stock", () => {
    expect(productInput.safeParse({ ...base, price: 10.5 }).success).toBe(false);
    expect(productInput.safeParse({ ...base, inventory: { ...base.inventory, initialStock: -1 } }).success).toBe(false);
  });
  describe("authenticity and best-seller rank", () => {
    const parse = (over: Record<string, unknown>) => productInput.safeParse({ ...base, ...over });
    it("old inputs without the new fields still parse, with empty defaults", () => {
      const r = productInput.parse(base);
      expect(r.origin).toBe("");
      expect(r.authenticity).toEqual({ boughtFrom: "", batch: "", expiry: "" });
      expect(r.bestsellerRank).toBeNull();
    });
    it("fills missing authenticity fields", () => expect(productInput.parse({ ...base, authenticity: { batch: "B1" } }).authenticity).toEqual({ boughtFrom: "", batch: "B1", expiry: "" }));
    it("accepts and trims the new fields", () => {
      const r = productInput.parse({ ...base, origin: " Korea ", authenticity: { boughtFrom: "Olive Young", batch: "AB12", expiry: "03 / 2027" }, bestsellerRank: 1 });
      expect(r.origin).toBe("Korea");
      expect(r.authenticity.expiry).toBe("03 / 2027");
      expect(r.bestsellerRank).toBe(1);
    });
    it("expiry must be empty or MM / YYYY", () => {
      for (const ok of ["", "01 / 2026", "12 / 2030", " 03 / 2027 "]) expect(parse({ authenticity: { expiry: ok } }).success, ok).toBe(true);
      for (const bad of ["3 / 2027", "03/2027", "13 / 2027", "00 / 2027", "03 / 27", "2027-03", "soon"]) expect(parse({ authenticity: { expiry: bad } }).success, bad).toBe(false);
    });
    it("rank is a whole number from 1 to 999, or null", () => {
      for (const ok of [1, 999, null]) expect(parse({ bestsellerRank: ok }).success).toBe(true);
      for (const bad of [0, -1, 1000, 1.5, "1"]) expect(parse({ bestsellerRank: bad }).success).toBe(false);
    });
    it("limits text lengths", () => {
      expect(parse({ origin: "x".repeat(61) }).success).toBe(false);
      expect(parse({ authenticity: { boughtFrom: "x".repeat(121) } }).success).toBe(false);
      expect(parse({ authenticity: { batch: "x".repeat(61) } }).success).toBe(false);
    });
    it("normalizes typed expiry dates", () => {
      expect(normalizeExpiry("3/2027")).toBe("03 / 2027");
      expect(normalizeExpiry(" 11-2028 ")).toBe("11 / 2028");
      expect(normalizeExpiry("03 / 2027")).toBe("03 / 2027");
      expect(normalizeExpiry("13/2027")).toBe("13/2027");
      expect(normalizeExpiry("")).toBe("");
    });
  });
  it("new collections can't take the storefront's automatic collection ids", () => {
    const col = { id: "new", isNew: true, name: "New", description: "", banner: null, productIds: [], displayOrder: 0, featured: false, status: "draft", publishAt: null, unpublishAt: null };
    for (const id of ["new", "bestsellers", "offers"]) expect(collectionInput.safeParse({ ...col, id }).success, id).toBe(false);
    expect(collectionInput.safeParse({ ...col, id: "new", isNew: false }).success).toBe(true);
    expect(collectionInput.safeParse({ ...col, id: "summer-edit" }).success).toBe(true);
  });
  it("rejects >100% discounts", () => expect(discountInput.safeParse({ code: "BIG", isNew: true, description: "x", type: "percent", value: 150, kind: "standard", bundleMinItems: null, eligibleProductIds: [], eligibleCategoryIds: [], eligibleCollectionIds: [], minOrderValue: 0, automatic: false, active: true, startAt: null, endAt: null, usageLimit: null, perCustomerLimit: null, showOnStorefront: false, publicLabel: null }).success).toBe(false));
  it("orders never accept client prices", () => {
    const r = placeOrderInput.safeParse({ items: [{ productId: "serum", qty: 1, price: 1 }], customer: { name: "Ann", phone: "0771234567", email: "" }, shipping: { address: "12 Main Street", city: "Kandy", district: "Kandy", instructions: null }, paymentMethod: "cod", idempotencyKey: "abcdefghijklmnop", total: 1 });
    expect(r.success).toBe(true);
    expect(JSON.stringify(r.data)).not.toContain('"price"');
    expect(JSON.stringify(r.data)).not.toContain('"total"');
  });
});
