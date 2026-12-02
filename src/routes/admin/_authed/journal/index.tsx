import { useMemo, useState } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { collection, limit, orderBy, query } from "firebase/firestore";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { EmptyState, ErrorState, LoadingRows, PageHeader } from "@/components/admin/page";
import { Can, RequirePerm } from "@/components/admin/gate";
import { Pager, SearchInput, TableCard } from "@/components/admin/table";
import { StatusBadge } from "@/components/admin/status-badge";
import { db } from "@/lib/firebase";
import { fmtDate, useList } from "@/lib/data";
import type { ArticleDoc } from "@/lib/types";

const STATUSES = ["all", "draft", "scheduled", "published", "archived"] as const;
type Status = (typeof STATUSES)[number];
type Search = { q?: string; status?: Status };

export const Route = createFileRoute("/admin/_authed/journal/")({
  validateSearch: (s: Record<string, unknown>): Search => ({
    q: typeof s["q"] === "string" ? s["q"] : undefined,
    status: STATUSES.includes(s["status"] as Status) ? (s["status"] as Status) : undefined,
  }),
  component: () => (
    <RequirePerm perm="content.read">
      <JournalPage />
    </RequirePerm>
  ),
});

const PAGE = 25;

function JournalPage() {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const [page, setPage] = useState(0);
  const status = search.status ?? "all";
  const articles = useList<ArticleDoc>(["journal", "all"], query(collection(db, "journalArticles"), orderBy("updatedAt", "desc"), limit(200)));
  const counts = useMemo(() => {
    const c: Record<string, number> = { all: articles.data?.length ?? 0 };
    for (const a of articles.data ?? []) c[a.status] = (c[a.status] ?? 0) + 1;
    return c;
  }, [articles.data]);
  const rows = useMemo(() => {
    const q = (search.q ?? "").trim().toLowerCase();
    return (articles.data ?? []).filter((a) => (status === "all" || a.status === status) && (!q || `${a.title} ${a.author} ${a.category}`.toLowerCase().includes(q)));
  }, [articles.data, status, search.q]);
  const pageRows = rows.slice(page * PAGE, page * PAGE + PAGE);
  return (
    <div>
      <PageHeader
        title="Journal"
        description="Editorial articles. Only published articles appear on /journal."
        actions={<Can perm="content.write"><Button asChild><Link to="/admin/journal/new"><Plus /> New article</Link></Button></Can>}
      />
      <Tabs value={status} onValueChange={(v) => { setPage(0); void navigate({ search: (s: Search) => ({ ...s, status: v === "all" ? undefined : (v as Status) }), replace: true }); }}>
        <TabsList className="mb-3">
          {STATUSES.map((s) => (
            <TabsTrigger key={s} value={s} className="capitalize">{s} {counts[s] ? <span className="ml-1 text-xs text-muted-foreground">{counts[s]}</span> : null}</TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      <TableCard
        toolbar={<SearchInput value={search.q ?? ""} onChange={(q) => { setPage(0); void navigate({ search: (s: Search) => ({ ...s, q: q || undefined }), replace: true }); }} placeholder="Search title, author, category…" />}
        footer={rows.length > 0 && <Pager page={page} hasMore={(page + 1) * PAGE < rows.length} onPrev={() => setPage((p) => p - 1)} onNext={() => setPage((p) => p + 1)} count={pageRows.length} />}
      >
        {articles.isLoading ? (
          <LoadingRows />
        ) : articles.isError ? (
          <ErrorState error={articles.error} onRetry={() => articles.refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState
            title={articles.data?.length ? "No articles match" : "No articles yet"}
            description={articles.data?.length ? "Try another status or search." : "Write your first journal article."}
            action={!articles.data?.length && <Can perm="content.write"><Button asChild><Link to="/admin/journal/new"><Plus /> New article</Link></Button></Can>}
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Article</TableHead>
                <TableHead>Category</TableHead>
                <TableHead>Author</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Publication</TableHead>
                <TableHead>Updated</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {pageRows.map((a) => (
                <TableRow key={a.id}>
                  <TableCell>
                    <Link to="/admin/journal/$id/edit" params={{ id: a.id }} className="flex items-center gap-3 hover:text-primary">
                      {a.featuredImage ? <img src={a.featuredImage.url} alt="" className="h-10 w-14 rounded object-cover" /> : <div className="h-10 w-14 rounded bg-muted" />}
                      <span className="min-w-0">
                        <span className="block max-w-80 truncate font-medium">{a.title}</span>
                        <span className="text-xs text-muted-foreground">{a.readingMinutes ?? 1} min read</span>
                      </span>
                    </Link>
                  </TableCell>
                  <TableCell className="text-sm">{a.category || "—"}</TableCell>
                  <TableCell className="text-sm">{a.author || "—"}</TableCell>
                  <TableCell><StatusBadge status={a.status} /></TableCell>
                  <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                    {a.status === "scheduled" ? `Scheduled ${fmtDate(a.publishAt, true)}` : a.publishedAt ? fmtDate(a.publishedAt) : "—"}
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-xs text-muted-foreground">{fmtDate(a.updatedAt)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </TableCard>
    </div>
  );
}
