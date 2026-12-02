/**
 * Cart pricing engine. Runs ONLY on the trusted backend (quoteCart / placeOrder) with prices read
 * from Firestore; the storefront displays the result and never decides the payable amount.
 */

export type DeliverySettings = {
  enabled: boolean;
  freeThreshold: number | null;
  defaultFee: number;
  districtFees: Record<string, number>;
  cityFees: Record<string, number>;
};

export type PricedLine = {
  productId: string;
  variantId: string | null;
  categoryId: string | null;
  collectionIds: string[];
  unitPrice: number;
  qty: number;
  /** Gift sets etc. can be excluded from the free-delivery threshold. Defaults to true. */
  countsTowardFreeDelivery?: boolean;
};

export type DiscountRule = {
  code: string;
  description: string;
  type: "percent" | "fixed";
  value: number;
  kind: "standard" | "bundle";
  bundleMinItems: number | null;
  eligibleProductIds: string[];
  eligibleCategoryIds: string[];
  eligibleCollectionIds: string[];
  minOrderValue: number;
  automatic: boolean;
  active: boolean;
  startAt: number | null;
  endAt: number | null;
  usageLimit: number | null;
  usageCount: number;
  perCustomerLimit: number | null;
};

export type DiscountCheck =
  | { ok: true; amount: number }
  | { ok: false; reason: "inactive" | "not_started" | "expired" | "usage_limit" | "customer_limit" | "min_order" | "not_eligible" };

export const DISCOUNT_REASON_MESSAGES: Record<Exclude<DiscountCheck, { ok: true }>["reason"], string> = {
  inactive: "This code is not active.",
  not_started: "This code is not active yet.",
  expired: "This code has expired.",
  usage_limit: "This code has reached its usage limit.",
  customer_limit: "You have already used this code.",
  min_order: "Your order doesn't meet the minimum value for this code.",
  not_eligible: "This code doesn't apply to the items in your bag.",
};

export function effectivePrice(price: number, salePrice: number | null | undefined): number {
  return salePrice != null && salePrice > 0 && salePrice < price ? salePrice : price;
}

export function subtotalOf(lines: PricedLine[]): number {
  return lines.reduce((n, l) => n + l.unitPrice * l.qty, 0);
}

function lineEligible(rule: DiscountRule, l: PricedLine): boolean {
  const none =
    rule.eligibleProductIds.length === 0 &&
    rule.eligibleCategoryIds.length === 0 &&
    rule.eligibleCollectionIds.length === 0;
  return (
    none ||
    rule.eligibleProductIds.includes(l.productId) ||
    (l.categoryId != null && rule.eligibleCategoryIds.includes(l.categoryId)) ||
    l.collectionIds.some((c) => rule.eligibleCollectionIds.includes(c))
  );
}

export function evaluateDiscount(
  rule: DiscountRule,
  lines: PricedLine[],
  now: number,
  customerRedemptions: number,
): DiscountCheck {
  if (!rule.active) return { ok: false, reason: "inactive" };
  if (rule.startAt != null && now < rule.startAt) return { ok: false, reason: "not_started" };
  if (rule.endAt != null && now >= rule.endAt) return { ok: false, reason: "expired" };
  if (rule.usageLimit != null && rule.usageCount >= rule.usageLimit) return { ok: false, reason: "usage_limit" };
  if (rule.perCustomerLimit != null && customerRedemptions >= rule.perCustomerLimit)
    return { ok: false, reason: "customer_limit" };
  const subtotal = subtotalOf(lines);
  if (subtotal < rule.minOrderValue) return { ok: false, reason: "min_order" };
  const eligible = lines.filter((l) => lineEligible(rule, l));
  if (eligible.length === 0) return { ok: false, reason: "not_eligible" };
  if (rule.kind === "bundle") {
    const distinct = new Set(eligible.map((l) => `${l.productId}:${l.variantId ?? ""}`)).size;
    if (distinct < (rule.bundleMinItems ?? 2)) return { ok: false, reason: "not_eligible" };
  }
  const base = subtotalOf(eligible);
  const amount =
    rule.type === "percent"
      ? Math.round((base * Math.min(100, Math.max(0, rule.value))) / 100)
      : Math.min(rule.value, base);
  return amount > 0 ? { ok: true, amount } : { ok: false, reason: "not_eligible" };
}

