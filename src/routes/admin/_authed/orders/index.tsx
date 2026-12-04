import { useEffect, useMemo, useState } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { collection, limit, onSnapshot, orderBy, query, Timestamp, where, type QueryConstraint } from "firebase/firestore";
import { Truck, X } from "lucide-react";
import { ORDER_STATUSES, ORDER_STATUS_LABELS, PAYMENT_STATUSES } from "@shared/orders";
import { SRI_LANKA_DISTRICTS } from "@shared/schemas";
import { formatLKR, searchQueryToken } from "@shared/text";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageHeader, EmptyState, ErrorState, LoadingRows } from "@/components/admin/page";
import { RequirePerm, Can } from "@/components/admin/gate";
import { FilterSelect, Pager, SearchInput, TableCard } from "@/components/admin/table";
import { StatusBadge } from "@/components/admin/status-badge";
import { ConfirmAction } from "@/components/admin/confirm";
import { CourierExportDialog } from "@/components/admin/commerce/courier-export";
import { ContactLinks, LogAttemptButton, useOrderStatus } from "@/components/admin/commerce/order-actions";
import { db } from "@/lib/firebase";
import { fmtDate, snapData, usePaged, type WithId } from "@/lib/data";
import type { OrderDoc } from "@/lib/types";

type Search = { q?: string; status?: string; payment?: string; method?: string; district?: string; city?: string; from?: string; to?: string; tab?: string };

const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);
const dateStr = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);

export const Route = createFileRoute("/admin/_authed/orders/")({
  validateSearch: (s: Record<string, unknown>): Search => ({
    q: str(s["q"]),
    status: str(s["status"]),
    payment: str(s["payment"]),
    method: str(s["method"]),
    district: str(s["district"]),
    city: str(s["city"]),
    from: dateStr(s["from"]),
    to: dateStr(s["to"]),
    tab: s["tab"] === "cod" ? "cod" : undefined,
  }),
  component: () => (
    <RequirePerm perm="orders.read">
      <OrdersPage />
    </RequirePerm>
  ),
});

const PAGE = 25;

/** Local (Asia/Colombo for the business) day boundaries. */
function dayStart(s: string) {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y!, m! - 1, d!);
}

/**
 * Builds the Firestore query from the filters, using only combinations that have a composite index
 * (see firestore.indexes.json). Returns the filters that had to be ignored so the UI can say so.
 */
export function buildOrdersQuery(s: Search) {
  const cs: QueryConstraint[] = [];
  const ignored: string[] = [];
  const label: Record<string, string> = { status: "status", payment: "payment status", method: "payment method", district: "district", city: "city" };
  const token = s.q ? searchQueryToken(s.q) : null;
  if (token) {
    cs.push(where("searchTokens", "array-contains", token));
    for (const k of ["status", "payment", "method", "district", "city"] as const) if (s[k]) ignored.push(label[k]!);
    if (s.from || s.to) ignored.push("date range");
  } else {
    const field: Record<string, string> = { status: "status", payment: "payment.status", method: "payment.method", district: "shipping.district", city: "shipping.city" };
    const active = (["status", "payment", "method", "district", "city"] as const).filter((k) => s[k]);
    let applied: (typeof active)[number][] = [];
    if (s.status) {
      applied = ["status"];
      // status + district and status + payment have composite indexes.
      const partner = active.find((k) => k === "district" || k === "payment");
      if (partner) applied.push(partner);
    } else if (active[0]) applied = [active[0]];
    for (const k of applied) cs.push(where(field[k]!, "==", s[k]));
    for (const k of active) if (!applied.includes(k)) ignored.push(label[k]!);
    if (s.from) cs.push(where("createdAt", ">=", Timestamp.fromDate(dayStart(s.from))));
    if (s.to) {
      const end = dayStart(s.to);
      end.setDate(end.getDate() + 1);
      cs.push(where("createdAt", "<", Timestamp.fromDate(end)));
    }
  }
  cs.push(orderBy("createdAt", "desc"));
  return { q: query(collection(db, "orders"), ...cs), ignored, searching: !!token };
}

