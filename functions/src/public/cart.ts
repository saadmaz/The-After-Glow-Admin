import type { Transaction, DocumentReference, Timestamp } from "firebase-admin/firestore";
import { z } from "zod";
import { effectivePrice, quote, type DeliverySettings, type DiscountRule, type PricedLine, type Quote } from "@shared/pricing";
import { normalizePhone } from "@shared/text";
import { quoteCartInput } from "@shared/schemas";
import { col, db } from "../lib/firebase";
import { fail } from "../lib/errors";

type Doc = Record<string, unknown>;
type Reader = {
  get: (ref: DocumentReference) => Promise<FirebaseFirestore.DocumentSnapshot>;
  getAll: (...refs: DocumentReference[]) => Promise<FirebaseFirestore.DocumentSnapshot[]>;
  query: (q: FirebaseFirestore.Query) => Promise<FirebaseFirestore.QuerySnapshot>;
};

export const directReader: Reader = {
  get: (r) => r.get(),
  getAll: (...r) => db.getAll(...r),
  query: (q) => q.get(),
};
export const txReader = (tx: Transaction): Reader => ({
  get: (r) => tx.get(r),
  getAll: (...r) => tx.getAll(...r),
  query: (q) => tx.get(q),
});

const ms = (t: unknown) => (t && typeof (t as Timestamp).toMillis === "function" ? (t as Timestamp).toMillis() : null);

export function toRule(code: string, d: Doc): DiscountRule {
  return {
    code,
    description: String(d["description"] ?? ""),
    type: d["type"] === "fixed" ? "fixed" : "percent",
    value: Number(d["value"] ?? 0),
    kind: d["kind"] === "bundle" ? "bundle" : "standard",
    bundleMinItems: d["bundleMinItems"] != null ? Number(d["bundleMinItems"]) : null,
    eligibleProductIds: (d["eligibleProductIds"] as string[]) ?? [],
    eligibleCategoryIds: (d["eligibleCategoryIds"] as string[]) ?? [],
    eligibleCollectionIds: (d["eligibleCollectionIds"] as string[]) ?? [],
    minOrderValue: Number(d["minOrderValue"] ?? 0),
    automatic: d["automatic"] === true,
    active: d["active"] === true,
    startAt: ms(d["startAt"]),
    endAt: ms(d["endAt"]),
    usageLimit: d["usageLimit"] != null ? Number(d["usageLimit"]) : null,
    usageCount: Number(d["usageCount"] ?? 0),
    perCustomerLimit: d["perCustomerLimit"] != null ? Number(d["perCustomerLimit"]) : null,
  };
}

export const DEFAULT_DELIVERY: DeliverySettings = { enabled: true, freeThreshold: 15000, defaultFee: 400, districtFees: {}, cityFees: {} };

export function customerIdFor(uid: string | null, phone: string | null): string | null {
  if (uid) return uid;
  if (phone) return `p_${normalizePhone(phone)}`;
  return null;
}

export type BuiltCart = {
  quote: Quote;
  lines: (PricedLine & { name: string; variantLabel: string | null; sku: string | null; lineTotal: number; stockTracked: boolean })[];
  products: Map<string, { ref: DocumentReference; data: Doc }>;
  codeRule: DiscountRule | null;
  appliedRef: DocumentReference | null;
  giftBox: { id: string; name: string; price: number } | null;
  settings: Doc;
  customerId: string | null;
};

