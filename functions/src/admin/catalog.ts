import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { z } from "zod";
import { categoryInput, collectionInput, productInput, productStatusInput, slug } from "@shared/schemas";
import { collectMediaPaths } from "@shared/media";
import { searchTokens } from "@shared/text";
import { db, col } from "../lib/firebase";
import { fail } from "../lib/errors";
import { assertPerm } from "../lib/context";
import { audit, auditTx, diff } from "../lib/audit";
import { action } from "./action";

type Doc = Record<string, unknown>;

/** Requirements for a product to be visible on the storefront. */
export function publishProblems(p: Doc): string[] {
  const problems: string[] = [];
  if (!Array.isArray(p["images"]) || p["images"].length === 0) problems.push("add at least one image");
  if (!p["description"] && !p["shortDescription"]) problems.push("add a description");
  if (!(Number(p["price"]) > 0)) problems.push("set a price");
  if (!p["categoryId"]) problems.push("choose a category");
  return problems;
}

const saveProduct = action("catalog.write", productInput, async (input, ctx) => {
  const ref = col.products().doc(input.id);
  const result = await db.runTransaction(async (tx) => {
    const [snap, catSnap] = await Promise.all([tx.get(ref), tx.get(col.categories().doc(input.categoryId))]);
    if (input.isNew && snap.exists) throw fail.exists("A product with this URL slug already exists.");
    if (!input.isNew && !snap.exists) throw fail.notFound("Product");
    if (!catSnap.exists) throw fail.invalid("Choose an existing category.");
    const prev = snap.data() as Doc | undefined;
    // Editing a live product changes the storefront immediately, so it needs publish rights.
    if (prev?.["status"] === "published") assertPerm(ctx, "catalog.publish");

    // Stock is never set from the product form after creation, only via inventory.adjust.
    const prevVariants = new Map(
      ((prev?.["variants"] as Doc[] | undefined) ?? []).map((v) => [String(v["id"]), v] as const),
    );
    const variants = input.hasVariants
      ? input.variants.map(({ initialStock, ...v }) => ({
          ...v,
          stock: prevVariants.has(v.id) ? Number(prevVariants.get(v.id)!["stock"] ?? 0) : initialStock,
        }))
      : [];
    const prevStock = Number((prev?.["inventory"] as Doc | undefined)?.["stock"] ?? 0);
    const prevHadVariants = prev?.["hasVariants"] === true;
    const baseStock = input.isNew || prevHadVariants ? (input.hasVariants ? 0 : input.inventory.initialStock) : prevStock;
    const stock = input.hasVariants ? variants.reduce((n, v) => n + v.stock, 0) : baseStock;

    const doc: Doc = {
      name: input.name,
      slug: input.id,
      sku: input.sku,
      shortDescription: input.shortDescription,
      description: input.description,
      howToUse: input.howToUse,
      categoryId: input.categoryId,
      categoryName: String(catSnap.get("name") ?? ""),
      productType: input.productType,
      brand: input.brand,
      tags: input.tags,
      benefits: input.benefits,
      price: input.price,
      salePrice: input.salePrice,
      currency: "LKR",
      taxIncluded: input.taxIncluded,
      showDiscountBadge: input.showDiscountBadge,
      inventory: { track: input.inventory.track, stock, lowStockThreshold: input.inventory.lowStockThreshold },
      availability: input.availability,
      images: input.images,
      video: input.video,
      flags: input.flags,
      origin: input.origin,
      authenticity: input.authenticity,
      // A rank only means something in the best-sellers rail, so it's dropped when the flag is off.
      bestsellerRank: input.flags.bestseller ? input.bestsellerRank : null,
      skincare: input.productType === "skincare" ? input.skincare : null,
      fragrance: input.productType === "fragrance" ? input.fragrance : null,
      hasVariants: input.hasVariants,
      variants,
      countsTowardFreeDelivery: input.countsTowardFreeDelivery,
      related: input.related,
      searchTokens: searchTokens({
        words: [input.name, input.brand, input.categoryId, input.origin, ...input.tags],
        exact: [input.id, input.sku, input.authenticity.batch, ...variants.map((v) => v.sku)],
      }),
      updatedAt: FieldValue.serverTimestamp(),
      updatedBy: ctx.uid,
      version: Number(prev?.["version"] ?? 0) + 1,
    };
    doc["mediaPaths"] = [...collectMediaPaths({ images: doc["images"], video: doc["video"], variants })];
    if (input.isNew) {
      Object.assign(doc, { status: "draft", createdAt: FieldValue.serverTimestamp(), publishedAt: null, publishedBy: null });
    } else if (prev?.["status"] === "published") {
      const problems = publishProblems(doc);
      if (problems.length) throw fail.conflict(`This product is live. To save, ${problems.join(", ")}, or unpublish it first.`);
    }
    tx.set(ref, doc, { merge: !input.isNew });

    // Record initial stock so inventory history starts from a known quantity.
    const initial = input.isNew
      ? input.hasVariants
        ? variants.filter((v) => v.stock > 0).map((v) => ({ variantId: v.id, variantLabel: v.label, qty: v.stock }))
        : stock > 0
          ? [{ variantId: null, variantLabel: null, qty: stock }]
          : []
      : variants.filter((v) => !prevVariants.has(v.id) && v.stock > 0).map((v) => ({ variantId: v.id, variantLabel: v.label, qty: v.stock }));
    for (const m of initial) {
      tx.set(col.inventoryMovements().doc(), {
        productId: input.id, productName: input.name, variantId: m.variantId, variantLabel: m.variantLabel,
        previous: 0, next: m.qty, delta: m.qty, reason: "received", note: "Initial stock", orderId: null,
        actorId: ctx.uid, actorRole: ctx.role, createdAt: FieldValue.serverTimestamp(),
      });
    }
    auditTx(tx, ctx, {
      action: input.isNew ? "product.created" : "product.updated",
      targetType: "product",
      targetId: input.id,
      summary: `${input.isNew ? "Created" : "Updated"} product “${input.name}”`,
      changes: diff(prev, doc, ["name", "price", "salePrice", "categoryId", "availability", "flags", "bestsellerRank", "origin", "authenticity", "hasVariants"]),
    });
    return { id: input.id };
  });
  return result;
});

