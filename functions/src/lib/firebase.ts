import { initializeApp, getApps } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { getAuth } from "firebase-admin/auth";
import { getStorage } from "firebase-admin/storage";

if (getApps().length === 0) initializeApp();

export const db = getFirestore();
db.settings({ ignoreUndefinedProperties: true });
export const auth = getAuth();
export const storage = () => getStorage().bucket();

export const REGION = "asia-south1";
/** Enforce App Check on callables. Set ENFORCE_APP_CHECK=true in functions/.env.<project> for production. */
export const ENFORCE_APP_CHECK = process.env["ENFORCE_APP_CHECK"] === "true";
export const TIME_ZONE = "Asia/Colombo";

export const col = {
  products: () => db.collection("products"),
  categories: () => db.collection("categories"),
  collections: () => db.collection("collections"),
  orders: () => db.collection("orders"),
  customers: () => db.collection("customers"),
  inventoryMovements: () => db.collection("inventoryMovements"),
  reviews: () => db.collection("reviews"),
  journal: () => db.collection("journalArticles"),
  contentDrafts: () => db.collection("contentDrafts"),
  contentPublished: () => db.collection("contentPublished"),
  banners: () => db.collection("banners"),
  discounts: () => db.collection("discounts"),
  promotionsPublic: () => db.collection("promotionsPublic"),
  giftBoxes: () => db.collection("giftBoxes"),
  newsletter: () => db.collection("newsletterSubscribers"),
  media: () => db.collection("media"),
  settings: () => db.collection("settings"),
  adminUsers: () => db.collection("adminUsers"),
  audit: () => db.collection("adminAuditLogs"),
  statsDays: () => db.collection("stats").doc("daily").collection("days"),
  idempotency: () => db.collection("orderRequests"),
};
