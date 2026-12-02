import { createFileRoute, Link } from "@tanstack/react-router";
import { Plus, Star } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageHeader, EmptyState, ErrorState, LoadingRows } from "@/components/admin/page";
import { RequirePerm, Can } from "@/components/admin/gate";
import { TableCard } from "@/components/admin/table";
import { StatusBadge } from "@/components/admin/status-badge";
import { useCollections } from "@/lib/catalog";
import { fmtDate } from "@/lib/data";

export const Route = createFileRoute("/admin/_authed/collections/")({
  component: () => (
    <RequirePerm perm="catalog.read">
      <CollectionsPage />
    </RequirePerm>
  ),
});

type Row = { publishAt?: unknown; unpublishAt?: unknown; banner?: { url: string } | null };

function CollectionsPage() {
  const cols = useCollections();
  return (
    <div>
      <PageHeader
        title="Collections"
        description="Hand-picked product groups such as New Arrivals, Gift Sets or Summer Collection."
        actions={<Can perm="catalog.write"><Button asChild><Link to="/admin/collections/$id" params={{ id: "new" }}><Plus /> New collection</Link></Button></Can>}
      />
      <TableCard>
        {cols.isLoading ? <LoadingRows /> : cols.isError ? <ErrorState error={cols.error} onRetry={() => cols.refetch()} /> : !cols.data?.length ? (
          <EmptyState title="No collections yet" description="Curate products into collections to feature them on the homepage and shop." />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Collection</TableHead>
                <TableHead className="text-right">Products</TableHead>
                <TableHead className="text-right">Order</TableHead>
                <TableHead>Schedule</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {cols.data.map((c) => {
                const r = c as typeof c & Row;
                return (
                  <TableRow key={c.id}>
                    <TableCell>
                      <Link to="/admin/collections/$id" params={{ id: c.id }} className="flex items-center gap-3 hover:text-primary">
                        {r.banner ? <img src={r.banner.url} alt="" className="h-9 w-14 rounded object-cover" /> : <div className="h-9 w-14 rounded bg-muted" />}
                        <span className="font-medium">{c.name}</span>
                        {c.featured && <Star className="size-3.5 fill-primary text-primary" aria-label="Featured" />}
                      </Link>
                    </TableCell>
                    <TableCell className="text-right tabular">{c.productIds?.length ?? 0}</TableCell>
                    <TableCell className="text-right tabular">{c.displayOrder}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {r.publishAt ? `From ${fmtDate(r.publishAt, true)}` : ""}
                      {r.unpublishAt ? ` · until ${fmtDate(r.unpublishAt, true)}` : ""}
                      {!r.publishAt && !r.unpublishAt && "—"}
                    </TableCell>
                    <TableCell><StatusBadge status={c.status} /></TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </TableCard>
    </div>
  );
}
