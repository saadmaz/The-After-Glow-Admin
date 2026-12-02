import { Fragment, useMemo, useState } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { collection, orderBy, query, where } from "firebase/firestore";
import { ChevronDown, ChevronRight, X } from "lucide-react";
import { ROLE_LABELS, isRole } from "@shared/permissions";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageHeader, EmptyState, ErrorState, LoadingRows } from "@/components/admin/page";
import { RequirePerm } from "@/components/admin/gate";
import { FilterSelect, Pager, SearchInput, TableCard } from "@/components/admin/table";
import { humanize } from "@/components/admin/status-badge";
import { db } from "@/lib/firebase";
import { fmtDate, usePaged, type WithId } from "@/lib/data";

type AuditDoc = {
  actorId: string;
  actorEmail: string | null;
  actorRole: string;
  action: string;
  targetType: string;
  targetId: string;
  summary: string;
  changes: Record<string, { from: unknown; to: unknown }> | null;
  createdAt: unknown;
};

const TARGET_TYPES = [
  { value: "", label: "Everything" },
  { value: "product", label: "Products" },
  { value: "category", label: "Categories" },
  { value: "collection", label: "Collections" },
  { value: "order", label: "Orders" },
  { value: "content", label: "Homepage & pages" },
  { value: "banner", label: "Banners" },
  { value: "article", label: "Journal" },
  { value: "review", label: "Reviews" },
  { value: "discount", label: "Promotions" },
  { value: "giftBox", label: "Gift boxes" },
  { value: "subscriber", label: "Newsletter" },
  { value: "media", label: "Media" },
  { value: "settings", label: "Settings" },
  { value: "adminUser", label: "Team" },
] as const;

type Search = { type?: string; actor?: string; target?: string };

export const Route = createFileRoute("/admin/_authed/audit/")({
  validateSearch: (s: Record<string, unknown>): Search => ({
    type: typeof s["type"] === "string" && s["type"] ? s["type"] : undefined,
    actor: typeof s["actor"] === "string" && s["actor"] ? s["actor"] : undefined,
    target: typeof s["target"] === "string" && s["target"] ? s["target"] : undefined,
  }),
  component: () => (
    <RequirePerm perm="audit.read">
      <AuditPage />
    </RequirePerm>
  ),
});

/** Where a log entry's target can be opened in the admin, if anywhere. */
function targetLink(type: string, id: string) {
  switch (type) {
    case "product":
      return <Link to="/admin/products/$id/edit" params={{ id }} className="underline-offset-2 hover:underline">{id}</Link>;
    case "order":
      return <Link to="/admin/orders/$id" params={{ id }} className="underline-offset-2 hover:underline">{id.slice(0, 8)}…</Link>;
    case "article":
      return <Link to="/admin/journal/$id/edit" params={{ id }} className="underline-offset-2 hover:underline">{id}</Link>;
    case "collection":
      return <Link to="/admin/collections/$id" params={{ id }} className="underline-offset-2 hover:underline">{id}</Link>;
    case "content":
      return id.startsWith("page_") || id === "navigation"
        ? <Link to="/admin/content" className="underline-offset-2 hover:underline">{id}</Link>
        : <Link to="/admin/homepage" className="underline-offset-2 hover:underline">{id}</Link>;
    default:
      return <span className="break-all">{id.length > 40 ? `${id.slice(0, 40)}…` : id}</span>;
  }
}

const show = (v: unknown) => (v == null ? "—" : typeof v === "object" ? JSON.stringify(v) : String(v));