/** Sum of the lines that count toward the free-delivery threshold. */
export function freeDeliveryEligibleSubtotal(lines: PricedLine[]): number {
  return subtotalOf(lines.filter((l) => l.countsTowardFreeDelivery !== false));
}

/**
 * Delivery fee: free at or above the threshold (measured on the eligible subtotal, before discounts),
 * otherwise city fee → district fee → default fee.
 */
export function deliveryFeeFor(
  settings: DeliverySettings,
  subtotal: number,
  location: { city?: string | null; district?: string | null },
  eligibleSubtotal: number = subtotal,
): number {
  if (subtotal <= 0) return 0;
  if (settings.freeThreshold != null && eligibleSubtotal >= settings.freeThreshold) return 0;
  const city = location.city?.trim().toLowerCase();
  const district = location.district?.trim().toLowerCase();
  const cityFee = city ? lookup(settings.cityFees, city) : undefined;
  if (cityFee != null) return cityFee;
  const districtFee = district ? lookup(settings.districtFees, district) : undefined;
  if (districtFee != null) return districtFee;
  return settings.defaultFee;
}

function lookup(map: Record<string, number>, key: string): number | undefined {
  for (const [k, v] of Object.entries(map)) if (k.trim().toLowerCase() === key) return v;
  return undefined;
}

export type Quote = {
  subtotal: number;
  discountTotal: number;
  discount: { code: string; description: string; amount: number } | null;
  discountError: string | null;
  deliveryFee: number;
  /** How much more (of eligible items) unlocks free delivery; null when there is no threshold or it's already met. */
  freeDeliveryRemaining: number | null;
  giftBoxFee: number;
  total: number;
};

/**
 * Applies at most ONE discount: the larger of the customer's code and any automatic promotion
 * (e.g. the routine builder's 10% bundle). Discounts don't stack.
 */
export function quote(input: {
  lines: PricedLine[];
  code: { rule: DiscountRule; customerRedemptions: number } | null;
  automatic: DiscountRule[];
  delivery: DeliverySettings;
  location: { city?: string | null; district?: string | null };
  giftBoxFee: number;
  now: number;
}): Quote {
  const subtotal = subtotalOf(input.lines);
  let best: { rule: DiscountRule; amount: number } | null = null;
  let discountError: string | null = null;
  if (input.code) {
    const r = evaluateDiscount(input.code.rule, input.lines, input.now, input.code.customerRedemptions);
    if (r.ok) best = { rule: input.code.rule, amount: r.amount };
    else discountError = DISCOUNT_REASON_MESSAGES[r.reason];
  }
  for (const rule of input.automatic) {
    if (!rule.automatic) continue;
    const r = evaluateDiscount(rule, input.lines, input.now, 0);
    if (r.ok && (!best || r.amount > best.amount)) best = { rule, amount: r.amount };
  }
  const discountTotal = Math.min(best?.amount ?? 0, subtotal);
  const eligible = freeDeliveryEligibleSubtotal(input.lines);
  const deliveryFee = deliveryFeeFor(input.delivery, subtotal, input.location, eligible);
  const threshold = input.delivery.freeThreshold;
  return {
    subtotal,
    discountTotal,
    discount: best ? { code: best.rule.code, description: best.rule.description, amount: discountTotal } : null,
    discountError,
    deliveryFee,
    freeDeliveryRemaining: threshold != null && eligible < threshold ? threshold - eligible : null,
    giftBoxFee: input.giftBoxFee,
    total: subtotal - discountTotal + deliveryFee + input.giftBoxFee,
  };
}
