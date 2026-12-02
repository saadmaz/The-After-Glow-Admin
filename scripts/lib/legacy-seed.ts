/**
 * The storefront's own seed catalogue, copied verbatim from
 * ../The-After-Glow/drizzle/migrations/0000_store_products_orders.sql and 0001 (relationships, settings).
 * Used ONLY to seed the local emulators, so local data matches what the storefront ships with today.
 * Exception: `stock_quantity` values are NOT in the legacy seed (it left stock untracked); they are
 * added here so low-stock / out-of-stock / untracked cases can be tried locally.
 */
import type { LegacyProduct, LegacyRelationship, LegacySettings } from "./legacy";

const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();

export const SEED_PRODUCTS: LegacyProduct[] = [
  { id: "radiant-glow-serum", name: "Radiant Glow Serum", category: "Skincare", price: 8900, original_price: null, image: "skincare", description: "A lightweight daily serum with vitamin C and niacinamide that helps skin look brighter and more even.", benefits: ["Helps skin look brighter", "Lightweight, fast-absorbing", "Suitable for daily use"], how_to_use: "Apply 2–3 drops to clean skin morning and evening, before moisturiser.", concerns: ["Dull-looking skin", "Uneven tone"], bestseller: true, in_stock: true, created_at: daysAgo(30), stock_quantity: 40 },
  { id: "cloud-cream", name: "Cloud Moisture Cream", category: "Skincare", price: 7600, original_price: null, image: "skincare", description: "A rich-yet-airy cream with ceramides and hyaluronic acid for lasting comfort.", benefits: ["Long-lasting hydration", "Supports the skin barrier", "Soft, cushiony texture"], how_to_use: "Massage into face and neck as the last step of your routine.", concerns: ["Dryness", "Sensitive skin", "Daily essentials"], bestseller: false, in_stock: true, created_at: daysAgo(5), stock_quantity: 25 },
  { id: "clarifying-gel", name: "Clarifying Gel Cleanser", category: "Skincare", price: 4900, original_price: 5600, image: "skincare", description: "A gentle gel cleanser that lifts away oil and impurities without stripping.", benefits: ["Removes excess oil", "Non-drying formula", "Fresh, clean finish"], how_to_use: "Lather with water, massage onto damp skin, rinse well.", concerns: ["Oily skin", "Daily essentials"], bestseller: false, in_stock: true, created_at: daysAgo(20), stock_quantity: 3 },
  { id: "velvet-rouge-edp", name: "Velvet Rouge Eau de Parfum", category: "Fragrance", price: 18500, original_price: 21000, image: "fragrance", description: "A deep, velvety blend of black rose, plum and warm amber woods.", benefits: ["Long-lasting wear", "Rich evening scent", "50 ml glass bottle"], how_to_use: "Spray onto pulse points from 15 cm away.", concerns: [], bestseller: true, in_stock: true, created_at: daysAgo(40), stock_quantity: 12 },
  { id: "white-tea-mist", name: "White Tea Eau de Toilette", category: "Fragrance", price: 12500, original_price: null, image: "fragrance", description: "A soft, airy scent of white tea, bergamot and clean musk for every day.", benefits: ["Light daytime scent", "Fresh and clean", "50 ml"], how_to_use: "Spray onto skin or clothing.", concerns: [], bestseller: false, in_stock: true, created_at: daysAgo(3), stock_quantity: null },
  { id: "silk-body-oil", name: "Silk Body Oil", category: "Body Care", price: 6400, original_price: null, image: "body", description: "A dry-touch body oil that leaves skin soft with a subtle glow.", benefits: ["Fast-absorbing", "Non-greasy finish", "Subtle sheen"], how_to_use: "Smooth over damp skin after showering.", concerns: ["Dryness"], bestseller: false, in_stock: true, created_at: daysAgo(15), stock_quantity: 0 },
  { id: "velvet-body-lotion", name: "Velvet Body Lotion", category: "Body Care", price: 5200, original_price: null, image: "body", description: "A nourishing daily lotion with shea butter for all-day softness.", benefits: ["All-day softness", "Shea butter", "Gentle scent"], how_to_use: "Apply generously to body after bathing.", concerns: ["Dryness", "Daily essentials"], bestseller: false, in_stock: true, created_at: daysAgo(10), stock_quantity: 30 },
  { id: "glow-ritual-set", name: "The Glow Ritual Set", category: "Gift Sets", price: 24500, original_price: 28000, image: "gifts", description: "Our signature serum, moisture cream and a travel-size Velvet Rouge, beautifully boxed.", benefits: ["Three favourites in one box", "Gift-ready packaging", "Saves over buying separately"], how_to_use: "Serum, then cream; finish with a spritz of fragrance.", concerns: [], bestseller: true, in_stock: true, created_at: daysAgo(25), stock_quantity: 8 },
];

export const SEED_RELATIONSHIPS: LegacyRelationship[] = [
  { product_id: "radiant-glow-serum", related_product_id: "cloud-cream", kind: "pairs_with", position: 0 },
  { product_id: "radiant-glow-serum", related_product_id: "clarifying-gel", kind: "complete_routine", position: 1 },
  { product_id: "cloud-cream", related_product_id: "radiant-glow-serum", kind: "pairs_with", position: 0 },
  { product_id: "cloud-cream", related_product_id: "clarifying-gel", kind: "complete_routine", position: 1 },
  { product_id: "clarifying-gel", related_product_id: "radiant-glow-serum", kind: "complete_routine", position: 0 },
  { product_id: "clarifying-gel", related_product_id: "cloud-cream", kind: "complete_routine", position: 1 },
];

/** Column defaults of `store_settings` in 0001. */
export const SEED_SETTINGS: LegacySettings = {
  currency: "LKR",
  free_delivery_threshold: 15000,
  delivery_fee: 400,
  delivery_estimate: "2–4 working days",
  whatsapp_number: null,
  cod_enabled: true,
  max_quantity_per_item: 20,
};
