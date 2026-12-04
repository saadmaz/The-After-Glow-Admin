import { FieldValue } from "firebase-admin/firestore";
import {
  canTransition,
  ORDER_STATUS_LABELS,
  REASON_REQUIRED,
  transitionEffects,
  type OrderStatus,
  type PaymentStatus,
} from "@shared/orders";
import { confirmationAttemptInput, orderDeliveryInput, orderExportInput, orderNoteInput, orderStatusInput } from "@shared/schemas";
import { courierCsv, DEFAULT_COURIER_TEMPLATES, type CourierOrderRow, type CourierTemplate } from "@shared/courier";
import { db, col } from "../lib/firebase";
import { fail } from "../lib/errors";
import { audit, auditTx } from "../lib/audit";
import { statsStatusChange, dayKey } from "../lib/stats";
import { applyStockChanges, readProducts, type StockChange } from "./inventory";
import { action } from "./action";

type OrderItem = {
  productId: string;
  variantId: string | null;
  name: string;
  variantLabel: string | null;
  qty: number;
  lineTotal: number;
  categoryId: string | null;
  stockDeducted?: boolean;
};

const updateStatus = action("orders.update", orderStatusInput, async (input, ctx) => {
  if (REASON_REQUIRED.includes(input.to) && !input.reason)
    throw fail.invalid(`Please give a reason for marking the order ${ORDER_STATUS_LABELS[input.to].toLowerCase()}.`);
  return db.runTransaction(async (tx) => {
    const ref = col.orders().doc(input.orderId);
    const snap = await tx.get(ref);
    if (!snap.exists) throw fail.notFound("Order");
    const order = snap.data()!;
    const from = order["status"] as OrderStatus;
    if (!canTransition(from, input.to))
      throw fail.conflict(`An order can't go from ${ORDER_STATUS_LABELS[from]} to ${ORDER_STATUS_LABELS[input.to]}.`);
    const payment = (order["payment"]?.["status"] ?? "unpaid") as PaymentStatus;
    const effects = transitionEffects(from, input.to, payment);
    const items = (order["items"] ?? []) as OrderItem[];

    // ── reads (must precede writes) ──
    const restockItems = effects.restock ? items.filter((i) => i.stockDeducted) : [];
    const products = restockItems.length ? await readProducts(tx, restockItems.map((i) => i.productId)) : new Map();
    const customerRef = order["customerId"] ? col.customers().doc(String(order["customerId"])) : null;

    // ── writes ──
    if (restockItems.length) {
      const changes: StockChange[] = restockItems
        .filter((i) => products.has(i.productId))
        .map((i) => ({
          productId: i.productId, variantId: i.variantId, delta: i.qty,
          reason: input.to === "returned" ? "return" : "order_cancelled", note: `Order ${order["orderNumber"]}`, orderId: ref.id,
        }));
      applyStockChanges(tx, products, changes, { id: ctx.uid, role: ctx.role });
    }
    const patch: Record<string, unknown> = {
      status: input.to,
      statusChangedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    };
    if (effects.payment) patch["payment.status"] = effects.payment;
    if (restockItems.length) patch["items"] = items.map((i) => ({ ...i, stockDeducted: false }));
    tx.update(ref, patch);
    tx.set(ref.collection("events").doc(), {
      type: "status_change", from, to: input.to, reason: input.reason,
      actorId: ctx.uid, actorName: ctx.name || ctx.email, actorRole: ctx.role, createdAt: FieldValue.serverTimestamp(),
    });
    if (effects.payment) {
      tx.set(ref.collection("events").doc(), {
        type: "payment", from: payment, to: effects.payment, reason: input.to === "delivered" ? "Cash collected on delivery" : input.reason,
        actorId: ctx.uid, actorName: ctx.name || ctx.email, actorRole: ctx.role, createdAt: FieldValue.serverTimestamp(),
      });
    }
    statsStatusChange(tx, order as never, { revenueDelta: effects.revenueDelta, cancelled: effects.cancelled, to: input.to });
    if (customerRef && effects.revenueDelta !== 0) {
      tx.set(customerRef, { totalSpent: FieldValue.increment(effects.revenueDelta * Number(order["pricing"]?.["total"] ?? 0)) }, { merge: true });
    }
    auditTx(tx, ctx, {
      action: "order.status_changed", targetType: "order", targetId: ref.id,
      summary: `${order["orderNumber"]}: ${ORDER_STATUS_LABELS[from]} → ${ORDER_STATUS_LABELS[input.to]}${input.reason ? ` (${input.reason})` : ""}`,
      changes: { status: { from, to: input.to } },
    });
    return { status: input.to };
  });
});

const recordAttempt = action("orders.update", confirmationAttemptInput, async (input, ctx) => {
  const ref = col.orders().doc(input.orderId);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw fail.notFound("Order");
    if (snap.get("status") !== "pending_confirmation") throw fail.conflict("Only orders awaiting confirmation can log attempts.");
    tx.update(ref, { confirmationAttempts: FieldValue.increment(1), lastAttemptAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
    tx.set(ref.collection("events").doc(), {
      type: "confirmation_attempt", from: null, to: null, reason: input.outcome, note: input.note,
      actorId: ctx.uid, actorName: ctx.name || ctx.email, actorRole: ctx.role, createdAt: FieldValue.serverTimestamp(),
    });
    auditTx(tx, ctx, { action: "order.confirmation_attempt", targetType: "order", targetId: ref.id, summary: `${snap.get("orderNumber")}: confirmation attempt (${input.outcome})` });
  });
  return { ok: true };
});

