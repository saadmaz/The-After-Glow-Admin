import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { z } from "zod";
import {
  discountInput,
  docId,
  giftBoxInput,
  newsletterExportInput,
  newsletterStatusInput,
  reviewModerateInput,
} from "@shared/schemas";
import { collectMediaPaths } from "@shared/media";
import { toCsv } from "@shared/courier";
import { db, col } from "../lib/firebase";
import { fail } from "../lib/errors";
import { audit, auditTx, diff } from "../lib/audit";
import { dayKey } from "../lib/stats";
import { action } from "./action";

// ── reviews ──────────────────────────────────────────────────────────────────
const moderateReview = action("reviews.moderate", reviewModerateInput, async (input, ctx) => {
  return db.runTransaction(async (tx) => {
    const ref = col.reviews().doc(input.id);
    const snap = await tx.get(ref);
    if (!snap.exists) throw fail.notFound("Review");
    const from = snap.get("status") as string;
    if (from === input.to) return { ok: true };
    const productRef = col.products().doc(String(snap.get("productId")));
    const product = await tx.get(productRef);
    const rating = Number(snap.get("rating"));
    // Approved-review aggregates on the product, used for star ratings on the storefront.
    const delta = (input.to === "approved" ? 1 : 0) - (from === "approved" ? 1 : 0);
    if (delta !== 0 && product.exists) {
      tx.update(productRef, { "rating.count": FieldValue.increment(delta), "rating.sum": FieldValue.increment(delta * rating) });
    }
    tx.update(ref, { status: input.to, moderatedAt: FieldValue.serverTimestamp(), moderatedBy: ctx.uid });
    tx.set(ref.collection("moderation").doc(), { from, to: input.to, reason: input.reason, actorId: ctx.uid, createdAt: FieldValue.serverTimestamp() });
    auditTx(tx, ctx, { action: `review.${input.to}`, targetType: "review", targetId: input.id, summary: `Review on ${snap.get("productName")}: ${from} → ${input.to}${input.reason ? ` (${input.reason})` : ""}` });
    return { ok: true };
  });
});

// ── promotions ───────────────────────────────────────────────────────────────
const saveDiscount = action("promotions.write", discountInput, async (input, ctx) => {
  const ref = col.discounts().doc(input.code);
  const snap = await ref.get();
  if (input.isNew && snap.exists) throw fail.exists("A discount with this code already exists.");
  if (!input.isNew && !snap.exists) throw fail.notFound("Discount");
  const { isNew, ...rest } = input;
  const doc = {
    ...rest,
    startAt: input.startAt != null ? Timestamp.fromMillis(input.startAt) : null,
    endAt: input.endAt != null ? Timestamp.fromMillis(input.endAt) : null,
    usageCount: snap.get("usageCount") ?? 0,
    updatedAt: FieldValue.serverTimestamp(), updatedBy: ctx.uid,
    ...(isNew ? { createdAt: FieldValue.serverTimestamp() } : {}),
  };
  const batch = db.batch();
  batch.set(ref, doc, { merge: true });
  // Public mirror carries only what the storefront needs to advertise the promotion — never usage data.
  const pubRef = col.promotionsPublic().doc(input.code);
  if (input.showOnStorefront && input.active && (input.endAt == null || input.endAt > Date.now())) {
    batch.set(pubRef, {
      label: input.publicLabel || input.description, type: input.type, value: input.value, kind: input.kind,
      bundleMinItems: input.bundleMinItems, minOrderValue: input.minOrderValue, automatic: input.automatic,
      code: input.automatic ? null : input.code, startAt: doc.startAt, endAt: doc.endAt,
      eligibleCategoryIds: input.eligibleCategoryIds, eligibleProductIds: input.eligibleProductIds, eligibleCollectionIds: input.eligibleCollectionIds,
    });
  } else batch.delete(pubRef);
  batch.set(col.audit().doc(), {
    actorId: ctx.uid, actorEmail: ctx.email, actorRole: ctx.role, action: isNew ? "discount.created" : "discount.updated",
    targetType: "discount", targetId: input.code, summary: `${isNew ? "Created" : "Updated"} discount ${input.code}: ${input.type === "percent" ? `${input.value}%` : `LKR ${input.value}`} ${input.active ? "(active)" : "(inactive)"}`,
    changes: diff(snap.data(), doc as Record<string, unknown>, ["type", "value", "active", "kind", "minOrderValue", "usageLimit"]), createdAt: FieldValue.serverTimestamp(),
  });
  await batch.commit();
  return { code: input.code };
});

