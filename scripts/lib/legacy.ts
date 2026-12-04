/**
 * Pure mapping from the legacy storefront database (Supabase Postgres, see
 * ../The-After-Glow/drizzle/migrations) to the Firestore documents the Cloud Functions write.
 * Used by `migrate-from-supabase.ts` (real data) and `seed-emulator.ts` (the storefront's seed catalogue).
 * No I/O here, so it is unit-tested in scripts/lib/legacy.test.ts.
 */
import { createHash } from "node:crypto";
import { ORDER_STATUSES, transitionEffects, type OrderStatus, type PaymentStatus } from "../../shared/orders";
import { publicSettingsInput, type PublicSettings } from "../../shared/schemas";
import { businessDay, normalizePhone, searchTokens, slugify, statsMapKey } from "../../shared/text";

// ── legacy row types (column names as in Postgres) ───────────────────────────
export type LegacyProduct = {
  id: string;
  name: string;
  category: string;
  price: number;
  original_price: number | null;
  image: string;
  description: string;
  benefits: string[];
  how_to_use: string;
  concerns: string[];
  bestseller: boolean;
  in_stock: boolean;
  created_at: string;
  stock_quantity?: number | null;
  counts_toward_free_delivery?: boolean;
};
export type LegacyRelationship = { product_id: string; related_product_id: string; kind: string; position: number };
export type LegacySettings = {
  currency: string;
  free_delivery_threshold: number;
  delivery_fee: number;
  delivery_estimate: string;
  whatsapp_number: string | null;
  cod_enabled: boolean;
  max_quantity_per_item: number;
};
export type LegacyOrder = {
  id: string;
  customer_name: string;
  phone: string;
  email: string;
  address: string;
  city: string;
  items: { id?: string; name?: string; price?: number; qty?: number; line_total?: number }[] | null;
  subtotal: number;
  delivery_fee: number;
  total: number;
  payment_method: string;
  status: string;
  created_at: string;
  order_reference?: string | null;
  payment_status?: string | null;
  courier_name?: string | null;
  courier_tracking_ref?: string | null;
  estimated_delivery_date?: string | null;
  updated_at?: string | null;
};
export type LegacyOrderItem = { order_id: string; product_id: string | null; product_name: string; unit_price: number; quantity: number; line_total: number };
export type LegacyStatusHistory = { order_id: string; from_status: string | null; to_status: string; actor: string; reason: string | null; created_at: string };
export type LegacyNewsletter = { email: string; source: string; consented_at: string; unsubscribed_at: string | null; created_at: string };

type Doc = Record<string, unknown>;

// ── catalogue ────────────────────────────────────────────────────────────────
type ProductType = "skincare" | "fragrance" | "body" | "gift" | "other";
const KNOWN_CATEGORIES: Record<string, { id: string; productType: ProductType }> = {
  skincare: { id: "skincare", productType: "skincare" },
  fragrance: { id: "fragrance", productType: "fragrance" },
  "body care": { id: "body-care", productType: "body" },
  "gift sets": { id: "gift-sets", productType: "gift" },
};

export function categoryFor(name: string): { id: string; name: string; productType: ProductType } {
  const known = KNOWN_CATEGORIES[name.trim().toLowerCase()];
  return { id: known?.id ?? slugify(name), name: name.trim(), productType: known?.productType ?? "other" };
}

export function categoryDocs(products: LegacyProduct[], now: Date): Map<string, Doc> {
  const out = new Map<string, Doc>();
  // Keep the storefront's category order (Skincare, Fragrance, Body Care, Gift Sets), then any others.
  const order = ["skincare", "fragrance", "body-care", "gift-sets"];
  for (const p of products) {
    const c = categoryFor(p.category);
    if (out.has(c.id)) continue;
    const idx = order.indexOf(c.id);
    out.set(c.id, {
      name: c.name, slug: c.id, parentId: null, description: "", image: null, banner: null,
      displayOrder: idx >= 0 ? idx * 10 : 100 + out.size, productType: c.productType, status: "active",
      createdAt: now, updatedAt: now, updatedBy: "migration",
    });
  }
  return out;
}

