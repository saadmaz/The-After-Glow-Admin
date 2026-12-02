import { createHash } from "node:crypto";
import { FieldValue } from "firebase-admin/firestore";
import { onCall } from "firebase-functions/v2/https";
import { generateOrderReference, normalizeOrderReference } from "@shared/orders";
import { normalizePhone, searchTokens } from "@shared/text";
import { newsletterSubscribeInput, placeOrderInput, quoteCartInput, submitReviewInput, trackOrderInput } from "@shared/schemas";
import { clientKey, enforceRateLimit, rateLimit } from "../lib/ratelimit";
import { db, col, REGION, ENFORCE_APP_CHECK } from "../lib/firebase";
import { fail, parse } from "../lib/errors";
import { statsOrderPlaced } from "../lib/stats";
import { applyStockChanges } from "../admin/inventory";
import { buildCart, directReader, txReader } from "./cart";

const opts = { region: REGION, enforceAppCheck: ENFORCE_APP_CHECK, memory: "256MiB" as const };

/** Price a cart for display (bag, checkout summary, free-delivery progress). Read-only. */
export const quoteCart = onCall(opts, async (req) => {
  const input = parse(quoteCartInput, req.data);
  await enforceRateLimit(`quote:${clientKey(req)}`, 600, 120);
  const cart = await buildCart(directReader, input, req.auth?.uid ?? null);
  return {
    ...cart.quote,
    lines: cart.lines.map((l) => ({ productId: l.productId, variantId: l.variantId, name: l.name, variantLabel: l.variantLabel, unitPrice: l.unitPrice, qty: l.qty, lineTotal: l.lineTotal })),
    giftBox: cart.giftBox,
  };
});

/**
 * Creates a COD order. Everything — prices, discount, delivery fee, stock — is computed and
 * checked here inside one transaction. Retries with the same idempotency key return the same order.
 */
