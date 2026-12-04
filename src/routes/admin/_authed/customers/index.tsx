import { useMemo } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { collection, orderBy, query, where } from "firebase/firestore";
import { formatLKR, searchQueryToken } from "@shared/text";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageHeader, EmptyState, ErrorState, LoadingRows } from "@/components/admin/page";
import { RequirePerm } from "@/components/admin/gate";
import { Pager, SearchInput, TableCard } from "@/components/admin/table";
import { db } from "@/lib/firebase";
import { fmtDate, usePaged } from "@/lib/data";
import type { CustomerDoc } from "@/lib/types";

type Search = { q?: string };

export const Route = createFileRoute("/admin/_authed/customers/")({
  validateSearch: (s: Record<string, unknown>): Search => ({ q: typeof s["q"] === "string" && s["q"] ? s["q"] : undefined }),
  component: () => (
    <RequirePerm perm="customers.read">
      <CustomersPage />
    </RequirePerm>
  ),
});

function CustomersPage() {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const token = search.q ? searchQueryToken(search.q) : null;
  const q = useMemo(
    () =>
      token
        ? query(collection(db, "customers"), where("searchTokens", "array-contains", token), orderBy("createdAt", "desc"))
        : query(collection(db, "customers"), orderBy("createdAt", "desc")),
    [token],
  );
  const paged = usePaged<CustomerDoc>(["customers", "list", token ?? ""], q, 25);
  return (
    <div>
      <PageHeader title="Customers" description="People who have ordered from the storefront. Customer details are used only to fulfil orders." />
      <TableCard
        toolbar={<SearchInput value={search.q ?? ""} onChange={(v) => void navigate({ search: { q: v || undefined }, replace: true })} placeholder="Name, email or phone…" />}
        footer={paged.rows.length > 0 && <Pager page={paged.page} hasMore={paged.hasMore} onPrev={paged.prev} onNext={paged.next} count={paged.rows.length} loading={paged.isFetching} />}
      >
        {paged.isLoading ? (
          <LoadingRows />
        ) : paged.isError ? (
          <ErrorState error={paged.error} onRetry={() => paged.refetch()} />
        ) : paged.rows.length === 0 ? (
          <EmptyState title={token ? "No customers match" : "No customers yet"} description={token ? "Search matches the start of a name, a full email address or a phone number." : "Customers are created automatically when orders are placed."} />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Email</TableHead>
                <TableHead>Phone</TableHead>
                <TableHead>Customer since</TableHead>
                <TableHead className="text-right">Orders</TableHead>
                <TableHead className="text-right">Total spent</TableHead>
                <TableHead>Last order</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {paged.rows.map((c) => (
                <TableRow key={c.id}>
                  <TableCell>
                    <Link to="/admin/customers/$id" params={{ id: c.id }} className="font-medium hover:text-primary">{c.name}</Link>
                    {c.uid && <span className="ml-2 text-[11px] text-muted-foreground">Account</span>}
                  </TableCell>
                  <TableCell className="text-sm">{c.email ?? "-"}</TableCell>
                  <TableCell className="whitespace-nowrap text-sm">{c.phone}</TableCell>
                  <TableCell className="whitespace-nowrap text-xs text-muted-foreground">{fmtDate(c.createdAt)}</TableCell>
                  <TableCell className="text-right tabular">{c.orderCount ?? 0}</TableCell>
                  <TableCell className="text-right tabular">{formatLKR(c.totalSpent ?? 0)}</TableCell>
                  <TableCell className="whitespace-nowrap text-xs text-muted-foreground">{fmtDate(c.lastOrderAt)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </TableCard>
      <p className="mt-2 text-xs text-muted-foreground">Total spent counts delivered orders only (cash collected).</p>
    </div>
  );
}