const setProductStatus = action("catalog.write", productStatusInput, async (input, ctx) => {
  const refs = input.ids.map((id) => col.products().doc(id));
  const snaps = await db.getAll(...refs);
  const needsPublish = input.status === "published" || snaps.some((s) => s.get("status") === "published");
  if (needsPublish) assertPerm(ctx, "catalog.publish");
  const errors: string[] = [];
  const batch = db.batch();
  let changed = 0;
  for (const s of snaps) {
    if (!s.exists) {
      errors.push(`${s.id}: not found`);
      continue;
    }
    const d = s.data() as Doc;
    if (d["status"] === input.status) continue;
    if (input.status === "published") {
      const problems = publishProblems(d);
      if (problems.length) {
        errors.push(`${d["name"]}: ${problems.join(", ")}`);
        continue;
      }
    }
    const patch: Doc = { status: input.status, updatedAt: FieldValue.serverTimestamp(), updatedBy: ctx.uid };
    if (input.status === "published") Object.assign(patch, { publishedAt: FieldValue.serverTimestamp(), publishedBy: ctx.uid });
    batch.update(s.ref, patch);
    batch.set(col.audit().doc(), {
      actorId: ctx.uid, actorEmail: ctx.email, actorRole: ctx.role,
      action: `product.${input.status === "published" ? "published" : input.status === "archived" ? "archived" : "unpublished"}`,
      targetType: "product", targetId: s.id, summary: `${d["name"]}: ${d["status"]} → ${input.status}`,
      changes: { status: { from: d["status"], to: input.status } }, createdAt: FieldValue.serverTimestamp(),
    });
    changed++;
  }
  await batch.commit();
  if (errors.length && changed === 0) throw fail.conflict(`Couldn't change status: ${errors.join("; ")}`);
  return { changed, errors };
});

