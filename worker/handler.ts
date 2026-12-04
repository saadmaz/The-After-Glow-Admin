import { z } from "zod";
import { fail, parse } from "../functions/src/lib/errors";
import { requireAdmin } from "../functions/src/lib/context";
import { ACTIONS } from "../functions/src/admin/registry";

const envelope = z.object({ action: z.string().max(60), data: z.unknown() });

/** Same contract as the old `admin` Cloud Function: authenticate → authorise → validate → execute. */
export async function runAdminAction(body: unknown, auth: { uid: string; token: Record<string, unknown> }) {
  const { action, data } = parse(envelope, body);
  const def = ACTIONS[action];
  if (!def) throw fail.invalid("Unknown action.");
  const ctx = await requireAdmin({ auth } as never, def.perm);
  const input = parse(def.schema, data ?? {});
  try {
    return (await def.run(input as never, ctx)) ?? { ok: true };
  } catch (e) {
    if (e && typeof e === "object" && "httpErrorCode" in e) throw e;
    console.error(`admin action ${action} failed`, { uid: ctx.uid, error: e instanceof Error ? e.message : String(e) });
    throw new Error("Something went wrong. Please try again.");
  }
}
