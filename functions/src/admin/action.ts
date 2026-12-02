import type { z, ZodType } from "zod";
import type { Permission } from "@shared/permissions";
import type { AdminContext } from "../lib/context";

export type ActionDef = {
  /** Permission required to call this action at all (handlers may check more). null = any admin. */
  perm: Permission | null;
  schema: ZodType;
  run: (input: never, ctx: AdminContext) => Promise<unknown>;
};

export function action<S extends ZodType>(
  perm: Permission | null,
  schema: S,
  run: (input: z.infer<S>, ctx: AdminContext) => Promise<unknown>,
): ActionDef {
  return { perm, schema, run: run as ActionDef["run"] };
}
