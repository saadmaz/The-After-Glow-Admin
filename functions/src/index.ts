import { onCall } from "firebase-functions/v2/https";
import { logger } from "firebase-functions/v2";
import { z } from "zod";
import { REGION, ENFORCE_APP_CHECK } from "./lib/firebase";
import { fail, parse } from "./lib/errors";
import { requireAdmin } from "./lib/context";
import { ACTIONS } from "./admin/registry";

const envelope = z.object({ action: z.string().max(60), data: z.unknown() });

/**
 * Single entry point for admin writes: authenticate → authorise → validate → execute (→ audit).
 * Firestore rules deny direct client writes, so this is the only way business data changes.
 */
export const admin = onCall({ region: REGION, enforceAppCheck: ENFORCE_APP_CHECK, memory: "512MiB", timeoutSeconds: 120 }, async (req) => {
  const { action, data } = parse(envelope, req.data);
  const def = ACTIONS[action];
  if (!def) throw fail.invalid("Unknown action.");
  const ctx = await requireAdmin(req, def.perm);
  const input = parse(def.schema, data ?? {});
  try {
    return (await def.run(input as never, ctx)) ?? { ok: true };
  } catch (e) {
    if (e && typeof e === "object" && "httpErrorCode" in e) throw e;
    logger.error(`admin action ${action} failed`, { uid: ctx.uid, error: e instanceof Error ? e.message : String(e) });
    throw new Error("Something went wrong. Please try again.");
  }
});

export { quoteCart, placeOrder, trackOrder, subscribeNewsletter, submitReview } from "./public/storefront";
export { publishScheduled } from "./scheduled/publishing";
