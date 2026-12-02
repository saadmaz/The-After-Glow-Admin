import { createFileRoute, Link } from "@tanstack/react-router";
import { RequirePerm } from "@/components/admin/gate";
import { EmptyState, ErrorState, PageLoading } from "@/components/admin/page";
import { ProductForm, productToInput } from "@/components/admin/products/product-form";
import { useDocument } from "@/lib/data";
import type { ProductDoc } from "@/lib/types";

export const Route = createFileRoute("/admin/_authed/products/$id/edit")({
  component: () => (
    <RequirePerm perm="catalog.read">
      <EditProduct />
    </RequirePerm>
  ),
});

function EditProduct() {
  const { id } = Route.useParams();
  const doc = useDocument<ProductDoc>(`products/${id}`);
  if (doc.isLoading) return <PageLoading />;
  if (doc.isError) return <ErrorState error={doc.error} onRetry={() => doc.refetch()} />;
  if (!doc.data) return <EmptyState title="Product not found" description="It may have been removed." action={<Link to="/admin/products" className="underline">Back to products</Link>} />;
  // Re-mount the form when the server version changes so it shows the saved state.
  return <ProductForm key={`${id}-${doc.data.version}`} initial={productToInput(id, doc.data)} existing={doc.data} />;
}
