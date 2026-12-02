import { createFileRoute } from "@tanstack/react-router";
import { RequirePerm } from "@/components/admin/gate";
import { ArticleForm, emptyArticle } from "@/components/admin/content/article-form";
import { useAuth } from "@/lib/auth";

export const Route = createFileRoute("/admin/_authed/journal/new")({
  component: () => (
    <RequirePerm perm="content.write">
      <NewArticle />
    </RequirePerm>
  ),
});

function NewArticle() {
  const name = useAuth().session?.displayName ?? "";
  return <ArticleForm initial={emptyArticle(name)} />;
}
