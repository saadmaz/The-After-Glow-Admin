import { FieldValue, type Transaction } from "firebase-admin/firestore";
import { businessDay, statsMapKey } from "@shared/text";
import { col } from "./firebase";

export const dayKey = businessDay;

type OrderLike = {
  items: { productId: string; categoryId: string | null; qty: number; lineTotal: number }[];
  pricing: { total: number };
};


export const safeKey = statsMapKey;

/**
 * Daily aggregates for the dashboard, maintained with increments inside the same transaction as the
 * order write (no triggers → no double counting on retries).
 */
export function statsOrderPlaced(tx: Transaction, order: OrderLike, newCustomer: boolean, at = new Date()) {
  const key = dayKey(at);
  const data: Record<string, unknown> = {
    date: key,
    ordersPlaced: FieldValue.increment(1),
    orderValue: FieldValue.increment(order.pricing.total),
    updatedAt: FieldValue.serverTimestamp(),
  };
  if (newCustomer) data["newCustomers"] = FieldValue.increment(1);
  // Product/category breakdowns use nested maps: set() with merge increments them per field.
  const productUnits: Record<string, unknown> = {};
  const productRevenue: Record<string, unknown> = {};
  const categoryRevenue: Record<string, unknown> = {};
  for (const i of order.items) {
    const p = safeKey(i.productId);
    productUnits[p] = FieldValue.increment(i.qty);
    productRevenue[p] = FieldValue.increment(i.lineTotal);
    if (i.categoryId) categoryRevenue[safeKey(i.categoryId)] = FieldValue.increment(i.lineTotal);
  }
  tx.set(col.statsDays().doc(key), { ...data, productUnits, productRevenue, categoryRevenue }, { merge: true });
}

export function statsStatusChange(
  tx: Transaction,
  order: OrderLike,
  effects: { revenueDelta: number; cancelled: boolean; to: string },
  at = new Date(),
) {
  const key = dayKey(at);
  const data: Record<string, unknown> = { date: key, updatedAt: FieldValue.serverTimestamp() };
  if (effects.revenueDelta !== 0) data["revenue"] = FieldValue.increment(effects.revenueDelta * order.pricing.total);
  if (effects.to === "delivered") data["deliveredCount"] = FieldValue.increment(1);
  if (effects.to === "returned") data["returnedCount"] = FieldValue.increment(1);
  if (effects.cancelled) {
    data["cancelledCount"] = FieldValue.increment(1);
    data["cancelledValue"] = FieldValue.increment(order.pricing.total);
  }
  tx.set(col.statsDays().doc(key), data, { merge: true });
}
