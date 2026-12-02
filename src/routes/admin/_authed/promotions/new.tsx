import { createFileRoute } from "@tanstack/react-router";
import { RequirePerm } from "@/components/admin/gate";
import { DiscountForm, emptyDiscount } from "@/components/admin/marketing/discount-form";

export const Route = createFileRoute("/admin/_authed/promotions/new")({
  component: () => (
    <RequirePerm perm="promotions.write">
      <DiscountForm initial={emptyDiscount()} />
    </RequirePerm>
  ),
});
