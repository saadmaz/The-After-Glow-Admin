import { createFileRoute } from "@tanstack/react-router";
import { collection, orderBy, query, where, type Query } from "firebase/firestore";
import { Download, MailX } from "lucide-react";
import { searchQueryToken } from "@shared/text";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageHeader, EmptyState, ErrorState, LoadingRows, Spinner } from "@/components/admin/page";
import { RequirePerm, Can } from "@/components/admin/gate";
import { FilterSelect, Pager, SearchInput, TableCard } from "@/components/admin/table";
import { StatusBadge, humanize } from "@/components/admin/status-badge";
import { ConfirmAction } from "@/components/admin/confirm";
import { downloadText, useAdminAction } from "@/lib/api";
import { db } from "@/lib/firebase";
import { fmtDate, useCount, usePaged } from "@/lib/data";
import type { SubscriberDoc } from "@/lib/types";

type Search = { q?: string; status?: "subscribed" | "unsubscribed" | "all" };

export const Route = createFileRoute("/admin/_authed/newsletter/")({
  validateSearch: (s: Record<string, unknown>): Search => ({
    q: typeof s["q"] === "string" ? s["q"] : undefined,
    status: s["status"] === "unsubscribed" || s["status"] === "all" ? s["status"] : undefined,
  }),
  component: () => (
    <RequirePerm perm="newsletter.read">
      <NewsletterPage />
    </RequirePerm>
  ),
});

function NewsletterPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const status = search.status ?? "subscribed";
  const setSearch = (patch: Partial<Search>) => void navigate({ search: (s: Search) => ({ ...s, ...patch }), replace: true });
  const col = collection(db, "newsletterSubscribers");
  const raw = search.q?.trim().toLowerCase() ?? "";
  const token = raw.includes("@") ? raw : searchQueryToken(raw);
  // Search runs across all statuses (search + status filter would need another composite index).
  const base: Query = token
    ? query(col, where("searchTokens", "array-contains", token), orderBy("createdAt", "desc"))
    : status === "all"
      ? query(col, orderBy("createdAt", "desc"))
      : query(col, where("status", "==", status), orderBy("createdAt", "desc"));
  const paged = usePaged<SubscriberDoc>(["newsletter", "list", token ?? "", status], base, 25);
  const total = useCount(["newsletter", "subscribed"], query(col, where("status", "==", "subscribed")));

  const unsubscribe = useAdminAction<{ id: string; status: string }>("newsletter.setStatus", { success: "Unsubscribed", invalidate: [["newsletter"], ["count", "newsletter"]] });
  const exportCsv = useAdminAction<{ status: string }, { csv: string; filename: string; count: number }>("newsletter.export", {
    success: (r) => `Exported ${r.count} subscriber(s)`,
  });

  return (
    <div>
      <PageHeader
        title="Newsletter"
        description={
          <>
            People who explicitly opted in to marketing emails{total.data != null && <> · <strong className="tabular">{total.data}</strong> currently subscribed</>}. Customers are never subscribed just because they placed an order.
          </>
        }
        actions={
          <Can perm="newsletter.manage">
            <Button
              variant="outline"
              disabled={exportCsv.isPending}
              onClick={async () => {
                const r = await exportCsv.mutateAsync({ status });
                downloadText(r.filename, r.csv);
              }}
            >
              {exportCsv.isPending ? <Spinner /> : <Download />} Export {status === "all" ? "all" : status} (CSV)
            </Button>
          </Can>
        }
      />
      <TableCard
        toolbar={
          <>
            <SearchInput value={search.q ?? ""} onChange={(q) => setSearch({ q: q || undefined })} placeholder="Search email…" />
            <FilterSelect
              label="Status"
              value={status}
              onChange={(v) => setSearch({ status: v })}
              options={[
                { value: "subscribed", label: "Subscribed" },
                { value: "unsubscribed", label: "Unsubscribed" },
                { value: "all", label: "All" },
              ]}
            />
            {token && <span className="text-xs text-muted-foreground">Searching all statuses</span>}
          </>
        }
        footer={paged.rows.length > 0 && <Pager page={paged.page} hasMore={paged.hasMore} onPrev={paged.prev} onNext={paged.next} count={paged.rows.length} loading={paged.isFetching} />}
      >
        {paged.isLoading ? (
          <LoadingRows />
        ) : paged.isError ? (
          <ErrorState error={paged.error} onRetry={() => paged.refetch()} />
        ) : paged.rows.length === 0 ? (
          <EmptyState title={token ? "No subscribers match" : "No subscribers here yet"} description="Sign-ups from the storefront newsletter form appear here." />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Email</TableHead>
                <TableHead>Subscribed</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Consent</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {paged.rows.map((s) => (
                <TableRow key={s.id}>
                  <TableCell className="font-medium">{s.email}</TableCell>
                  <TableCell className="whitespace-nowrap text-sm">{fmtDate(s.createdAt)}</TableCell>
                  <TableCell>
                    <StatusBadge status={s.status} />
                    {s.unsubscribedAt && <p className="mt-0.5 text-xs text-muted-foreground">{fmtDate(s.unsubscribedAt)}</p>}
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {s.consent?.given ? `Opted in via ${humanize(s.consent.source ?? "form")}` : "—"}
                    {s.consent?.at && <> · {fmtDate(s.consent.at, true)}</>}
                  </TableCell>
                  <TableCell className="text-right">
                    {s.status === "subscribed" && (
                      <Can perm="newsletter.manage">
                        <ConfirmAction
                          title={`Unsubscribe ${s.email}?`}
                          description="They'll stop receiving marketing emails. Only the person themselves can subscribe again, by signing up on the website."
                          confirmLabel="Unsubscribe"
                          destructive
                          onConfirm={() => unsubscribe.mutateAsync({ id: s.id, status: "unsubscribed" })}
                          trigger={(open) => (
                            <Button size="sm" variant="ghost" onClick={open}>
                              <MailX /> Unsubscribe
                            </Button>
                          )}
                        />
                      </Can>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </TableCard>
    </div>
  );
}