const addNote = action("orders.update", orderNoteInput, async (input, ctx) => {
  const ref = col.orders().doc(input.orderId);
  const snap = await ref.get();
  if (!snap.exists) throw fail.notFound("Order");
  await ref.collection("notes").add({ body: input.body, authorId: ctx.uid, authorName: ctx.name || ctx.email, createdAt: FieldValue.serverTimestamp() });
  await ref.update({ updatedAt: FieldValue.serverTimestamp(), noteCount: FieldValue.increment(1) });
  await audit(ctx, { action: "order.note_added", targetType: "order", targetId: ref.id, summary: `${snap.get("orderNumber")}: internal note added` });
  return { ok: true };
});

const setDelivery = action("orders.update", orderDeliveryInput, async (input, ctx) => {
  const ref = col.orders().doc(input.orderId);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw fail.notFound("Order");
    const prev = (snap.get("courier") as { name?: string; trackingNumber?: string | null; exportedAt?: unknown } | null) ?? null;
    const name = input.courierName || null;
    const courier = name || input.trackingNumber ? { name: name ?? prev?.name ?? "", trackingNumber: input.trackingNumber || null, exportedAt: prev?.exportedAt ?? null } : null;
    tx.update(ref, { courier, estimatedDeliveryDate: input.estimatedDeliveryDate, updatedAt: FieldValue.serverTimestamp() });
    tx.set(ref.collection("events").doc(), {
      type: "courier", from: null, to: null,
      reason: [courier?.name, courier?.trackingNumber, input.estimatedDeliveryDate && `ETA ${input.estimatedDeliveryDate}`].filter(Boolean).join(" · ") || "Delivery details cleared",
      actorId: ctx.uid, actorName: ctx.name || ctx.email, actorRole: ctx.role, createdAt: FieldValue.serverTimestamp(),
    });
    auditTx(tx, ctx, {
      action: "order.delivery_updated", targetType: "order", targetId: ref.id,
      summary: `${snap.get("orderNumber")}: delivery details updated`,
      changes: {
        courier: { from: prev?.name ?? null, to: courier?.name ?? null },
        trackingNumber: { from: prev?.trackingNumber ?? null, to: courier?.trackingNumber ?? null },
        estimatedDeliveryDate: { from: snap.get("estimatedDeliveryDate") ?? null, to: input.estimatedDeliveryDate },
      },
    });
    return { ok: true };
  });
});

export async function courierTemplates(): Promise<CourierTemplate[]> {
  const snap = await col.settings().doc("private").get();
  const list = snap.get("couriers") as CourierTemplate[] | undefined;
  return list?.length ? list : DEFAULT_COURIER_TEMPLATES;
}

const exportOrders = action("orders.export", orderExportInput, async (input, ctx) => {
  const template = (await courierTemplates()).find((t) => t.id === input.templateId);
  if (!template) throw fail.invalid("Unknown courier template.");
  const snaps = await db.getAll(...input.orderIds.map((id) => col.orders().doc(id)));
  const orders = snaps.filter((s) => s.exists);
  const skipped = orders.filter((s) => ["cancelled", "returned", "delivered"].includes(s.get("status")));
  const rows: CourierOrderRow[] = orders
    .filter((s) => !skipped.includes(s))
    .map((s) => {
      const o = s.data()!;
      const items = (o["items"] ?? []) as OrderItem[];
      const created = o["createdAt"]?.toDate?.() as Date | undefined;
      return {
        orderNumber: o["orderNumber"],
        recipientName: o["recipient"]?.["name"] ?? o["customer"]?.["name"] ?? "",
        recipientPhone: o["recipient"]?.["phone"] ?? o["customer"]?.["phone"] ?? "",
        address: o["shipping"]?.["address"] ?? "",
        city: o["shipping"]?.["city"] ?? "",
        district: o["shipping"]?.["district"] ?? "",
        codAmount: o["payment"]?.["status"] === "unpaid" ? Number(o["pricing"]?.["total"] ?? 0) : 0,
        itemCount: items.reduce((n, i) => n + i.qty, 0),
        itemsSummary: items.map((i) => `${i.name}${i.variantLabel ? ` (${i.variantLabel})` : ""} x${i.qty}`).join("; "),
        deliveryInstructions: o["shipping"]?.["instructions"] ?? "",
        orderDate: created ? dayKey(created) : "",
      };
    });
  if (rows.length === 0) throw fail.conflict("None of the selected orders can be exported (cancelled, returned or delivered orders are skipped).");
  const csv = courierCsv(template, rows);
  const exported = orders.filter((s) => !skipped.includes(s));
  const batch = db.batch();
  for (const s of exported) {
    if (input.markCourier) batch.update(s.ref, { courier: { name: template.name, trackingNumber: s.get("courier.trackingNumber") ?? null, exportedAt: FieldValue.serverTimestamp() } });
    batch.set(s.ref.collection("events").doc(), {
      type: "export", from: null, to: null, reason: `Exported to ${template.name} CSV`,
      actorId: ctx.uid, actorName: ctx.name || ctx.email, actorRole: ctx.role, createdAt: FieldValue.serverTimestamp(),
    });
  }
  await batch.commit();
  await audit(ctx, {
    action: "orders.exported", targetType: "order", targetId: exported.map((s) => s.get("orderNumber")).join(",").slice(0, 400),
    summary: `Exported ${rows.length} order(s) for ${template.name}`,
  });
  return { csv, filename: `${template.id}-${dayKey()}-${rows.length}-orders.csv`, count: rows.length, skipped: skipped.map((s) => s.get("orderNumber")) };
});

export const orderActions = {
  "orders.updateStatus": updateStatus,
  "orders.recordAttempt": recordAttempt,
  "orders.addNote": addNote,
  "orders.setDelivery": setDelivery,
  "orders.export": exportOrders,
};