const saveCategory = action("catalog.write", categoryInput, async (input, ctx) => {
  const ref = col.categories().doc(input.id);
  const snap = await ref.get();
  if (input.isNew && snap.exists) throw fail.exists("A category with this slug already exists.");
  if (!input.isNew && !snap.exists) throw fail.notFound("Category");
  if (input.parentId) {
    if (input.parentId === input.id) throw fail.invalid("A category can't be its own parent.");
    const parent = await col.categories().doc(input.parentId).get();
    if (!parent.exists) throw fail.invalid("Parent category not found.");
    if (parent.get("parentId")) throw fail.invalid("Categories can be nested one level deep: choose a top-level parent.");
    const children = await col.categories().where("parentId", "==", input.id).limit(1).get();
    if (!children.empty) throw fail.invalid("This category has sub-categories, so it must stay top-level.");
  }
  const prev = snap.data();
  const doc: Doc = {
    name: input.name, slug: input.id, parentId: input.parentId, description: input.description,
    image: input.image, banner: input.banner, displayOrder: input.displayOrder, productType: input.productType,
    cardText: input.cardText, status: input.status, updatedAt: FieldValue.serverTimestamp(), updatedBy: ctx.uid,
  };
  doc["mediaPaths"] = [...collectMediaPaths({ image: input.image, banner: input.banner })];
  if (input.isNew) doc["createdAt"] = FieldValue.serverTimestamp();
  await ref.set(doc, { merge: true });
  // Keep the denormalised category name on products in sync.
  if (prev && prev["name"] !== input.name) {
    const products = await col.products().where("categoryId", "==", input.id).get();
    for (let i = 0; i < products.docs.length; i += 400) {
      const b = db.batch();
      products.docs.slice(i, i + 400).forEach((p) => b.update(p.ref, { categoryName: input.name }));
      await b.commit();
    }
  }
  await audit(ctx, {
    action: input.isNew ? "category.created" : "category.updated", targetType: "category", targetId: input.id,
    summary: `${input.isNew ? "Created" : "Updated"} category “${input.name}”`,
    changes: diff(prev, doc, ["name", "parentId", "status", "displayOrder"]),
  });
  return { id: input.id };
});

const deleteCategory = action("catalog.write", z.object({ id: slug }), async ({ id }, ctx) => {
  const ref = col.categories().doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw fail.notFound("Category");
  const [products, children] = await Promise.all([
    col.products().where("categoryId", "==", id).limit(1).get(),
    col.categories().where("parentId", "==", id).limit(1).get(),
  ]);
  if (!products.empty) throw fail.conflict("Products still use this category. Move them or archive the category instead.");
  if (!children.empty) throw fail.conflict("Delete or move its sub-categories first.");
  await ref.delete();
  await audit(ctx, { action: "category.deleted", targetType: "category", targetId: id, summary: `Deleted category “${snap.get("name")}”` });
  return { ok: true };
});

const saveCollection = action("catalog.write", collectionInput, async (input, ctx) => {
  if (input.status === "published" || input.status === "scheduled") assertPerm(ctx, "catalog.publish");
  if (input.status === "scheduled" && (input.publishAt == null || input.publishAt <= Date.now()))
    throw fail.invalid("Choose a future publish date for a scheduled collection.");
  if (input.publishAt != null && input.unpublishAt != null && input.unpublishAt <= input.publishAt)
    throw fail.invalid("The end date must be after the publish date.");
  const ref = col.collections().doc(input.id);
  const snap = await ref.get();
  if (input.isNew && snap.exists) throw fail.exists("A collection with this slug already exists.");
  if (!input.isNew && !snap.exists) throw fail.notFound("Collection");
  const prev = snap.data();
  const doc: Doc = {
    name: input.name, slug: input.id, description: input.description, banner: input.banner,
    productIds: [...new Set(input.productIds)], displayOrder: input.displayOrder, featured: input.featured,
    status: input.status,
    publishAt: input.publishAt != null ? Timestamp.fromMillis(input.publishAt) : null,
    unpublishAt: input.unpublishAt != null ? Timestamp.fromMillis(input.unpublishAt) : null,
    mediaPaths: [...collectMediaPaths({ banner: input.banner })],
    updatedAt: FieldValue.serverTimestamp(), updatedBy: ctx.uid,
  };
  if (input.isNew) doc["createdAt"] = FieldValue.serverTimestamp();
  if (input.status === "published" && prev?.["status"] !== "published") {
    doc["publishedAt"] = FieldValue.serverTimestamp();
    doc["publishedBy"] = ctx.uid;
  }
  await ref.set(doc, { merge: true });
  await audit(ctx, {
    action: input.isNew ? "collection.created" : "collection.updated", targetType: "collection", targetId: input.id,
    summary: `${input.isNew ? "Created" : "Updated"} collection “${input.name}” (${input.status})`,
    changes: diff(prev, doc, ["name", "status", "featured", "productIds"]),
  });
  return { id: input.id };
});

export const catalogActions = {
  "products.save": saveProduct,
  "products.setStatus": setProductStatus,
  "categories.save": saveCategory,
  "categories.delete": deleteCategory,
  "collections.save": saveCollection,
};