const RELATION_KEYS: Record<string, "completeRoutine" | "pairsWith" | "frequentlyBoughtTogether" | "similar"> = {
  complete_routine: "completeRoutine",
  pairs_with: "pairsWith",
  frequently_bought_together: "frequentlyBoughtTogether",
  similar: "similar",
};

export function relatedFor(productId: string, rels: LegacyRelationship[]) {
  const related = { completeRoutine: [] as string[], pairsWith: [] as string[], frequentlyBoughtTogether: [] as string[], similar: [] as string[] };
  for (const r of [...rels].filter((r) => r.product_id === productId).sort((a, b) => a.position - b.position)) {
    const key = RELATION_KEYS[r.kind];
    if (key && related[key].length < 8 && r.related_product_id !== productId) related[key].push(r.related_product_id);
  }
  return related;
}

const firstSentence = (s: string) => (s.match(/^.*?[.!?](\s|$)/)?.[0] ?? s).trim().slice(0, 300);

export type ImageRef = { path: string; url: string; alt: string };

/**
 * Legacy `original_price` was the higher "was" price and `price` what customers paid. In Firestore
 * `price` is the regular price and `salePrice` the reduced one.
 */
export function mapProduct(p: LegacyProduct, rels: LegacyRelationship[], image: ImageRef | null): Doc {
  const cat = categoryFor(p.category);
  const onSale = p.original_price != null && p.original_price > p.price;
  const tracked = p.stock_quantity != null;
  const stock = tracked ? Math.max(0, Number(p.stock_quantity)) : 0;
  const available = p.in_stock && (!tracked || stock > 0);
  const created = new Date(p.created_at);
  const images = image ? [{ ...image, alt: image.alt || p.name }] : [];
  return {
    name: p.name, slug: p.id, sku: "",
    shortDescription: firstSentence(p.description), description: p.description, howToUse: p.how_to_use,
    categoryId: cat.id, categoryName: cat.name, productType: cat.productType,
    brand: null, tags: cat.productType === "skincare" ? [] : [...p.concerns].slice(0, 20), benefits: [...p.benefits].slice(0, 12),
    price: onSale ? p.original_price! : p.price, salePrice: onSale ? p.price : null, currency: "LKR",
    taxIncluded: true, showDiscountBadge: true,
    inventory: { track: tracked, stock, lowStockThreshold: 5 },
    availability: available ? "in_stock" : "out_of_stock",
    images, video: null,
    status: "published",
    flags: { featured: false, bestseller: p.bestseller, newArrival: false },
    // Not in the legacy database: staff fill these in the admin. "" means not set.
    origin: "", authenticity: { boughtFrom: "", batch: "", expiry: "" }, bestsellerRank: null,
    skincare: cat.productType === "skincare"
      ? { skinTypes: [], skinConcerns: [...p.concerns], keyIngredients: [], ingredients: "", texture: "", usageFrequency: "", timeOfDay: [], size: "" }
      : null,
    fragrance: cat.productType === "fragrance"
      ? { family: "", topNotes: [], heartNotes: [], baseNotes: [], scentProfile: "", concentration: "", sizes: [], occasions: [], longevity: null, projection: null }
      : null,
    hasVariants: false, variants: [],
    countsTowardFreeDelivery: p.counts_toward_free_delivery !== false,
    related: relatedFor(p.id, rels),
    searchTokens: searchTokens({ words: [p.name, cat.id, ...p.concerns], exact: [p.id] }),
    mediaPaths: images.map((i) => i.path),
    rating: { count: 0, sum: 0 },
    createdAt: created, updatedAt: created, updatedBy: "migration",
    publishedAt: created, publishedBy: "migration", version: 1,
    migratedFrom: "supabase",
  };
}