export const placeOrder = onCall(opts, async (req) => {
  const input = parse(placeOrderInput, { ...(req.data as object), customerPhone: (req.data as { customer?: { phone?: string } })?.customer?.phone ?? null, city: (req.data as { shipping?: { city?: string } })?.shipping?.city ?? null, district: (req.data as { shipping?: { district?: string } })?.shipping?.district ?? null });
  const uid = req.auth?.uid ?? null;
  const idemRef = col.idempotency().doc(input.idempotencyKey);
  // Same limit as the legacy store: 5 order attempts per caller per 10 minutes.
  await enforceRateLimit(`order:${clientKey(req)}`, 600, 5);

  return db.runTransaction(async (tx) => {
    const idem = await tx.get(idemRef);
    if (idem.exists) return { orderId: idem.get("orderId"), orderNumber: idem.get("orderNumber"), total: idem.get("total"), duplicate: true };

    const r = txReader(tx);
    const cart = await buildCart(r, input, uid);
    const settings = cart.settings as { checkout?: { codEnabled?: boolean; requireEmail?: boolean; requireDistrict?: boolean } };
    if (settings.checkout?.codEnabled === false) throw fail.conflict("Cash on delivery is currently unavailable.");
    if (settings.checkout?.requireEmail && !input.customer.email) throw fail.invalid("Please enter your email address.");
    if (settings.checkout?.requireDistrict && !input.shipping.district) throw fail.invalid("Please choose your district.");
    if (input.discountCode && cart.quote.discountError) throw fail.invalid(cart.quote.discountError);

    const customerId = cart.customerId!;
    const customerRef = col.customers().doc(customerId);
    const customerSnap = await tx.get(customerRef);
    const redemptionRef = cart.appliedRef ? cart.appliedRef.collection("redemptions").doc(customerId) : null;
    const redemption = redemptionRef ? await tx.get(redemptionRef) : null;
    // Customer-facing reference (legacy format). Checked for uniqueness inside the transaction.
    let orderNumber = "";
    for (let attempt = 0; attempt < 5 && !orderNumber; attempt++) {
      const candidate = generateOrderReference();
      const clash = await tx.get(col.orders().where("orderNumber", "==", candidate).limit(1));
      if (clash.empty) orderNumber = candidate;
    }
    if (!orderNumber) throw new Error("Could not allocate an order reference");

    // ── writes ──
    const orderRef = col.orders().doc();
    const items = cart.lines.map((l) => ({
      productId: l.productId, variantId: l.variantId, name: l.name, variantLabel: l.variantLabel, sku: l.sku,
      unitPrice: l.unitPrice, qty: l.qty, lineTotal: l.lineTotal, categoryId: l.categoryId, stockDeducted: l.stockTracked,
    }));
    const tracked = cart.lines.filter((l) => l.stockTracked);
    if (tracked.length) {
      applyStockChanges(tx, cart.products, tracked.map((l) => ({ productId: l.productId, variantId: l.variantId, delta: -l.qty, reason: "order" as const, note: `Order ${orderNumber}`, orderId: orderRef.id })), { id: "system", role: "storefront" });
    }
    const q = cart.quote;
    const order = {
      orderNumber, customerId, customerUid: uid,
      customer: { name: input.customer.name, phone: input.customer.phone, email: input.customer.email || null },
      recipient: input.recipient,
      shipping: input.shipping,
      items,
      giftBox: cart.giftBox ? { ...cart.giftBox, message: input.giftMessage } : null,
      pricing: { subtotal: q.subtotal, discountTotal: q.discountTotal, deliveryFee: q.deliveryFee, giftBoxFee: q.giftBoxFee, total: q.total, currency: "LKR" },
      discount: q.discount,
      payment: { method: "cod", status: "unpaid" },
      status: "pending_confirmation",
      customerNote: input.customerNote,
      confirmationAttempts: 0,
      courier: null,
      searchTokens: searchTokens({ words: [input.customer.name, input.recipient?.name, input.shipping.city], exact: [orderNumber, orderNumber.slice(3), input.customer.email], phones: [input.customer.phone, input.recipient?.phone] }),
      createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(), statusChangedAt: FieldValue.serverTimestamp(),
    };
    tx.set(orderRef, order);
    tx.set(orderRef.collection("events").doc(), { type: "created", from: null, to: "pending_confirmation", reason: null, actorId: uid ?? "customer", actorName: "Customer", actorRole: "customer", createdAt: FieldValue.serverTimestamp() });

    if (cart.appliedRef && q.discount) {
      tx.update(cart.appliedRef, { usageCount: FieldValue.increment(1) });
      tx.set(redemptionRef!, { count: Number(redemption?.get("count") ?? 0) + 1, lastOrderId: orderRef.id, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    }

    const isNew = !customerSnap.exists;
    const address = { address: input.shipping.address, city: input.shipping.city, district: input.shipping.district };
    const addresses = ((customerSnap.get("addresses") as typeof address[] | undefined) ?? []).filter((a) => a.address !== address.address || a.city !== address.city);
    tx.set(customerRef, {
      name: input.customer.name, phone: input.customer.phone, phoneNormalized: normalizePhone(input.customer.phone),
      email: input.customer.email || customerSnap.get("email") || null, uid: uid ?? customerSnap.get("uid") ?? null,
      addresses: [address, ...addresses].slice(0, 5),
      orderCount: FieldValue.increment(1), lastOrderAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
      searchTokens: searchTokens({ words: [input.customer.name], exact: [input.customer.email], phones: [input.customer.phone] }),
      ...(isNew ? { createdAt: FieldValue.serverTimestamp(), totalSpent: 0 } : {}),
    }, { merge: true });

    statsOrderPlaced(tx, { items, pricing: { total: q.total } }, isNew);
    tx.set(idemRef, { orderId: orderRef.id, orderNumber, total: q.total, createdAt: FieldValue.serverTimestamp() });
    return { orderId: orderRef.id, orderNumber, total: q.total, duplicate: false };
  });
});

/** Explicit opt-in only. Always answers the same way so it can't be used to probe the list. */
export const subscribeNewsletter = onCall(opts, async (req) => {
  const input = parse(newsletterSubscribeInput, req.data);
  await enforceRateLimit(`newsletter:${clientKey(req)}`, 3600, 5);
  const id = createHash("sha256").update(input.email).digest("hex");
  const ref = col.newsletter().doc(id);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (snap.exists && snap.get("status") === "subscribed") return;
    tx.set(ref, {
      email: input.email, status: "subscribed",
      consent: { given: true, text: "Be the first to discover new arrivals, beauty inspiration and exclusive offers.", source: input.source, at: FieldValue.serverTimestamp() },
      searchTokens: searchTokens({ words: [input.email.split("@")[0]], exact: [input.email] }),
      createdAt: snap.get("createdAt") ?? FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(), unsubscribedAt: null,
    });
  });
  return { ok: true };
});