function AuditPage() {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const [open, setOpen] = useState<string | null>(null);
  const set = (patch: Partial<Search>) => void navigate({ search: (s: Search) => ({ ...s, ...patch }), replace: true });

  // One equality filter at a time keeps every combination backed by an index (see firestore.indexes.json).
  const q = useMemo(() => {
    const base = collection(db, "adminAuditLogs");
    if (search.target) return query(base, where("targetId", "==", search.target), orderBy("createdAt", "desc"));
    if (search.actor) return query(base, where("actorId", "==", search.actor), orderBy("createdAt", "desc"));
    if (search.type) return query(base, where("targetType", "==", search.type), orderBy("createdAt", "desc"));
    return query(base, orderBy("createdAt", "desc"));
  }, [search.target, search.actor, search.type]);
  const paged = usePaged<AuditDoc>(["audit", search.type ?? "", search.actor ?? "", search.target ?? ""], q, 30);
  const filtered = !!(search.type || search.actor || search.target);

  return (
    <div>
      <PageHeader title="Activity Log" description="Every change made in the admin and by the system, newest first. Entries can't be edited or deleted." />
      <TableCard
        toolbar={
          <div className="flex flex-wrap items-center gap-2">
            <FilterSelect label="Area" value={(search.type ?? "") as string} onChange={(v) => set({ type: v || undefined, actor: undefined, target: undefined })} options={TARGET_TYPES.map((t) => ({ value: t.value as string, label: t.label }))} />
            <SearchInput value={search.target ?? ""} onChange={(v) => set({ target: v.trim() || undefined, type: undefined, actor: undefined })} placeholder="Exact ID (order, product slug…)" />
            {search.actor && (
              <Button size="sm" variant="secondary" onClick={() => set({ actor: undefined })}>
                Person: {paged.rows[0]?.actorEmail ?? search.actor} <X />
              </Button>
            )}
            {filtered && (
              <Button size="sm" variant="ghost" onClick={() => void navigate({ search: {}, replace: true })}>
                Clear filters
              </Button>
            )}
          </div>
        }
        footer={paged.rows.length > 0 && <Pager page={paged.page} hasMore={paged.hasMore} onPrev={paged.prev} onNext={paged.next} count={paged.rows.length} loading={paged.isFetching} />}
      >
        {paged.isLoading ? (
          <LoadingRows />
        ) : paged.isError ? (
          <ErrorState error={paged.error} onRetry={() => paged.refetch()} />
        ) : paged.rows.length === 0 ? (
          <EmptyState title={filtered ? "No matching activity" : "No activity yet"} description={filtered ? "Filters match one exact value. Try clearing them." : "Changes made in the admin will appear here."} />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-8" />
                <TableHead>When</TableHead>
                <TableHead>Who</TableHead>
                <TableHead>What happened</TableHead>
                <TableHead>Item</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {paged.rows.map((r: WithId<AuditDoc>) => {
                const hasChanges = !!r.changes && Object.keys(r.changes).length > 0;
                const expanded = open === r.id;
                return (
                  <Fragment key={r.id}>
                    <TableRow>
                      <TableCell>
                        {hasChanges && (
                          <button type="button" aria-label={expanded ? "Hide changes" : "Show changes"} aria-expanded={expanded} onClick={() => setOpen(expanded ? null : r.id)} className="rounded p-1 hover:bg-muted">
                            {expanded ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
                          </button>
                        )}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-sm text-muted-foreground">{fmtDate(r.createdAt as never, true)}</TableCell>
                      <TableCell className="text-sm">
                        <button type="button" className="text-left underline-offset-2 hover:underline" onClick={() => set({ actor: r.actorId, type: undefined, target: undefined })} title="Show only this person's activity">
                          {r.actorEmail ?? (r.actorRole === "system" ? "System" : r.actorId)}
                        </button>
                        <span className="block text-xs text-muted-foreground">{isRole(r.actorRole) ? ROLE_LABELS[r.actorRole] : humanize(r.actorRole)}</span>
                      </TableCell>
                      <TableCell className="text-sm">
                        <span className="font-medium">{humanize(r.action.replace(".", " "))}</span>
                        <span className="block text-muted-foreground">{r.summary}</span>
                      </TableCell>
                      <TableCell className="text-sm">
                        <span className="block text-xs text-muted-foreground">{humanize(r.targetType)}</span>
                        {targetLink(r.targetType, r.targetId)}
                      </TableCell>
                    </TableRow>
                    {expanded && hasChanges && (
                      <TableRow className="bg-muted/30 hover:bg-muted/30">
                        <TableCell />
                        <TableCell colSpan={4}>
                          <dl className="grid gap-1 text-sm sm:grid-cols-[180px_1fr]">
                            {Object.entries(r.changes!).map(([field, c]) => (
                              <Fragment key={field}>
                                <dt className="font-medium">{humanize(field)}</dt>
                                <dd className="break-all font-mono text-xs">
                                  <span className="text-muted-foreground line-through">{show(c.from)}</span> → <span>{show(c.to)}</span>
                                </dd>
                              </Fragment>
                            ))}
                          </dl>
                        </TableCell>
                      </TableRow>
                    )}
                  </Fragment>
                );
              })}
            </TableBody>
          </Table>
        )}
      </TableCard>
    </div>
  );
}