/** Loads authoritative prices, stock, settings and discounts, and prices the cart. */
export async function buildCart(r: Reader, input: z.infer<typeof quoteCartInput>, uid: string | null): Promise<BuiltCart> {
  const ids = [...new Set(input.items.map((i) => i.productId))];
  const productSnaps = await r.getAll(...ids.map((id) => col.products().doc(id)));
  const products = new Map<string, { ref: DocumentReference; data: Doc }>();
  for (const s of productSnaps) if (s.exists && s.get("status") === "published") products.set(s.id, { ref: s.ref, data: s.data() as Doc });

  const settingsSnap = await r.get(col.settings().doc("public"));
  const settings = (settingsSnap.data() ?? {}) as Doc;
  const delivery = { ...DEFAULT_DELIVERY, ...((settings["delivery"] as Partial<DeliverySettings>) ?? {}) };
  if (!delivery.enabled) throw fail.conflict("Delivery is temporarily unavailable. Please try again later.");

  const maxQty = Number((settings["checkout"] as Doc | undefined)?.["maxQtyPerItem"] ?? 20);
  // Merge duplicate lines, then price each from Firestore — never from the client.
  const merged = new Map<string, { productId: string; variantId: string | null; qty: number }>();
  for (const i of input.items) {
    const k = `${i.productId}:${i.variantId ?? ""}`;
    const m = merged.get(k);
    merged.set(k, { productId: i.productId, variantId: i.variantId, qty: (m?.qty ?? 0) + i.qty });
  }
  const lines: BuiltCart["lines"] = [];
  const problems: string[] = [];
  for (const i of merged.values()) {
    const p = products.get(i.productId);
    if (!p) {
      problems.push("An item in your bag is no longer available.");
      continue;
    }
    const d = p.data;
    if (i.qty > maxQty) {
      problems.push(`You can order up to ${maxQty} of ${d["name"]} at a time.`);
      continue;
    }
    const track = (d["inventory"] as Doc | undefined)?.["track"] === true;
    if (d["availability"] === "out_of_stock" || d["availability"] === "discontinued") {
      problems.push(`${d["name"]} is out of stock.`);
      continue;
    }
    let price = effectivePrice(Number(d["price"]), d["salePrice"] as number | null);
    let variantLabel: string | null = null;
    let sku = (d["sku"] as string) || null;
    let stock = Number((d["inventory"] as Doc | undefined)?.["stock"] ?? 0);
    if (d["hasVariants"]) {
      const v = ((d["variants"] as Doc[]) ?? []).find((x) => x["id"] === i.variantId);
      if (!v || v["available"] === false) {
        problems.push(`Please choose an available option for ${d["name"]}.`);
        continue;
      }
      price = effectivePrice(Number(v["price"]), v["salePrice"] as number | null);
      variantLabel = String(v["label"]);
      sku = (v["sku"] as string) || sku;
      stock = Number(v["stock"] ?? 0);
    }
    if (track && d["availability"] !== "preorder" && stock < i.qty) {
      problems.push(stock > 0 ? `Only ${stock} of ${d["name"]}${variantLabel ? ` (${variantLabel})` : ""} left.` : `${d["name"]} is out of stock.`);
      continue;
    }
    lines.push({
      productId: i.productId, variantId: d["hasVariants"] ? i.variantId : null, categoryId: (d["categoryId"] as string) ?? null, collectionIds: [],
      unitPrice: price, qty: i.qty, countsTowardFreeDelivery: d["countsTowardFreeDelivery"] !== false, name: String(d["name"]), variantLabel, sku, lineTotal: price * i.qty,
      stockTracked: track && d["availability"] !== "preorder",
    });
  }
  if (problems.length) throw fail.conflict(problems.join(" "));
  if (lines.length === 0) throw fail.conflict("Your bag has no available items.");

  const customerId = customerIdFor(uid, input.customerPhone);
  // Discounts: the customer's code + automatic promotions.
  let codeRule: DiscountRule | null = null;
  let redemptions = 0;
  let appliedRef: DocumentReference | null = null;
  if (input.discountCode) {
    const ref = col.discounts().doc(input.discountCode);
    const s = await r.get(ref);
    if (!s.exists) throw fail.invalid("That discount code isn't valid.");
    codeRule = toRule(s.id, s.data() as Doc);
    if (customerId && codeRule.perCustomerLimit != null) {
      const red = await r.get(ref.collection("redemptions").doc(customerId));
      redemptions = Number(red.get("count") ?? 0);
    }
  }
  const autoSnap = await r.query(col.discounts().where("automatic", "==", true).where("active", "==", true).limit(20));
  const automatic = autoSnap.docs.map((d) => toRule(d.id, d.data()));

  // Resolve collection membership only if some discount targets collections.
  const collectionIds = [...new Set([...(codeRule?.eligibleCollectionIds ?? []), ...automatic.flatMap((a) => a.eligibleCollectionIds)])];
  if (collectionIds.length) {
    const cols = await r.getAll(...collectionIds.slice(0, 30).map((c) => col.collections().doc(c)));
    for (const c of cols) {
      const members = new Set((c.get("productIds") as string[] | undefined) ?? []);
      for (const l of lines) if (members.has(l.productId)) l.collectionIds.push(c.id);
    }
  }

  let giftBox: BuiltCart["giftBox"] = null;
  if (input.giftBoxId) {
    const g = await r.get(col.giftBoxes().doc(input.giftBoxId));
    if (!g.exists || g.get("active") !== true) throw fail.invalid("That gift box isn't available.");
    const eligCats = (g.get("eligibleCategoryIds") as string[]) ?? [];
    const eligProds = (g.get("eligibleProductIds") as string[]) ?? [];
    if ((eligCats.length || eligProds.length) && !lines.some((l) => eligProds.includes(l.productId) || (l.categoryId && eligCats.includes(l.categoryId))))
      throw fail.invalid("The gift box isn't available for the items in your bag.");
    giftBox = { id: g.id, name: String(g.get("name")), price: Number(g.get("price") ?? 0) };
  }

  const q = quote({
    lines,
    code: codeRule ? { rule: codeRule, customerRedemptions: redemptions } : null,
    automatic,
    delivery,
    location: { city: input.city, district: input.district },
    giftBoxFee: giftBox?.price ?? 0,
    now: Date.now(),
  });
  appliedRef = q.discount ? col.discounts().doc(q.discount.code) : null;
  return { quote: q, lines, products, codeRule, appliedRef, giftBox, settings, customerId };
}
