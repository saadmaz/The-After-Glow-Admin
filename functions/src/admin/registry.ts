import type { ActionDef } from "./action";
import { catalogActions } from "./catalog";
import { inventoryActions } from "./inventory";
import { orderActions } from "./orders";
import { contentActions } from "./content";
import { marketingActions } from "./marketing";
import { systemActions } from "./system";

/** Every admin write the SPA can perform. Anything not listed here is impossible from the client. */
export const ACTIONS: Record<string, ActionDef> = {
  ...catalogActions,
  ...inventoryActions,
  ...orderActions,
  ...contentActions,
  ...marketingActions,
  ...systemActions,
};
