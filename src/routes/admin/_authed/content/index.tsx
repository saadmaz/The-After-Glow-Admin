import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { collection, limit, query } from "firebase/firestore";
import { ChevronRight, FileText } from "lucide-react";
import { PAGE_KEYS } from "@shared/schemas";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ErrorState, LoadingRows, PageHeader } from "@/components/admin/page";
import { RequirePerm } from "@/components/admin/gate";
import { TableCard } from "@/components/admin/table";
import { StatusBadge } from "@/components/admin/status-badge";
import { NavigationEditor } from "@/components/admin/content/navigation-editor";
import { PAGE_NAMES } from "@/components/admin/content/shared";
import { db } from "@/lib/firebase";
import { fmtDate, useList } from "@/lib/data";
import type { ContentDraftDoc, ContentPublishedDoc } from "@/lib/types";

type Search = { tab?: "pages" | "navigation" };

export const Route = createFileRoute("/admin/_authed/content/")({
  validateSearch: (s: Record<string, unknown>): Search => ({ tab: s["tab"] === "navigation" ? "navigation" : undefined }),
  component: () => (
    <RequirePerm perm="content.read">
      <ContentPage />
    </RequirePerm>
  ),
});

function PagesList() {
  const drafts = useList<ContentDraftDoc<unknown>>(["content", "drafts"], query(collection(db, "contentDrafts"), limit(30)));
  const published = useList<ContentPublishedDoc<unknown>>(["content", "published"], query(collection(db, "contentPublished"), limit(30)));
  if (drafts.isLoading || published.isLoading) return <TableCard><LoadingRows rows={8} /></TableCard>;
  if (drafts.isError) return <TableCard><ErrorState error={drafts.error} onRetry={() => drafts.refetch()} /></TableCard>;
  return (
    <TableCard>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Page</TableHead>
            <TableHead>Status</TableHead>
            <TableHead>Last published</TableHead>
            <TableHead>Draft saved</TableHead>
            <TableHead className="w-10" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {PAGE_KEYS.map((key) => {
            const d = drafts.data?.find((x) => x.id === key);
            const p = published.data?.find((x) => x.id === key);
            return (
              <TableRow key={key}>
                <TableCell>
                  <Link to="/admin/content/$key" params={{ key }} className="flex items-center gap-2 font-medium hover:text-primary">
                    <FileText className="size-4 text-muted-foreground" /> {PAGE_NAMES[key]}
                  </Link>
                </TableCell>
                <TableCell className="space-x-1">
                  {p ? <StatusBadge status="published" label={`Live v${p.version}`} /> : <StatusBadge status="draft" label={d ? "Draft only" : "Not started"} />}
                  {p && d?.hasUnpublishedChanges && <StatusBadge status="scheduled" label="Unpublished changes" />}
                </TableCell>
                <TableCell className="text-xs text-muted-foreground">{p ? fmtDate(p.publishedAt, true) : "-"}</TableCell>
                <TableCell className="text-xs text-muted-foreground">{d ? fmtDate(d.updatedAt, true) : "-"}</TableCell>
                <TableCell>
                  <Link to="/admin/content/$key" params={{ key }} aria-label={`Edit ${PAGE_NAMES[key]}`}><ChevronRight className="size-4" /></Link>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </TableCard>
  );
}

function ContentPage() {
  const { tab } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  return (
    <div>
      <PageHeader title="Website Content" description="Brand and policy pages, and the main navigation. Drafts stay private until published." />
      <Tabs value={tab ?? "pages"} onValueChange={(v) => void navigate({ search: { tab: v === "navigation" ? "navigation" : undefined }, replace: true })}>
        <TabsList className="mb-4">
          <TabsTrigger value="pages">Pages</TabsTrigger>
          <TabsTrigger value="navigation">Navigation</TabsTrigger>
        </TabsList>
        <TabsContent value="pages"><PagesList /></TabsContent>
        <TabsContent value="navigation"><NavigationEditor /></TabsContent>
      </Tabs>
    </div>
  );
}
