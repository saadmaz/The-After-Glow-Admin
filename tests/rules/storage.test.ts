/** Storage security rules tests. Run with `npm run test:rules`. */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, it } from "vitest";
import { assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment } from "@firebase/rules-unit-testing";
import { deleteObject, getBytes, ref, uploadBytes } from "firebase/storage";
import { permissionsForRole, type Role } from "../../shared/permissions";

let env: RulesTestEnvironment;
const img = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
const meta = (contentType: string) => ({ contentType });
const as = (role: Role) => env.authenticatedContext(`uid-${role}`, { admin: true, role, perms: permissionsForRole(role), cv: 1 }).storage();

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: "demo-afterglow-rules",
    storage: { rules: readFileSync("storage.rules", "utf8"), host: "127.0.0.1", port: 9199 },
  });
  await env.withSecurityRulesDisabled(async (ctx) => {
    await uploadBytes(ref(ctx.storage(), "products/p1/existing.png"), img, meta("image/png"));
  });
});
afterAll(() => env.cleanup());

describe("storage rules", () => {
  it("anyone can read site assets", async () => {
    await assertSucceeds(getBytes(ref(env.unauthenticatedContext().storage(), "products/p1/existing.png")));
  });
  it("nothing outside the asset folders is readable", async () => {
    await assertFails(getBytes(ref(env.unauthenticatedContext().storage(), "private/secret.png")));
  });
  it("visitors and customers cannot upload", async () => {
    await assertFails(uploadBytes(ref(env.unauthenticatedContext().storage(), "products/p1/a.png"), img, meta("image/png")));
    await assertFails(uploadBytes(ref(env.authenticatedContext("cust").storage(), "products/p1/a.png"), img, meta("image/png")));
  });
  it("admins with media.write can upload images to known folders", async () => {
    await assertSucceeds(uploadBytes(ref(as("content_manager"), "homepage/hero/1.png"), img, meta("image/png")));
    await assertSucceeds(uploadBytes(ref(as("admin"), "products/p1/2.webp"), img, meta("image/webp")));
  });
  it("roles without media.write cannot upload", async () => {
    await assertFails(uploadBytes(ref(as("order_manager"), "products/p1/3.png"), img, meta("image/png")));
    await assertFails(uploadBytes(ref(as("review_moderator"), "reviews/r/1.png"), img, meta("image/png")));
  });
  it("rejects non-image types, unknown folders, oversized files and overwrites", async () => {
    await assertFails(uploadBytes(ref(as("admin"), "products/p1/x.html"), img, meta("text/html")));
    await assertFails(uploadBytes(ref(as("admin"), "products/p1/x.svg"), img, meta("image/svg+xml")));
    await assertFails(uploadBytes(ref(as("admin"), "random/x.png"), img, meta("image/png")));
    await assertFails(uploadBytes(ref(as("admin"), "products/p1/big.png"), new Uint8Array(10 * 1024 * 1024 + 1), meta("image/png")));
    await assertFails(uploadBytes(ref(as("admin"), "products/p1/existing.png"), img, meta("image/png")));
  });
  it("clients can never delete (only the media.delete function can, after a usage check)", async () => {
    await assertFails(deleteObject(ref(as("super_admin"), "products/p1/existing.png")));
  });
});
