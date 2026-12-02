/**
 * Firestore security rules tests. Run with `npm run test:rules` (starts the emulators).
 * Covers: anonymous visitors, signed-in customers, each admin role, privilege escalation and
 * draft-content leakage.
 */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, it } from "vitest";
import { assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment } from "@firebase/rules-unit-testing";
import { collection, deleteDoc, doc, getDoc, getDocs, limit, query, setDoc, updateDoc, where } from "firebase/firestore";
import { permissionsForRole, type Role } from "../../shared/permissions";

let env: RulesTestEnvironment;

const adminClaims = (role: Role) => ({ admin: true, role, perms: permissionsForRole(role), cv: 1 });
const as = (role: Role) => env.authenticatedContext(`uid-${role}`, adminClaims(role)).firestore();
const anon = () => env.unauthenticatedContext().firestore();
const customer = (uid = "cust-1") => env.authenticatedContext(uid, { email: "c@x.lk" }).firestore();

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: "demo-afterglow-rules",
    firestore: { rules: readFileSync("firestore.rules", "utf8"), host: "127.0.0.1", port: 8080 },
  });
});
afterAll(() => env.cleanup());

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, "products/live"), { name: "Live", status: "published" });
    await setDoc(doc(db, "products/draft"), { name: "Draft", status: "draft" });
    await setDoc(doc(db, "categories/skincare"), { name: "Skincare", status: "active" });
    await setDoc(doc(db, "categories/old"), { name: "Old", status: "archived" });
    await setDoc(doc(db, "orders/o1"), { orderNumber: "AG-1", customerUid: "cust-1", status: "pending_confirmation" });
    await setDoc(doc(db, "orders/o2"), { orderNumber: "AG-2", customerUid: null, status: "confirmed" });
    await setDoc(doc(db, "orders/o1/notes/n1"), { body: "internal" });
    await setDoc(doc(db, "customers/c1"), { name: "Ann", phone: "0771234567" });
    await setDoc(doc(db, "contentDrafts/homepage"), { data: { hero: [] } });
    await setDoc(doc(db, "contentPublished/homepage"), { data: { hero: [] } });
    await setDoc(doc(db, "journalArticles/a1"), { title: "Live", status: "published" });
    await setDoc(doc(db, "journalArticles/a2"), { title: "Draft", status: "draft" });
    await setDoc(doc(db, "reviews/r1"), { status: "approved" });
    await setDoc(doc(db, "reviews/r2"), { status: "pending" });
    await setDoc(doc(db, "banners/b1"), { status: "active" });
    await setDoc(doc(db, "banners/b2"), { status: "draft" });
    await setDoc(doc(db, "discounts/GLOW10"), { value: 10 });
    await setDoc(doc(db, "promotionsPublic/GLOW10"), { label: "10% off" });
    await setDoc(doc(db, "giftBoxes/g1"), { active: true });
    await setDoc(doc(db, "giftBoxes/g2"), { active: false });
    await setDoc(doc(db, "newsletterSubscribers/s1"), { email: "a@b.lk" });
    await setDoc(doc(db, "settings/public"), { business: { name: "The After Glow" } });
    await setDoc(doc(db, "settings/private"), { couriers: [] });
    await setDoc(doc(db, "stats/daily/days/2026-12-01"), { revenue: 1 });
    await setDoc(doc(db, "adminUsers/uid-admin"), { role: "admin" });
    await setDoc(doc(db, "adminAuditLogs/l1"), { action: "x" });
    await setDoc(doc(db, "inventoryMovements/m1"), { delta: 1 });
    await setDoc(doc(db, "media/m1"), { path: "products/x.webp" });
  });
});

describe("public storefront visitor", () => {
  it("reads published catalogue, settings and published content", async () => {
    const db = anon();
    await assertSucceeds(getDoc(doc(db, "products/live")));
    await assertSucceeds(getDocs(query(collection(db, "products"), where("status", "==", "published"))));
    await assertSucceeds(getDoc(doc(db, "categories/skincare")));
    await assertSucceeds(getDoc(doc(db, "settings/public")));
    await assertSucceeds(getDoc(doc(db, "contentPublished/homepage")));
    await assertSucceeds(getDoc(doc(db, "journalArticles/a1")));
    await assertSucceeds(getDoc(doc(db, "reviews/r1")));
    await assertSucceeds(getDoc(doc(db, "banners/b1")));
    await assertSucceeds(getDoc(doc(db, "promotionsPublic/GLOW10")));
    await assertSucceeds(getDoc(doc(db, "giftBoxes/g1")));
  });
  it("cannot see drafts, unapproved or inactive content", async () => {
    const db = anon();
    await assertFails(getDoc(doc(db, "products/draft")));
    await assertFails(getDocs(collection(db, "products"))); // unfiltered list could include drafts
    await assertFails(getDoc(doc(db, "categories/old")));
    await assertFails(getDoc(doc(db, "contentDrafts/homepage")));
    await assertFails(getDoc(doc(db, "journalArticles/a2")));
    await assertFails(getDoc(doc(db, "reviews/r2")));
    await assertFails(getDoc(doc(db, "banners/b2")));
    await assertFails(getDoc(doc(db, "giftBoxes/g2")));
  });
  it("cannot read private business data", async () => {
    const db = anon();
    for (const p of ["orders/o1", "customers/c1", "discounts/GLOW10", "newsletterSubscribers/s1", "settings/private", "stats/daily/days/2026-12-01", "adminUsers/uid-admin", "adminAuditLogs/l1", "inventoryMovements/m1", "media/m1"])
      await assertFails(getDoc(doc(db, p)));
  });
  it("cannot write anything", async () => {
    const db = anon();
    await assertFails(setDoc(doc(db, "products/x"), { name: "x", status: "published" }));
    await assertFails(setDoc(doc(db, "orders/x"), { total: 1 }));
    await assertFails(setDoc(doc(db, "newsletterSubscribers/x"), { email: "x@y.z" }));
    await assertFails(setDoc(doc(db, "reviews/x"), { status: "approved" }));
  });
});

