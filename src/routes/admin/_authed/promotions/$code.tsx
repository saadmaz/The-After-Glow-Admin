import { createFileRoute, Link } from "@tanstack/react-router";
import { RequirePerm } from "@/components/admin/gate";
import { EmptyState, ErrorState, PageLoading } from "@/components/admin/page";
import { DiscountForm, discountToInput } from "@/components/admin/marketing/discount-form";
import { toMillis, useDocument } from "@/lib/data";
import type { DiscountDoc } from "@/lib/types";

export const Route = createFileRoute("/admin/_authed/promotions/$code")({
  component: () => (
    <RequirePerm perm="promotions.read">
      <EditDiscount />
    </RequirePerm>
  ),
});

function EditDiscount() {
  const { code } = Route.useParams();
  const doc = useDocument<DiscountDoc & { updatedAt?: unknown }>(`discounts/${code}`);
  if (doc.isLoading) return <PageLoading />;
  if (doc.isError) return <ErrorState error={doc.error} onRetry={() => doc.refetch()} />;
  if (!doc.data)
    return (
      <EmptyState
        title="Discount not found"
        action={
          <Link to="/admin/promotions" className="underline">
            Back to promotions
          </Link>
        }
      />
    );
  return <DiscountForm key={`${code}-${toMillis(doc.data.updatedAt) ?? 0}`} initial={discountToInput(doc.data)} existing={doc.data} />;
}
