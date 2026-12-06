import { collection, orderBy, query, limit } from "firebase/firestore";
import type { ImageRef } from "@shared/schemas";
import type { ProductDoc } from "./types";
import { db } from "./firebase";
import { useList } from "./data";

export type Category = {
  name: string;
  slug: string;
  parentId: string | null;
  description: string;
  image: ImageRef | null;
  banner: ImageRef | null;
  displayOrder: number;
  productType: string | null;
  /** Older documents have none: treat as "white". */
  cardText?: "white" | "dark";
  status: "active" | "archived";
};

/** All categories (small, bounded set): shared by products, collections, promotions, gift boxes. */
export function useCategories() {
  return useList<Category>(["categories", "all"], query(collection(db, "categories"), orderBy("displayOrder"), limit(300)));
}

/** "Skincare › Serums" style label. */
export function categoryLabel(c: { name: string; parentId: string | null }, all: { id: string; name: string }[]) {
  const parent = c.parentId ? all.find((p) => p.id === c.parentId) : null;
  return parent ? `${parent.name} › ${c.name}` : c.name;
}

/**
 * The whole catalogue (capped at 500) in one cached query, shared by the product list, inventory
 * and pickers. For a boutique catalogue this costs ≤ 500 reads per 30 s and allows instant
 * client-side search/filter/sort. If the catalogue outgrows the cap, switch the product list to
 * server-side cursor pagination like orders.
 */
export const PRODUCT_CAP = 500;
export function useAllProducts(enabled = true) {
  return useList<ProductDoc>(["products", "all"], query(collection(db, "products"), orderBy("updatedAt", "desc"), limit(PRODUCT_CAP)), { enabled });
}

export type CollectionDoc = { name: string; status: string; productIds: string[]; featured: boolean; displayOrder: number };
export function useCollections() {
  return useList<CollectionDoc>(["collections", "all"], query(collection(db, "collections"), orderBy("displayOrder"), limit(300)));
}
