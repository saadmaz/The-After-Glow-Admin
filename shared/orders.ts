/** Order lifecycle: statuses, allowed transitions and side effects. */

export const ORDER_STATUSES = [
  "pending_confirmation",
  "confirmed",
  "processing",
  "packed",
  "dispatched",
  "out_for_delivery",
  "delivered",
  "cancelled",
  "delivery_failed",
  "returned",
] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  pending_confirmation: "Pending Confirmation",
  confirmed: "Confirmed",
  processing: "Processing",
  packed: "Packed",
  dispatched: "Dispatched",
  out_for_delivery: "Out for Delivery",
  delivered: "Delivered",
  cancelled: "Cancelled",
  delivery_failed: "Delivery Failed",
  returned: "Returned",
};

export const ORDER_TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  pending_confirmation: ["confirmed", "cancelled"],
  confirmed: ["processing", "cancelled"],
  processing: ["packed", "cancelled"],
  packed: ["dispatched", "cancelled"],
  dispatched: ["out_for_delivery", "delivered", "delivery_failed"],
  out_for_delivery: ["delivered", "delivery_failed"],
  delivery_failed: ["dispatched", "returned", "cancelled"],
  delivered: ["returned"],
  cancelled: [],
  returned: [],
};

/** Transitions that must carry a reason. */
export const REASON_REQUIRED: readonly OrderStatus[] = ["cancelled", "delivery_failed", "returned"];

export const PAYMENT_STATUSES = ["unpaid", "paid", "refunded"] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const PAYMENT_METHODS = ["cod"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export function canTransition(from: OrderStatus, to: OrderStatus): boolean {
  return ORDER_TRANSITIONS[from].includes(to);
}

export type TransitionEffects = {
  /** Return the order's items to stock. */
  restock: boolean;
  /** New payment status, if it changes. */
  payment: PaymentStatus | null;
  /** Revenue delta to book on the day of the change (COD revenue = cash collected). */
  revenueDelta: 1 | -1 | 0;
  cancelled: boolean;
};

/**
 * Side effects of a status change. Stock is taken when the order is placed, so cancellation and
 * returns put it back. COD orders are paid when delivered; a return after payment is refunded.
 */
export function transitionEffects(
  from: OrderStatus,
  to: OrderStatus,
  payment: PaymentStatus,
): TransitionEffects {
  const effects: TransitionEffects = { restock: false, payment: null, revenueDelta: 0, cancelled: false };
  if (to === "cancelled") {
    effects.restock = true;
    effects.cancelled = true;
  }
  if (to === "returned") effects.restock = true;
  if (to === "delivered") {
    effects.payment = "paid";
    effects.revenueDelta = 1;
  }
  if (from === "delivered" && to === "returned") {
    effects.revenueDelta = -1;
    if (payment === "paid") effects.payment = "refunded";
  }
  return effects;
}

/** Customer-visible order reference shown at checkout and on courier sheets. */
export function orderNumberFromId(id: string): string {
  return `AG-${id.replace(/-/g, "").slice(0, 8).toUpperCase()}`;
}

export const OPEN_STATUSES: readonly OrderStatus[] = [
  "pending_confirmation",
  "confirmed",
  "processing",
  "packed",
  "dispatched",
  "out_for_delivery",
  "delivery_failed",
];

/** Alphabet of customer-facing references (Crockford base32: no I, L, O, U), as on the legacy store. */
export const ORDER_REF_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const ORDER_REF_RE = /^[0-9A-HJKMNP-TV-Z]{8}$/;

/** New order reference "AG-XXXXXXXX" (40 random bits). Uniqueness is checked by the caller. */
export function generateOrderReference(randomBytes: (n: number) => Uint8Array = (n) => crypto.getRandomValues(new Uint8Array(n))): string {
  const bytes = randomBytes(8);
  let s = "AG-";
  for (const b of bytes) s += ORDER_REF_ALPHABET[b % 32];
  return s;
}

/**
 * Accepts what customers type ("ag-1a2b 3c4d", "#1A2B3C4D", "AG-1A2B3C4O") and returns the canonical
 * "AG-XXXXXXXX", or null. O→0 and I/L→1 are safe because references never contain those letters.
 * Same rules as the legacy storefront, so references customers already have keep working.
 */
export function normalizeOrderReference(input: string): string | null {
  let s = input.toUpperCase().replace(/[^0-9A-Z]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  if (s.length === 10 && s.startsWith("AG")) s = s.slice(2);
  return ORDER_REF_RE.test(s) ? `AG-${s}` : null;
}
