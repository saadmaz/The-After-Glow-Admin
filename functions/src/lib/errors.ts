import { HttpsError } from "firebase-functions/v2/https";
import { ZodError, type ZodType } from "zod";

/** Friendly, non-leaky errors. Messages are shown to admins as-is. */
export const fail = {
  invalid: (msg: string, details?: unknown) => new HttpsError("invalid-argument", msg, details),
  notFound: (what: string) => new HttpsError("not-found", `${what} was not found.`),
  denied: (msg = "You don't have permission to do that.") => new HttpsError("permission-denied", msg),
  unauth: () => new HttpsError("unauthenticated", "Please sign in again."),
  conflict: (msg: string) => new HttpsError("failed-precondition", msg),
  exists: (msg: string) => new HttpsError("already-exists", msg),
};

export function parse<T>(schema: ZodType<T>, data: unknown): T {
  try {
    return schema.parse(data);
  } catch (e) {
    if (e instanceof ZodError || (e instanceof Error && e.name === "ZodError")) {
      const issues = (e as ZodError).issues.slice(0, 10).map((i) => ({ path: i.path.join("."), message: i.message }));
      const first = issues[0];
      throw fail.invalid(first ? `${first.path || "input"}: ${first.message}` : "Invalid input.", { issues });
    }
    throw e;
  }
}