function OrdersPage() {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const setSearch = (patch: Partial<Search>) => void navigate({ search: (s: Search) => ({ ...s, ...patch }), replace: true });
  const tab = search.tab ?? "all";
  return (
    <div>
      <PageHeader title="Orders" description="Orders placed on the storefront. Status changes are recorded in each order's history." />
      <Tabs value={tab} onValueChange={(v) => setSearch({ tab: v === "cod" ? "cod" : undefined })} className="mb-4">
        <TabsList>
          <TabsTrigger value="all">All orders</TabsTrigger>
          <TabsTrigger value="cod">COD confirmation queue</TabsTrigger>
        </TabsList>
      </Tabs>
      {tab === "cod" ? <CodQueue /> : <OrdersTable search={search} setSearch={setSearch} />}
    </div>
  );
}

function OrdersTable({ search, setSearch }: { search: Search; setSearch: (p: Partial<Search>) => void }) {
  const built = useMemo(() => buildOrdersQuery(search), [search]);
  const key = ["orders", "list", search.q ?? "", search.status ?? "", search.payment ?? "", search.method ?? "", search.district ?? "", search.city ?? "", search.from ?? "", search.to ?? ""];
  const paged = usePaged<OrderDoc>(key, built.q, PAGE);
  const [selected, setSelected] = useState<string[]>([]);
  const [exportOpen, setExportOpen] = useState(false);
  const [city, setCity] = useState(search.city ?? "");
  useEffect(() => setCity(search.city ?? ""), [search.city]);
  const hasFilters = !!(search.q || search.status || search.payment || search.method || search.district || search.city || search.from || search.to);
  const allOnPage = paged.rows.length > 0 && paged.rows.every((r) => selected.includes(r.id));

  return (
    <>
      <TableCard
        toolbar={
          <>
            <SearchInput value={search.q ?? ""} onChange={(q) => setSearch({ q: q || undefined })} placeholder="Order ref, name or phone…" />
            <FilterSelect label="Order status" value={search.status ?? ""} onChange={(v) => setSearch({ status: v || undefined })} options={[{ value: "", label: "All statuses" }, ...ORDER_STATUSES.map((s) => ({ value: s, label: ORDER_STATUS_LABELS[s] }))]} />
            <FilterSelect label="Payment status" value={search.payment ?? ""} onChange={(v) => setSearch({ payment: v || undefined })} options={[{ value: "", label: "Any payment" }, ...PAYMENT_STATUSES.map((s) => ({ value: s, label: s[0]!.toUpperCase() + s.slice(1) }))]} />
            <FilterSelect label="Payment method" value={search.method ?? ""} onChange={(v) => setSearch({ method: v || undefined })} options={[{ value: "", label: "Any method" }, { value: "cod", label: "Cash on delivery" }]} />
            <FilterSelect label="District" value={search.district ?? ""} onChange={(v) => setSearch({ district: v || undefined })} options={[{ value: "", label: "All districts" }, ...SRI_LANKA_DISTRICTS.map((d) => ({ value: d, label: d }))]} />
            <Input aria-label="City" placeholder="City" value={city} onChange={(e) => setCity(e.target.value)} onBlur={() => setSearch({ city: city.trim() || undefined })} onKeyDown={(e) => e.key === "Enter" && setSearch({ city: city.trim() || undefined })} className="h-9 w-32" />
            <label className="flex items-center gap-1 text-xs text-muted-foreground">
              From <Input type="date" value={search.from ?? ""} onChange={(e) => setSearch({ from: e.target.value || undefined })} className="h-9 w-36" />
            </label>
            <label className="flex items-center gap-1 text-xs text-muted-foreground">
              To <Input type="date" value={search.to ?? ""} onChange={(e) => setSearch({ to: e.target.value || undefined })} className="h-9 w-36" />
            </label>
            {hasFilters && (
              <Button variant="ghost" size="sm" onClick={() => setSearch({ q: undefined, status: undefined, payment: undefined, method: undefined, district: undefined, city: undefined, from: undefined, to: undefined })}>
                <X /> Clear
              </Button>
            )}
            {selected.length > 0 && (
              <div className="ml-auto flex items-center gap-2 rounded-md bg-alice px-2 py-1">
                <span className="text-xs font-medium">{selected.length} selected</span>
                <Can perm="orders.export">
                  <Button size="sm" variant="outline" onClick={() => setExportOpen(true)}><Truck /> Export for courier</Button>
                </Can>
                <Button size="sm" variant="ghost" onClick={() => setSelected([])}>Clear</Button>
              </div>
            )}
            {built.ignored.length > 0 && (
              <p className="w-full text-xs text-warning">
                {built.searching ? "Search can't be combined with other filters, so these are ignored" : "This filter combination isn't supported, so these are ignored"}: {built.ignored.join(", ")}.
              </p>
            )}
          </>
        }
        footer={paged.rows.length > 0 && <Pager page={paged.page} hasMore={paged.hasMore} onPrev={paged.prev} onNext={paged.next} count={paged.rows.length} loading={paged.isFetching} />}
      >
        {paged.isLoading ? (
          <LoadingRows />
        ) : paged.isError ? (
          <ErrorState error={paged.error} onRetry={() => paged.refetch()} />
        ) : paged.rows.length === 0 ? (
          <EmptyState title={hasFilters ? "No orders match" : "No orders yet"} description={hasFilters ? "Try a different search or clear the filters. Search matches order reference, full first name or phone number." : "Orders placed on the storefront will appear here."} />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-10">
                  <Checkbox aria-label="Select all on page" checked={allOnPage} onCheckedChange={(on) => setSelected((s) => (on ? [...new Set([...s, ...paged.rows.map((r) => r.id)])] : s.filter((id) => !paged.rows.some((r) => r.id === id))))} />
                </TableHead>
                <TableHead>Order</TableHead>
                <TableHead>Customer</TableHead>
                <TableHead>Phone</TableHead>
                <TableHead>City</TableHead>
                <TableHead>District</TableHead>
                <TableHead className="text-right">Value</TableHead>
                <TableHead>Payment</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Date</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {paged.rows.map((o) => (
                <TableRow key={o.id} data-state={selected.includes(o.id) ? "selected" : undefined}>
                  <TableCell>
                    <Checkbox aria-label={`Select ${o.orderNumber}`} checked={selected.includes(o.id)} onCheckedChange={(on) => setSelected((s) => (on ? [...s, o.id] : s.filter((x) => x !== o.id)))} />
                  </TableCell>
                  <TableCell>
                    <Link to="/admin/orders/$id" params={{ id: o.id }} className="font-medium text-primary hover:underline">{o.orderNumber}</Link>
                    {o.courier && <span className="block text-[11px] text-muted-foreground">{o.courier.name}</span>}
                  </TableCell>
                  <TableCell className="max-w-40 truncate">{o.customer?.name}</TableCell>
                  <TableCell className="whitespace-nowrap text-sm">{o.customer?.phone}</TableCell>
                  <TableCell className="text-sm">{o.shipping?.city}</TableCell>
                  <TableCell className="text-sm">{o.shipping?.district ?? "-"}</TableCell>
                  <TableCell className="text-right tabular">{formatLKR(o.pricing?.total)}</TableCell>
                  <TableCell>
                    <span className="mr-1.5 text-xs uppercase text-muted-foreground">{o.payment?.method}</span>
                    <StatusBadge status={o.payment?.status ?? "unpaid"} />
                  </TableCell>
                  <TableCell><StatusBadge status={o.status} label={ORDER_STATUS_LABELS[o.status]} /></TableCell>
                  <TableCell className="whitespace-nowrap text-xs text-muted-foreground">{fmtDate(o.createdAt, true)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </TableCard>
      <CourierExportDialog open={exportOpen} onOpenChange={setExportOpen} orderIds={selected} onDone={() => setSelected([])} />
    </>
  );
}

/** Live queue of COD orders awaiting a confirmation call (small, bounded listener). */
function CodQueue() {
  const [rows, setRows] = useState<WithId<OrderDoc>[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  useEffect(
    () =>
      onSnapshot(
        query(collection(db, "orders"), where("status", "==", "pending_confirmation"), orderBy("createdAt", "desc"), limit(100)),
        (s) => {
          // Uses the (status, createdAt DESC) index; show oldest first.
          setRows(s.docs.map((d) => snapData<OrderDoc>(d)).reverse());
          setError(null);
        },
        setError,
      ),
    [],
  );
  if (error) return <TableCard><ErrorState error={error} /></TableCard>;
  if (!rows) return <TableCard><LoadingRows /></TableCard>;
  if (rows.length === 0) return <TableCard><EmptyState title="No orders waiting for confirmation" description="New COD orders appear here automatically, oldest first." /></TableCard>;
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        {rows.length} order(s) waiting, oldest first. Call or WhatsApp the customer, then confirm or log the attempt. Contacting a customer never confirms an order by itself.
      </p>
      {rows.map((o) => <QueueCard key={o.id} o={o} />)}
    </div>
  );
}

function QueueCard({ o }: { o: WithId<OrderDoc> }) {
  const status = useOrderStatus(o.id);
  return (
    <div className="flex flex-col gap-3 rounded-lg border bg-card p-4 shadow-xs lg:flex-row lg:items-center">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <Link to="/admin/orders/$id" params={{ id: o.id }} className="font-semibold text-primary hover:underline">{o.orderNumber}</Link>
          <span className="text-xs text-muted-foreground">{fmtDate(o.createdAt, true)}</span>
          {o.confirmationAttempts > 0 && <StatusBadge status="pending" tone="warning" label={`${o.confirmationAttempts} attempt${o.confirmationAttempts > 1 ? "s" : ""}`} />}
        </div>
        <p className="mt-1 text-sm">
          <strong>{o.customer?.name}</strong> · {o.customer?.phone} <ContactLinks phone={o.customer?.phone ?? ""} orderNumber={o.orderNumber} />
        </p>
        <p className="text-sm text-muted-foreground">
          {o.shipping?.address}, {o.shipping?.city}{o.shipping?.district ? `, ${o.shipping.district}` : ""} · {o.items?.reduce((n, i) => n + i.qty, 0)} item(s) · <span className="font-medium text-foreground">{formatLKR(o.pricing?.total)}</span> COD
        </p>
        {o.customerNote && <p className="mt-1 text-xs italic text-muted-foreground">“{o.customerNote}”</p>}
      </div>
      <Can perm="orders.update">
        <div className="flex flex-wrap gap-2">
          <ConfirmAction
            title={`Confirm ${o.orderNumber}?`}
            description="Only confirm after the customer has confirmed the order with you."
            confirmLabel="Confirm order"
            reason={{ label: "How was it confirmed? (e.g. phone call)" }}
            onConfirm={(reason) => status.mutateAsync({ orderId: o.id, to: "confirmed", reason })}
            trigger={(open) => <Button size="sm" onClick={open} disabled={status.isPending}>Confirm</Button>}
          />
          <LogAttemptButton orderId={o.id} />
          <ConfirmAction
            title={`Cancel ${o.orderNumber}?`}
            description="Stock is returned to inventory. This can't be undone."
            confirmLabel="Cancel order"
            destructive
            reason={{ label: "Reason", required: true }}
            onConfirm={(reason) => status.mutateAsync({ orderId: o.id, to: "cancelled", reason })}
            trigger={(open) => <Button size="sm" variant="outline" className="text-destructive" onClick={open} disabled={status.isPending}>Cancel</Button>}
          />
        </div>
      </Can>
    </div>
  );
}
