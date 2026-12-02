import { useMemo, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { collection, orderBy, query, limit } from "firebase/firestore";
import { Plus } from "lucide-react";
import { formatLKR } from "@shared/text";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageHeader, EmptyState, ErrorState, LoadingRows } from "@/components/admin/page";
import { RequirePerm, Can } from "@/components/admin/gate";
import { FilterSelect, SearchInput, TableCard } from "@/components/admin/table";
import { StatusBadge } from "@/components/admin/status-badge";
import { db } from "@/lib/firebase";
import { fmtDate, toMillis, useList } from "@/lib/data";
import type { DiscountDoc } from "@/lib/types";

export const Route = createFileRoute("/admin/_authed/promotions/")({
  component: () => (
    <RequirePerm perm="promotions.read">
      <PromotionsPage />
    </RequirePerm>
  ),
});

export function discountState(d: DiscountDoc, now = Date.now()): "active" | "inactive" | "scheduled" | "expired" {
  if (!d.active) return "inactive";
  const start = toMillis(d.startAt);
  const end = toMillis(d.endAt);
  if (end != null && end <= now) return "expired";
  if (start != null && start > now) return "scheduled";
  if (d.usageLimit != null && d.usageCount >= d.usageLimit) return "expired";
  return "active";
}

function PromotionsPage() {
  const list = useList<DiscountDoc>(["discounts", "all"], query(collection(db, "discounts"), orderBy("updatedAt", "desc"), limit(300)));
  const [q, setQ] = useState("");
  const [state, setState] = useState("");
  const rows = useMemo(
    () =>
      (list.data ?? []).filter(
        (d) => (!q || `${d.code} ${d.description}`.toLowerCase().includes(q.toLowerCase())) && (!state || discountState(d) === state),
      ),
    [list.data, q, state],
  );
  return (
    <div>
      <PageHeader
        title="Promotions"
        description="Discount codes and automatic promotions. Every discount is re-validated on the server at checkout."
        actions={
          <Can perm="promotions.write">
            <Button asChild>
              <Link to="/admin/promotions/new">
                <Plus /> New discount
              </Link>
            </Button>
          </Can>
        }
      />
      <TableCard
        toolbar={
          <>
            <SearchInput value={q} onChange={setQ} placeholder="Search code or description…" />
            <FilterSelect
              label="State"
              value={state}
              onChange={setState}
              options={[
                { value: "", label: "All" },
                { value: "active", label: "Active now" },
                { value: "scheduled", label: "Scheduled" },
                { value: "expired", label: "Ended / used up" },
                { value: "inactive", label: "Inactive" },
              ]}
            />
          </>
        }
      >
        {list.isLoading ? (
          <LoadingRows />
        ) : list.isError ? (
          <ErrorState error={list.error} onRetry={() => list.refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState title={list.data?.length ? "No discounts match" : "No discounts yet"} description="Create a code like WELCOME10 or an automatic bundle promotion." />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Code</TableHead>
                <TableHead>Value</TableHead>
                <TableHead>Kind</TableHead>
                <TableHead>Dates</TableHead>
                <TableHead className="text-right">Usage</TableHead>
                <TableHead>State</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((d) => (
                <TableRow key={d.id}>
                  <TableCell>
                    <Link to="/admin/promotions/$code" params={{ code: d.id }} className="font-mono font-medium hover:text-primary">
                      {d.code}
                    </Link>
                    <p className="max-w-72 truncate text-xs text-muted-foreground">{d.description}</p>
                  </TableCell>
                  <TableCell className="tabular">
                    {d.type === "percent" ? `${d.value}%` : formatLKR(d.value)}
                    {d.minOrderValue > 0 && <p className="text-xs text-muted-foreground">min {formatLKR(d.minOrderValue)}</p>}
                  </TableCell>
                  <TableCell className="text-sm">
                    {d.kind === "bundle" ? `Bundle (${d.bundleMinItems}+ items)` : "Standard"}
                    <p className="text-xs text-muted-foreground">
                      {d.automatic ? "Automatic" : "Code"}
                      {d.showOnStorefront && " · advertised"}
                    </p>
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                    {d.startAt ? fmtDate(d.startAt) : "Now"} → {d.endAt ? fmtDate(d.endAt) : "no end"}
                  </TableCell>
                  <TableCell className="text-right tabular">
                    {d.usageCount ?? 0}
                    {d.usageLimit != null && ` / ${d.usageLimit}`}
                  </TableCell>
                  <TableCell>
                    <StatusBadge status={discountState(d)} />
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
