/**
 * The admin actions running on the Cloudflare Worker stand-ins (REST Firestore/Auth) against the emulators:
 *   npm run test:worker
 */
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { permissionsForRole } from "../../shared/permissions";

const project = "demo-afterglow";
const { configure } = await import("../../worker/google");
configure({ FIREBASE_PROJECT_ID: project, FIRESTORE_EMULATOR_HOST: process.env["FIRESTORE_EMULATOR_HOST"], AUTH_EMULATOR_HOST: process.env["FIREBASE_AUTH_EMULATOR_HOST"] });
const { getFirestore, Timestamp } = await import("../../worker/shims/firestore");
const { runAdminAction } = await import("../../worker/handler");
const { runSchedules } = await import("../../functions/src/scheduled/publishing");
const db = getFirestore();

const who = (uid: string, role: "super_admin" | "order_manager" = "super_admin") =>
  ({ uid, token: { admin: true, role, perms: permissionsForRole(role), cv: 1, email: `${uid}@ag.lk` } });
const call = (action: string, data: unknown, uid = "boss") => runAdminAction({ action, data }, who(uid));
const code = async (p: Promise<unknown>) => { try { await p; return "ok"; } catch (e) { return (e as { code?: string }).code ?? String(e); } };

beforeAll(() => {
  if (!process.env["FIRESTORE_EMULATOR_HOST"]) throw new Error("Run via `npm run test:worker` (needs the emulators).");
});
beforeEach(async () => {
  await fetch(`http://${process.env["FIRESTORE_EMULATOR_HOST"]}/emulator/v1/projects/${project}/databases/(default)/documents`, { method: "DELETE" });
  await db.doc("adminUsers/boss").set({ email: "boss@ag.lk", displayName: "Boss", role: "super_admin", disabled: false, claimsVersion: 1 });
});

describe("firestore stand-in", () => {
  it("rejects a non-admin and a disabled admin", async () => {
    expect(await code(runAdminAction({ action: "session.touch", data: {} }, { uid: "nobody", token: { admin: true, role: "super_admin", cv: 1 } }))).toBe("permission-denied");
    await db.doc("adminUsers/boss").update({ disabled: true });
    expect(await code(call("session.touch", {}))).toBe("permission-denied");
  });

  it("session.touch updates a field and returns the role", async () => {
    const out = (await call("session.touch", {})) as { role: string };
    expect(out.role).toBe("super_admin");
    expect((await db.doc("adminUsers/boss").get()).get("lastLoginAt")).toBeInstanceOf(Timestamp);
  });

  it("merge-set keeps untouched fields and nested map keys; increments accumulate", async () => {
    const ref = db.doc("stats/daily/days/2026-12-04");
    const { FieldValue } = await import("../../worker/shims/firestore");
    await ref.set({ a: 1, units: { "my-slug": FieldValue.increment(2) }, n: FieldValue.increment(1) }, { merge: true });
    await ref.set({ units: { "my-slug": FieldValue.increment(3), other: FieldValue.increment(1) }, n: FieldValue.increment(1) }, { merge: true });
    const d = (await ref.get()).data()!;
    expect(d["a"]).toBe(1);
    expect(d["n"]).toBe(2);
    expect(d["units"]).toEqual({ "my-slug": 5, other: 1 });
  });

  it("order status change runs in a transaction (dotted update, subcollection, stats merge, audit)", async () => {
    await db.doc("orders/o1").set({
      orderNumber: "AG-1", status: "pending_confirmation", payment: { status: "unpaid", method: "cod" }, pricing: { total: 5000 },
      items: [], customerId: null,
    });
    await call("orders.updateStatus", { orderId: "o1", to: "confirmed", reason: "" });
    const o = (await db.doc("orders/o1").get()).data()!;
    expect(o["status"]).toBe("confirmed");
    expect(o["payment"]).toEqual({ status: "unpaid", method: "cod" });
    expect((await db.collection("orders/o1/events").get()).size).toBe(1);
    expect((await db.collection("adminAuditLogs").where("action", "==", "order.status_changed").get()).size).toBe(1);
    expect(await code(call("orders.updateStatus", { orderId: "o1", to: "pending_confirmation", reason: "x" }))).toBe("failed-precondition");
    expect(await code(call("orders.updateStatus", { orderId: "missing", to: "confirmed", reason: "" }))).toBe("not-found");
  });

  it("count() and where().limit() work (last-super-admin guard)", async () => {
    const two = (await call("team.invite", { email: "two@ag.lk", displayName: "Two", role: "order_manager" })) as { uid: string };
    expect(await code(call("team.setDisabled", { uid: two.uid, disabled: true }))).toBe("ok");
    expect(await code(call("team.setDisabled", { uid: "boss", disabled: true }))).toBe("failed-precondition"); // own account
    expect((await db.doc(`adminUsers/${two.uid}`).get()).get("disabled")).toBe(true);
  });

  it("team.invite creates the auth user, sets claims and returns a reset link", async () => {
    const out = (await call("team.invite", { email: "new.person@ag.lk", displayName: "New Person", role: "order_manager" })) as { uid: string; link: string };
    expect(out.uid).toBeTruthy();
    expect(out.link).toContain("oobCode");
    expect((await db.doc(`adminUsers/${out.uid}`).get()).get("role")).toBe("order_manager");
    expect(await code(call("team.invite", { email: "new.person@ag.lk", displayName: "New Person", role: "order_manager" }))).toBe("already-exists");
  });

  it("scheduler publishes due articles via batch writes and queries", async () => {
    await db.doc("journalArticles/a1").set({ title: "A", status: "scheduled", publishAt: Timestamp.fromMillis(Date.now() - 60_000) });
    await db.doc("journalArticles/a2").set({ title: "B", status: "scheduled", publishAt: Timestamp.fromMillis(Date.now() + 3_600_000) });
    const r = await runSchedules();
    expect(r.articles).toBe(1);
    expect((await db.doc("journalArticles/a1").get()).get("status")).toBe("published");
    expect((await db.doc("journalArticles/a2").get()).get("status")).toBe("scheduled");
  });
});