/** Reviews start as pending. "Verified purchase" is only set when a delivered order proves it. */
export const submitReview = onCall(opts, async (req) => {
  const input = parse(submitReviewInput, req.data);
  await enforceRateLimit(`review:${clientKey(req)}`, 3600, 5);
  const product = await col.products().doc(input.productId).get();
  if (!product.exists || product.get("status") !== "published") throw fail.notFound("Product");
  let verified = false;
  let orderId: string | null = null;
  if (input.orderNumber && input.phone) {
    const ref = normalizeOrderReference(input.orderNumber);
    const s = ref ? await col.orders().where("orderNumber", "==", ref).limit(1).get() : { docs: [] };
    const o = s.docs[0];
    if (o && normalizePhone(String(o.get("customer.phone"))) === normalizePhone(input.phone) && o.get("status") === "delivered" &&
      ((o.get("items") as { productId: string }[]) ?? []).some((i) => i.productId === input.productId)) {
      verified = true;
      orderId = o.id;
    }
  }
  const ref = await col.reviews().add({
    productId: input.productId, productName: product.get("name"),
    customerId: req.auth?.uid ?? null, customerName: input.customerName,
    rating: input.rating, title: input.title, body: input.body, images: [],
    verifiedPurchase: verified, orderId, status: "pending",
    createdAt: FieldValue.serverTimestamp(), moderatedAt: null, moderatedBy: null,
  });
  return { id: ref.id, verifiedPurchase: verified };
});

type TrackResult =
  | { found: false; reason: "not_found" | "rate_limited" }
  | {
      found: true;
      order: {
        orderNumber: string; status: string; paymentStatus: string; createdAt: string; city: string;
        subtotal: number; discountTotal: number; deliveryFee: number; giftBoxFee: number; total: number; paymentMethod: string;
        courierName: string | null; trackingNumber: string | null; estimatedDeliveryDate: string | null;
        items: { name: string; variantLabel: string | null; qty: number }[];
        history: { status: string; at: string }[];
      };
    };

/**
 * Public order tracking (replaces the legacy `track_order`). Needs the reference AND the phone used at
 * checkout; every miss gets the same answer. Limited per caller and per reference so neither a single
 * client nor a distributed guesser can enumerate orders. Returns no address, email or full phone.
 */
export const trackOrder = onCall(opts, async (req): Promise<TrackResult> => {
  const input = parse(trackOrderInput, req.data);
  if (!(await rateLimit(`track:ip:${clientKey(req)}`, 900, 10))) return { found: false, reason: "rate_limited" };
  const reference = normalizeOrderReference(input.reference);
  const phone = normalizePhone(input.phone);
  if (!reference || !/^94\d{9}$/.test(phone)) return { found: false, reason: "not_found" };
  if (!(await rateLimit(`track:ref:${reference}`, 900, 8))) return { found: false, reason: "rate_limited" };

  const snap = await col.orders().where("orderNumber", "==", reference).limit(1).get();
  const doc = snap.docs[0];
  if (!doc || normalizePhone(String(doc.get("customer.phone") ?? "")) !== phone) return { found: false, reason: "not_found" };
  const o = doc.data();
  const iso = (t: unknown) => (t && typeof (t as { toDate?: () => Date }).toDate === "function" ? (t as { toDate: () => Date }).toDate().toISOString() : new Date(String(t)).toISOString());
  const events = await doc.ref.collection("events").where("type", "in", ["created", "status_change"]).orderBy("createdAt").limit(50).get();
  return {
    found: true,
    order: {
      orderNumber: o["orderNumber"], status: o["status"], paymentStatus: o["payment"]?.["status"] ?? "unpaid",
      createdAt: iso(o["createdAt"]), city: o["shipping"]?.["city"] ?? "",
      subtotal: o["pricing"]["subtotal"], discountTotal: o["pricing"]["discountTotal"] ?? 0, deliveryFee: o["pricing"]["deliveryFee"],
      giftBoxFee: o["pricing"]["giftBoxFee"] ?? 0, total: o["pricing"]["total"], paymentMethod: o["payment"]?.["method"] ?? "cod",
      courierName: o["courier"]?.["name"] || null, trackingNumber: o["courier"]?.["trackingNumber"] ?? null,
      estimatedDeliveryDate: o["estimatedDeliveryDate"] ?? null,
      items: ((o["items"] as { name: string; variantLabel: string | null; qty: number }[]) ?? []).map((i) => ({ name: i.name, variantLabel: i.variantLabel ?? null, qty: i.qty })),
      history: events.docs.map((e) => ({ status: String(e.get("to")), at: iso(e.get("createdAt")) })),
    },
  };
});