const deleteDiscount = action("promotions.write", z.object({ code: docId }), async ({ code }, ctx) => {
  const ref = col.discounts().doc(code);
  const snap = await ref.get();
  if (!snap.exists) throw fail.notFound("Discount");
  if (Number(snap.get("usageCount") ?? 0) > 0) throw fail.conflict("This code has been used on orders, so it's kept for records. Deactivate it instead.");
  await Promise.all([ref.delete(), col.promotionsPublic().doc(code).delete()]);
  await audit(ctx, { action: "discount.deleted", targetType: "discount", targetId: code, summary: `Deleted discount ${code}` });
  return { ok: true };
});

// ── gift boxes ───────────────────────────────────────────────────────────────
const saveGiftBox = action("catalog.write", giftBoxInput, async (input, ctx) => {
  const ref = input.id ? col.giftBoxes().doc(input.id) : col.giftBoxes().doc();
  if (input.id && !(await ref.get()).exists) throw fail.notFound("Gift box");
  const { id: _id, ...rest } = input;
  await ref.set({
    ...rest, mediaPaths: [...collectMediaPaths({ image: input.image })],
    updatedAt: FieldValue.serverTimestamp(), updatedBy: ctx.uid,
    ...(input.id ? {} : { createdAt: FieldValue.serverTimestamp() }),
  }, { merge: true });
  await audit(ctx, { action: input.id ? "giftbox.updated" : "giftbox.created", targetType: "giftBox", targetId: ref.id, summary: `${input.id ? "Updated" : "Created"} gift box “${input.name}” (LKR ${input.price})` });
  return { id: ref.id };
});

const deleteGiftBox = action("catalog.write", z.object({ id: docId }), async ({ id }, ctx) => {
  const ref = col.giftBoxes().doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw fail.notFound("Gift box");
  await ref.delete();
  await audit(ctx, { action: "giftbox.deleted", targetType: "giftBox", targetId: id, summary: `Deleted gift box “${snap.get("name")}”` });
  return { ok: true };
});

// ── newsletter ───────────────────────────────────────────────────────────────
const setSubscriberStatus = action("newsletter.manage", newsletterStatusInput, async (input, ctx) => {
  const ref = col.newsletter().doc(input.id);
  const snap = await ref.get();
  if (!snap.exists) throw fail.notFound("Subscriber");
  if (input.status === "subscribed" && snap.get("status") === "unsubscribed") {
    // Re-subscribing needs fresh consent from the person, not an admin toggle.
    throw fail.conflict("Someone who unsubscribed must sign up again themselves — admins can't re-subscribe them.");
  }
  await ref.update({ status: input.status, updatedAt: FieldValue.serverTimestamp(), unsubscribedAt: input.status === "unsubscribed" ? FieldValue.serverTimestamp() : null });
  await audit(ctx, { action: "newsletter.status_changed", targetType: "subscriber", targetId: input.id, summary: `Subscriber set to ${input.status}` });
  return { ok: true };
});

const exportSubscribers = action("newsletter.manage", newsletterExportInput, async (input, ctx) => {
  let q = col.newsletter().orderBy("createdAt", "desc") as FirebaseFirestore.Query;
  if (input.status !== "all") q = col.newsletter().where("status", "==", input.status).orderBy("createdAt", "desc");
  const snap = await q.limit(20000).get();
  const rows = snap.docs.map((d) => {
    const x = d.data();
    return [x["email"], x["status"], x["createdAt"]?.toDate?.().toISOString() ?? "", x["consent"]?.["source"] ?? "", x["consent"]?.["at"]?.toDate?.().toISOString() ?? ""];
  });
  await audit(ctx, { action: "newsletter.exported", targetType: "subscriber", targetId: input.status, summary: `Exported ${rows.length} subscriber(s) (${input.status})` });
  return { csv: toCsv(["email", "status", "subscribed_at", "consent_source", "consent_at"], rows), filename: `newsletter-${input.status}-${dayKey()}.csv`, count: rows.length };
});

export const marketingActions = {
  "reviews.moderate": moderateReview,
  "promotions.save": saveDiscount,
  "promotions.delete": deleteDiscount,
  "giftBoxes.save": saveGiftBox,
  "giftBoxes.delete": deleteGiftBox,
  "newsletter.setStatus": setSubscriberStatus,
  "newsletter.export": exportSubscribers,
};