describe("signed-in customer", () => {
  it("reads only their own orders", async () => {
    const db = customer("cust-1");
    await assertSucceeds(getDoc(doc(db, "orders/o1")));
    await assertSucceeds(getDocs(query(collection(db, "orders"), where("customerUid", "==", "cust-1"))));
    await assertFails(getDoc(doc(db, "orders/o2")));
    await assertFails(getDoc(doc(db, "orders/o1/notes/n1")));
  });
  it("cannot escalate to admin by writing adminUsers or editing orders", async () => {
    const db = customer("cust-1");
    await assertFails(setDoc(doc(db, "adminUsers/cust-1"), { role: "super_admin", disabled: false }));
    await assertFails(updateDoc(doc(db, "orders/o1"), { status: "delivered" }));
    await assertFails(getDoc(doc(db, "customers/c1")));
  });
  it("a forged 'admin' claim without perms grants nothing", async () => {
    const db = env.authenticatedContext("forger", { admin: true, role: "super_admin" }).firestore();
    await assertFails(getDoc(doc(db, "orders/o2")));
    await assertFails(getDoc(doc(db, "products/draft")));
  });
});

describe("admin roles (least privilege)", () => {
  it("super admin reads everything but still cannot write directly", async () => {
    const db = as("super_admin");
    for (const p of ["products/draft", "orders/o2", "orders/o1/notes/n1", "customers/c1", "contentDrafts/homepage", "discounts/GLOW10", "newsletterSubscribers/s1", "settings/private", "stats/daily/days/2026-12-01", "adminUsers/uid-admin", "adminAuditLogs/l1", "inventoryMovements/m1", "media/m1"])
      await assertSucceeds(getDoc(doc(db, p)));
    await assertFails(setDoc(doc(db, "products/x"), { name: "x" }));
    await assertFails(updateDoc(doc(db, "orders/o1"), { status: "confirmed" }));
    await assertFails(setDoc(doc(db, "adminAuditLogs/x"), { action: "fake" }));
    await assertFails(deleteDoc(doc(db, "adminAuditLogs/l1")));
    await assertFails(setDoc(doc(db, "adminUsers/uid-x"), { role: "super_admin" }));
  });
  it("admin cannot read team records of others", async () => {
    await assertFails(getDoc(doc(as("admin"), "adminUsers/uid-other")));
    await assertSucceeds(getDoc(doc(as("admin"), "adminUsers/uid-admin"))); // own profile
  });
  it("content manager: content and catalogue only", async () => {
    const db = as("content_manager");
    await assertSucceeds(getDoc(doc(db, "contentDrafts/homepage")));
    await assertSucceeds(getDoc(doc(db, "journalArticles/a2")));
    await assertSucceeds(getDoc(doc(db, "products/draft")));
    await assertSucceeds(getDoc(doc(db, "media/m1")));
    await assertFails(getDoc(doc(db, "orders/o2")));
    await assertFails(getDoc(doc(db, "customers/c1")));
    await assertFails(getDoc(doc(db, "stats/daily/days/2026-12-01")));
    await assertFails(getDoc(doc(db, "discounts/GLOW10")));
  });
  it("order manager: orders, customers, courier templates; no content drafts or marketing", async () => {
    const db = as("order_manager");
    await assertSucceeds(getDocs(query(collection(db, "orders"), limit(10))));
    await assertSucceeds(getDoc(doc(db, "orders/o1/notes/n1")));
    await assertSucceeds(getDoc(doc(db, "customers/c1")));
    await assertSucceeds(getDoc(doc(db, "settings/private")));
    await assertFails(getDoc(doc(db, "contentDrafts/homepage")));
    await assertFails(getDoc(doc(db, "newsletterSubscribers/s1")));
    await assertFails(getDoc(doc(db, "adminAuditLogs/l1")));
  });
  it("inventory manager: stock but not orders or customers", async () => {
    const db = as("inventory_manager");
    await assertSucceeds(getDoc(doc(db, "products/draft")));
    await assertSucceeds(getDoc(doc(db, "inventoryMovements/m1")));
    await assertFails(getDoc(doc(db, "orders/o2")));
    await assertFails(getDoc(doc(db, "customers/c1")));
  });
  it("review moderator: reviews only", async () => {
    const db = as("review_moderator");
    await assertSucceeds(getDoc(doc(db, "reviews/r2")));
    await assertFails(getDoc(doc(db, "orders/o2")));
    await assertFails(getDoc(doc(db, "customers/c1")));
    await assertFails(getDoc(doc(db, "newsletterSubscribers/s1")));
  });
});