// ── settings ─────────────────────────────────────────────────────────────────
/** Merges the legacy store_settings row into the existing (or empty) public settings. Business details are never invented. */
export function mapSettings(s: LegacySettings, existing: Partial<PublicSettings> | undefined): PublicSettings {
  const e = existing ?? {};
  const merged = {
    business: {
      name: "The After Glow", logo: null, email: "", phone: "", address: "",
      social: { instagram: "", facebook: "", tiktok: "" },
      ...(e.business ?? {}),
      whatsapp: (s.whatsapp_number ?? "").replace(/\D/g, "") || e.business?.whatsapp || "",
    },
    currency: { code: "LKR" as const, symbol: "LKR" },
    delivery: {
      enabled: true, districtFees: {}, cityFees: {},
      ...(e.delivery ?? {}),
      freeThreshold: s.free_delivery_threshold,
      defaultFee: s.delivery_fee,
      estimatedMessage: s.delivery_estimate,
    },
    checkout: {
      // The legacy checkout always required an email (orders.email NOT NULL).
      requireEmail: true, requireDistrict: false, instructions: "", successMessage: "",
      ...(e.checkout ?? {}),
      codEnabled: s.cod_enabled,
      maxQtyPerItem: s.max_quantity_per_item,
    },
  };
  return publicSettingsInput.parse(merged);
}

// ── orders ───────────────────────────────────────────────────────────────────
export function mapStatus(s: string): { status: OrderStatus; refunded: boolean } {
  if (s === "pending") return { status: "pending_confirmation", refunded: false };
  if (s === "refunded") return { status: "returned", refunded: true }; // Firestore models refunds as a payment status
  if ((ORDER_STATUSES as readonly string[]).includes(s)) return { status: s as OrderStatus, refunded: false };
  throw new Error(`Unknown legacy order status "${s}"`);
}

export function mapPayment(legacy: string | null | undefined, status: OrderStatus, refunded: boolean): { status: PaymentStatus; adjusted: boolean } {
  if (refunded || legacy === "refunded") return { status: "refunded", adjusted: false };
  if (legacy === "paid") return { status: "paid", adjusted: false };
  // COD is collected on delivery. A delivered order still marked "pending" was paid in cash.
  if (status === "delivered") return { status: "paid", adjusted: legacy !== "paid" };
  return { status: "unpaid", adjusted: false }; // pending / void / missing
}

export type MappedOrder = {
  id: string;
  doc: Doc;
  events: Doc[];
  customerId: string;
  createdAt: Date;
  paymentAdjusted: boolean;
  /** Ordered (from, to, at) status changes, mapped to Firestore statuses. */
  transitions: { from: OrderStatus; to: OrderStatus; at: Date }[];
};

