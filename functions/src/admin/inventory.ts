import { FieldValue, type Transaction, type DocumentReference } from "firebase-admin/firestore";
import { inventoryAdjustInput } from "@shared/schemas";
import { db, col } from "../lib/firebase";
import { fail } from "../lib/errors";
import { auditTx } from "../lib/audit";
import type { AdminContext } from "../lib/context";
import { action } from "./action";

type Doc = Record<string, unknown>;
type Variant = { id: string; label: string; stock: number; available: boolean } & Doc;

export type StockChange = {
  productId: string;
  variantId: string | null;
  delta: number;
  reason: "received" | "damaged" | "correction" | "order" | "order_cancelled" | "return";
  note: string | null;
  orderId: string | null;
};

/**
 * Applies stock changes to already-read product docs inside a transaction. Throws if any change
 * would make stock negative. Availability flips automatically for tracked products.
 */
export function applyStockChanges(
  tx: Transaction,
  products: Map<string, { ref: DocumentReference; data: Doc }>,
  changes: StockChange[],
  actor: { id: string; role: string },
) {
  const touched = new Set<string>();
  for (const c of changes) {
    const p = products.get(c.productId);
    if (!p) throw fail.notFound(`Product ${c.productId}`);
    const inv = (p.data["inventory"] ?? {}) as { track?: boolean; stock?: number };
    let previous: number;
    let next: number;
    let variantLabel: string | null = null;
    if (c.variantId) {
      const variants = (p.data["variants"] ?? []) as Variant[];
      const v = variants.find((x) => x.id === c.variantId);
      if (!v) throw fail.notFound(`Variant ${c.variantId}`);
      previous = Number(v.stock ?? 0);
      next = previous + c.delta;
      if (next < 0) throw fail.conflict(`Not enough stock for ${p.data["name"]} (${v.label}): ${previous} left.`);
      v.stock = next;
      variantLabel = v.label;
      inv.stock = variants.reduce((n, x) => n + Number(x.stock ?? 0), 0);
    } else {
      previous = Number(inv.stock ?? 0);
      next = previous + c.delta;
      if (next < 0) throw fail.conflict(`Not enough stock for ${p.data["name"]}: ${previous} left.`);
      inv.stock = next;
    }
    p.data["inventory"] = inv;
    if (inv.track) {
      if (inv.stock === 0 && p.data["availability"] === "in_stock") p.data["availability"] = "out_of_stock";
      if ((inv.stock ?? 0) > 0 && p.data["availability"] === "out_of_stock") p.data["availability"] = "in_stock";
    }
    touched.add(c.productId);
    tx.set(col.inventoryMovements().doc(), {
      productId: c.productId, productName: p.data["name"], variantId: c.variantId, variantLabel,
      previous, next, delta: c.delta, reason: c.reason, note: c.note, orderId: c.orderId,
      actorId: actor.id, actorRole: actor.role, createdAt: FieldValue.serverTimestamp(),
    });
  }
  for (const id of touched) {
    const p = products.get(id)!;
    tx.update(p.ref, {
      inventory: p.data["inventory"],
      variants: p.data["variants"] ?? [],
      availability: p.data["availability"],
      stockUpdatedAt: FieldValue.serverTimestamp(),
    });
  }
}

export async function readProducts(tx: Transaction, ids: string[]) {
  const unique = [...new Set(ids)];
  const refs = unique.map((id) => col.products().doc(id));
  const snaps = refs.length ? await tx.getAll(...refs) : [];
  const map = new Map<string, { ref: DocumentReference; data: Doc }>();
  snaps.forEach((s) => s.exists && map.set(s.id, { ref: s.ref, data: s.data() as Doc }));
  return map;
}

const adjust = action("inventory.adjust", inventoryAdjustInput, async (input, ctx: AdminContext) => {
  return db.runTransaction(async (tx) => {
    const products = await readProducts(tx, [input.productId]);
    const p = products.get(input.productId);
    if (!p) throw fail.notFound("Product");
    let current: number;
    if (input.variantId) {
      const v = ((p.data["variants"] ?? []) as Variant[]).find((x) => x.id === input.variantId);
      if (!v) throw fail.notFound("Variant");
      current = Number(v.stock ?? 0);
    } else {
      if (p.data["hasVariants"]) throw fail.invalid("This product has variants — adjust a specific variant.");
      current = Number((p.data["inventory"] as Doc | undefined)?.["stock"] ?? 0);
    }
    const delta = input.mode === "set" ? input.amount - current : input.amount;
    if (input.mode === "set" && input.amount < 0) throw fail.invalid("Stock can't be negative.");
    if (delta === 0) throw fail.invalid("That doesn't change the stock level.");
    applyStockChanges(tx, products, [{ productId: input.productId, variantId: input.variantId, delta, reason: input.reason, note: input.note, orderId: null }], { id: ctx.uid, role: ctx.role });
    auditTx(tx, ctx, {
      action: "inventory.adjusted", targetType: "product", targetId: input.productId,
      summary: `Stock ${current} → ${current + delta} (${delta > 0 ? "+" : ""}${delta}) for ${p.data["name"]}${input.variantId ? ` / ${input.variantId}` : ""} — ${input.reason}`,
    });
    return { previous: current, next: current + delta };
  });
});

export const inventoryActions = { "inventory.adjust": adjust };
