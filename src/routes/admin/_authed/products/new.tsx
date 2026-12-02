import { createFileRoute } from "@tanstack/react-router";
import { RequirePerm } from "@/components/admin/gate";
import { ProductForm, emptyProduct } from "@/components/admin/products/product-form";

export const Route = createFileRoute("/admin/_authed/products/new")({
  component: () => (
    <RequirePerm perm="catalog.write">
      <ProductForm initial={emptyProduct()} />
    </RequirePerm>
  ),
});