export function mapOrder(
  o: LegacyOrder,
  items: LegacyOrderItem[],
  history: LegacyStatusHistory[],
  products: Map<string, { categoryId: string; tracked: boolean }>,
): MappedOrder {
  const { status, refunded } = mapStatus(o.status);
  const payment = mapPayment(o.payment_status, status, refunded);
  const orderNumber = o.order_reference || `AG-${o.id.slice(0, 8).toUpperCase()}`;
  const phoneNorm = normalizePhone(o.phone);
  const customerId = `p_${phoneNorm}`;
  const created = new Date(o.created_at);
  const lineSource = items.length
    ? items.map((i) => ({ productId: i.product_id, name: i.product_name, unitPrice: i.unit_price, qty: i.quantity, lineTotal: i.line_total }))
    : (o.items ?? []).map((i) => ({ productId: i.id ?? null, name: i.name ?? "Item", unitPrice: Number(i.price ?? 0), qty: Number(i.qty ?? 1), lineTotal: Number(i.line_total ?? Number(i.price ?? 0) * Number(i.qty ?? 1)) }));
  const lines = lineSource.map((l) => {
    const prod = l.productId ? products.get(l.productId) : undefined;
    return {
      productId: l.productId ?? "deleted-product", variantId: null, name: l.name, variantLabel: null, sku: null,
      unitPrice: l.unitPrice, qty: l.qty, lineTotal: l.lineTotal, categoryId: prod?.categoryId ?? null,
      // Legacy checkout decremented stock only for products with a stock count. Cancelling a migrated
      // open order in the admin returns stock only for those lines.
      stockDeducted: prod?.tracked ?? false,
    };
  });
  const hist = history.filter((h) => h.order_id === o.id).sort((a, b) => a.created_at.localeCompare(b.created_at));
  const transitions: MappedOrder["transitions"] = [];
  const events: Doc[] = [];
  for (const h of hist) {
    const to = mapStatus(h.to_status).status;
    const from = h.from_status ? mapStatus(h.from_status).status : null;
    events.push({
      type: from ? "status_change" : "created", from, to: h.to_status === "refunded" ? "refunded" : to, reason: h.reason,
      actorId: `legacy:${h.actor}`, actorName: h.actor, actorRole: "legacy", createdAt: new Date(h.created_at),
    });
    if (from && from !== to) transitions.push({ from, to, at: new Date(h.created_at) });
  }
  if (events.length === 0) {
    events.push({ type: "created", from: null, to: "pending_confirmation", reason: "Imported from the previous store", actorId: "legacy:customer", actorName: "customer", actorRole: "legacy", createdAt: created });
  }
  const lastChange = hist.length ? new Date(hist[hist.length - 1]!.created_at) : new Date(o.updated_at ?? o.created_at);
  const courier = o.courier_name || o.courier_tracking_ref ? { name: o.courier_name ?? "", trackingNumber: o.courier_tracking_ref ?? null, exportedAt: null } : null;
  const doc: Doc = {
    orderNumber, customerId, customerUid: null,
    customer: { name: o.customer_name, phone: o.phone, email: o.email || null },
    recipient: null,
    shipping: { address: o.address, city: o.city, district: null, instructions: null },
    items: lines,
    giftBox: null,
    pricing: { subtotal: o.subtotal, discountTotal: 0, deliveryFee: o.delivery_fee, giftBoxFee: 0, total: o.total, currency: "LKR" },
    discount: null,
    payment: { method: "cod", status: payment.status },
    status, statusChangedAt: lastChange,
    customerNote: null, confirmationAttempts: 0,
    courier, estimatedDeliveryDate: o.estimated_delivery_date ?? null,
    searchTokens: searchTokens({ words: [o.customer_name, o.city], exact: [orderNumber, orderNumber.slice(3), o.email], phones: [o.phone] }),
    createdAt: created, updatedAt: new Date(o.updated_at ?? o.created_at),
    migratedFrom: "supabase",
  };
  return { id: o.id, doc, events, customerId, createdAt: created, paymentAdjusted: payment.adjusted, transitions };
}

/** Customer profiles derived from orders (guest checkout → keyed by normalised phone). */
export function buildCustomers(orders: MappedOrder[]): Map<string, Doc> {
  const out = new Map<string, Doc>();
  const sorted = [...orders].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  for (const o of sorted) {
    const c = o.doc["customer"] as { name: string; phone: string; email: string | null };
    const s = o.doc["shipping"] as { address: string; city: string; district: string | null };
    const prev = out.get(o.customerId);
    const addresses = ((prev?.["addresses"] as typeof s[]) ?? []).filter((a) => a.address !== s.address || a.city !== s.city);
    const delivered = o.doc["status"] === "delivered";
    out.set(o.customerId, {
      name: c.name, phone: c.phone, phoneNormalized: normalizePhone(c.phone),
      email: c.email ?? (prev?.["email"] as string | null) ?? null, uid: null,
      addresses: [{ address: s.address, city: s.city, district: s.district }, ...addresses].slice(0, 5),
      orderCount: Number(prev?.["orderCount"] ?? 0) + 1,
      totalSpent: Number(prev?.["totalSpent"] ?? 0) + (delivered ? Number((o.doc["pricing"] as { total: number }).total) : 0),
      lastOrderAt: o.createdAt,
      createdAt: (prev?.["createdAt"] as Date) ?? o.createdAt,
      updatedAt: o.createdAt,
      searchTokens: searchTokens({ words: [c.name], exact: [c.email], phones: [c.phone] }),
      migratedFrom: "supabase",
    });
  }
  return out;
}

