import { createFileRoute, Link } from "@tanstack/react-router";
import { RequirePerm } from "@/components/admin/gate";
import { EmptyState, ErrorState, PageLoading } from "@/components/admin/page";
import { ArticleForm, articleToInput } from "@/components/admin/content/article-form";
import { toMillis, useDocument } from "@/lib/data";
import type { ArticleDoc } from "@/lib/types";

export const Route = createFileRoute("/admin/_authed/journal/$id/edit")({
  component: () => (
    <RequirePerm perm="content.read">
      <EditArticle />
    </RequirePerm>
  ),
});

function EditArticle() {
  const { id } = Route.useParams();
  const doc = useDocument<ArticleDoc>(`journalArticles/${id}`);
  if (doc.isLoading) return <PageLoading />;
  if (doc.isError) return <ErrorState error={doc.error} onRetry={() => doc.refetch()} />;
  if (!doc.data) return <EmptyState title="Article not found" description="It may have been removed." action={<Link to="/admin/journal" className="underline">Back to journal</Link>} />;
  // Re-mount when the saved version changes so the form reflects the server state.
  return <ArticleForm key={`${id}-${toMillis(doc.data.updatedAt)}-${doc.data.status}`} initial={articleToInput(id, doc.data)} existing={doc.data} />;
}