type DayStats = {
  date: string; ordersPlaced: number; orderValue: number; newCustomers: number;
  revenue: number; deliveredCount: number; returnedCount: number; cancelledCount: number; cancelledValue: number;
  productUnits: Record<string, number>; productRevenue: Record<string, number>; categoryRevenue: Record<string, number>;
};

/**
 * Rebuilds the dashboard's daily aggregates by replaying each order's history through the same
 * `transitionEffects` rules the Cloud Functions use, so migrated and new orders are counted alike.
 */
export function buildStats(orders: MappedOrder[]): Map<string, DayStats> {
  const days = new Map<string, DayStats>();
  const day = (d: Date) => {
    const k = businessDay(d);
    let s = days.get(k);
    if (!s) {
      s = { date: k, ordersPlaced: 0, orderValue: 0, newCustomers: 0, revenue: 0, deliveredCount: 0, returnedCount: 0, cancelledCount: 0, cancelledValue: 0, productUnits: {}, productRevenue: {}, categoryRevenue: {} };
      days.set(k, s);
    }
    return s;
  };
  const seen = new Set<string>();
  for (const o of [...orders].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())) {
    const total = Number((o.doc["pricing"] as { total: number }).total);
    const placed = day(o.createdAt);
    placed.ordersPlaced += 1;
    placed.orderValue += total;
    if (!seen.has(o.customerId)) {
      seen.add(o.customerId);
      placed.newCustomers += 1;
    }
    for (const i of o.doc["items"] as { productId: string; categoryId: string | null; qty: number; lineTotal: number }[]) {
      const p = statsMapKey(i.productId);
      placed.productUnits[p] = (placed.productUnits[p] ?? 0) + i.qty;
      placed.productRevenue[p] = (placed.productRevenue[p] ?? 0) + i.lineTotal;
      if (i.categoryId) placed.categoryRevenue[statsMapKey(i.categoryId)] = (placed.categoryRevenue[statsMapKey(i.categoryId)] ?? 0) + i.lineTotal;
    }
    let payment: PaymentStatus = "unpaid";
    const transitions = o.transitions.length || o.doc["status"] === "pending_confirmation"
      ? o.transitions
      : [{ from: "pending_confirmation" as OrderStatus, to: o.doc["status"] as OrderStatus, at: new Date(o.doc["statusChangedAt"] as Date) }];
    for (const t of transitions) {
      const fx = transitionEffects(t.from, t.to, payment);
      if (fx.payment) payment = fx.payment;
      const d = day(t.at);
      d.revenue += fx.revenueDelta * total;
      if (t.to === "delivered") d.deliveredCount += 1;
      if (t.to === "returned") d.returnedCount += 1;
      if (fx.cancelled) {
        d.cancelledCount += 1;
        d.cancelledValue += total;
      }
    }
  }
  return days;
}

// ── newsletter ───────────────────────────────────────────────────────────────
export function mapNewsletter(n: LegacyNewsletter): { id: string; doc: Doc } {
  const email = n.email.trim().toLowerCase();
  const unsubscribed = n.unsubscribed_at != null;
  return {
    id: createHash("sha256").update(email).digest("hex"),
    doc: {
      email, status: unsubscribed ? "unsubscribed" : "subscribed",
      // The legacy table recorded when and where consent was given, not the wording shown.
      consent: { given: true, text: null, source: n.source, at: new Date(n.consented_at) },
      searchTokens: searchTokens({ words: [email.split("@")[0]], exact: [email] }),
      createdAt: new Date(n.created_at), updatedAt: new Date(n.unsubscribed_at ?? n.created_at),
      unsubscribedAt: unsubscribed ? new Date(n.unsubscribed_at!) : null,
      migratedFrom: "supabase",
    },
  };
}
