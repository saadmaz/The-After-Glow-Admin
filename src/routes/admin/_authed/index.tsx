import { useMemo, useState, type ReactNode } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { collection, getAggregateFromServer, limit, orderBy, query, sum, where } from "firebase/firestore";
import { useQuery } from "@tanstack/react-query";
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { addDays, format, startOfMonth, differenceInCalendarDays } from "date-fns";
import { AlertTriangle, ArrowRight, Star } from "lucide-react";
import { OPEN_STATUSES, ORDER_STATUS_LABELS, type OrderStatus } from "@shared/orders";
import { formatLKR } from "@shared/text";
import { Input } from "@/components/ui/input";
import { PageHeader, Section, StatCard, EmptyState, ErrorState, LoadingRows } from "@/components/admin/page";
import { StatusBadge } from "@/components/admin/status-badge";
import { FilterSelect } from "@/components/admin/table";
import { useAuth } from "@/lib/auth";
import { db } from "@/lib/firebase";
import { fmtDate, toMillis, useCount, useList } from "@/lib/data";
import { useAllProducts, useCategories } from "@/lib/catalog";
import type { AuditLogDoc, OrderDoc, StatsDay } from "@/lib/types";

export const Route = createFileRoute("/admin/_authed/")({
  component: Overview,
});

type Range = "today" | "7d" | "30d" | "month" | "custom";
const TZ_DAY = (d: Date) => format(d, "yyyy-MM-dd");

function rangeDates(r: Range, custom: { from: string; to: string }) {
  const today = new Date();
  if (r === "today") return { from: TZ_DAY(today), to: TZ_DAY(today) };
  if (r === "7d") return { from: TZ_DAY(addDays(today, -6)), to: TZ_DAY(today) };
  if (r === "30d") return { from: TZ_DAY(addDays(today, -29)), to: TZ_DAY(today) };
  if (r === "month") return { from: TZ_DAY(startOfMonth(today)), to: TZ_DAY(today) };
  return custom;
}

/** Fills gaps so every day in range has a point (missing stats doc = zero activity). */
function daysBetween(from: string, to: string) {
  const out: string[] = [];
  const start = new Date(`${from}T00:00:00`);
  const n = Math.min(400, differenceInCalendarDays(new Date(`${to}T00:00:00`), start));
  for (let i = 0; i <= n; i++) out.push(TZ_DAY(addDays(start, i)));
  return out;
}

function Overview() {
  const { can } = useAuth();
  if (!can("dashboard.read")) return <ShortcutsHome />;
  return <Dashboard />;
}

/** Roles without dashboard access (e.g. content managers) get a simple start page. */
function ShortcutsHome() {
  const { session } = useAuth();
  return (
    <div>
      <PageHeader title={`Welcome, ${session?.displayName ?? ""}`} description="Use the sidebar to open the areas you manage." />
    </div>
  );
}

function Dashboard() {
  const { can } = useAuth();
  const [range, setRange] = useState<Range>("30d");
  const [custom, setCustom] = useState({ from: TZ_DAY(addDays(new Date(), -13)), to: TZ_DAY(new Date()) });
  const { from, to } = rangeDates(range, custom);

  // ≤ 1 read per day in range — no order scans.
  const stats = useList<StatsDay>(["stats", from, to], query(collection(db, "stats", "daily", "days"), where("date", ">=", from), where("date", "<=", to), orderBy("date"), limit(400)));

  const totals = useMemo(() => {
    const t = { orders: 0, orderValue: 0, revenue: 0, cancelled: 0, cancelledValue: 0, delivered: 0, newCustomers: 0 };
    const units: Record<string, number> = {};
    const productRevenue: Record<string, number> = {};
    const categoryRevenue: Record<string, number> = {};
    for (const d of stats.data ?? []) {
      t.orders += d.ordersPlaced ?? 0;
      t.orderValue += d.orderValue ?? 0;
      t.revenue += d.revenue ?? 0;
      t.cancelled += d.cancelledCount ?? 0;
      t.cancelledValue += d.cancelledValue ?? 0;
      t.delivered += d.deliveredCount ?? 0;
      t.newCustomers += d.newCustomers ?? 0;
      for (const [k, v] of Object.entries(d.productUnits ?? {})) units[k] = (units[k] ?? 0) + v;
      for (const [k, v] of Object.entries(d.productRevenue ?? {})) productRevenue[k] = (productRevenue[k] ?? 0) + v;
      for (const [k, v] of Object.entries(d.categoryRevenue ?? {})) categoryRevenue[k] = (categoryRevenue[k] ?? 0) + v;
    }
    const netOrders = t.orders - t.cancelled;
    return { ...t, aov: netOrders > 0 ? Math.round((t.orderValue - t.cancelledValue) / netOrders) : 0, units, productRevenue, categoryRevenue };
  }, [stats.data]);

  const series = useMemo(() => {
    const byDay = new Map((stats.data ?? []).map((d) => [d.date, d]));
    return daysBetween(from, to).map((day) => {
      const d = byDay.get(day);
      return { day, label: format(new Date(`${day}T00:00:00`), "d MMM"), revenue: d?.revenue ?? 0, orders: d?.ordersPlaced ?? 0, newCustomers: d?.newCustomers ?? 0 };
    });
  }, [stats.data, from, to]);

  // Live pipeline: count() aggregations (cheap) rather than reading orders.
  const ordersQ = (s: OrderStatus) => query(collection(db, "orders"), where("status", "==", s));
  const canOrders = can("orders.read");
  const counts = {
    pending_confirmation: useCount(["orders", "pending_confirmation"], ordersQ("pending_confirmation"), { enabled: canOrders }),
    confirmed: useCount(["orders", "confirmed"], ordersQ("confirmed"), { enabled: canOrders }),
    processing: useCount(["orders", "processing"], ordersQ("processing"), { enabled: canOrders }),
    packed: useCount(["orders", "packed"], ordersQ("packed"), { enabled: canOrders }),
    dispatched: useCount(["orders", "dispatched"], ordersQ("dispatched"), { enabled: canOrders }),
    out_for_delivery: useCount(["orders", "out_for_delivery"], ordersQ("out_for_delivery"), { enabled: canOrders }),
    delivery_failed: useCount(["orders", "delivery_failed"], ordersQ("delivery_failed"), { enabled: canOrders }),
  };
  const unpaid = useQuery({
    queryKey: ["agg", "unpaid-cod"],
    enabled: canOrders,
    queryFn: async () => (await getAggregateFromServer(query(collection(db, "orders"), where("status", "in", [...OPEN_STATUSES])), { total: sum("pricing.total") })).data().total ?? 0,
  });

  const products = useAllProducts(can("catalog.read"));
  const cats = useCategories();
  const productName = (id: string) => products.data?.find((p) => p.id === id)?.name ?? id;
  const catName = (id: string) => cats.data?.find((c) => c.id === id)?.name ?? id;

  const best = Object.entries(totals.units).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([id, units]) => ({ id, name: productName(id), units, revenue: totals.productRevenue[id] ?? 0 }));
  const byCategory = Object.entries(totals.categoryRevenue).sort((a, b) => b[1] - a[1]).map(([id, value]) => ({ id, name: catName(id), value }));
  const statusDist = (Object.keys(counts) as (keyof typeof counts)[]).map((s) => ({ name: ORDER_STATUS_LABELS[s], value: counts[s].data ?? 0, status: s }));

  return (
    <div>
      <PageHeader
        title="Overview"
        description="Revenue counts cash collected on delivered COD orders only. Pending and cancelled orders are never counted as revenue."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <FilterSelect<Range> label="Date range" value={range} onChange={setRange} options={[
              { value: "today", label: "Today" }, { value: "7d", label: "Last 7 days" }, { value: "30d", label: "Last 30 days" }, { value: "month", label: "This month" }, { value: "custom", label: "Custom range" },
            ]} />
            {range === "custom" && (
              <>
                <Input type="date" aria-label="From" value={custom.from} max={custom.to} onChange={(e) => setCustom((c) => ({ ...c, from: e.target.value }))} className="h-9 w-36" />
                <Input type="date" aria-label="To" value={custom.to} min={custom.from} onChange={(e) => setCustom((c) => ({ ...c, to: e.target.value }))} className="h-9 w-36" />
              </>
            )}
          </div>
        }
      />

      {stats.isError ? (
        <Section><ErrorState error={stats.error} onRetry={() => stats.refetch()} /></Section>
      ) : (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatCard label="Revenue (delivered)" value={formatLKR(totals.revenue)} hint={`${totals.delivered} orders delivered`} tone="primary" />
          <StatCard label="Orders placed" value={totals.orders} hint={`${formatLKR(totals.orderValue)} order value`} />
          <StatCard label="Average order value" value={formatLKR(totals.aov)} hint="Excludes cancelled orders" />
          <StatCard label="Cancelled" value={totals.cancelled} hint={formatLKR(totals.cancelledValue)} />
        </div>
      )}

      {canOrders && (
        <Section className="mt-5" title="Order pipeline right now" description="Live counts across all dates." actions={<Link to="/admin/orders" className="text-sm text-primary hover:underline">All orders</Link>}>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <PipelineTile label="Pending COD confirmation" value={counts.pending_confirmation.data} to="pending_confirmation" tone="warning" />
            <PipelineTile label="Confirmed" value={counts.confirmed.data} to="confirmed" />
            <PipelineTile label="Processing / packed" value={(counts.processing.data ?? 0) + (counts.packed.data ?? 0)} to="processing" />
            <PipelineTile label="Dispatched / out for delivery" value={(counts.dispatched.data ?? 0) + (counts.out_for_delivery.data ?? 0)} to="dispatched" />
          </div>
          <p className="mt-3 text-sm text-muted-foreground">
            Unpaid COD value in open orders: <strong className="text-foreground tabular">{unpaid.isLoading ? "…" : formatLKR(unpaid.data ?? 0)}</strong> — this is not revenue until delivered.
          </p>
        </Section>
      )}

      <div className="mt-5 grid gap-5 xl:grid-cols-2">
        <ChartCard title="Revenue over time" subtitle="Cash collected (LKR) by delivery date" loading={stats.isLoading} empty={totals.revenue === 0}>
          <BarChart data={series} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--border)" />
            <XAxis dataKey="label" tickLine={false} axisLine={false} fontSize={11} minTickGap={16} />
            <YAxis tickLine={false} axisLine={false} fontSize={11} width={56} tickFormatter={(v: number) => (v >= 1000 ? `${Math.round(v / 1000)}k` : String(v))} />
            <Tooltip cursor={{ fill: "var(--alice)" }} formatter={(v) => [formatLKR(Number(v)), "Revenue"]} />
            <Bar dataKey="revenue" fill="var(--chart-1)" radius={[4, 4, 0, 0]} maxBarSize={28} isAnimationActive={false} />
          </BarChart>
        </ChartCard>
        <ChartCard title="Orders over time" subtitle="Orders placed per day" loading={stats.isLoading} empty={totals.orders === 0}>
          <LineChart data={series} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--border)" />
            <XAxis dataKey="label" tickLine={false} axisLine={false} fontSize={11} minTickGap={16} />
            <YAxis allowDecimals={false} tickLine={false} axisLine={false} fontSize={11} width={32} />
            <Tooltip formatter={(v) => [v, "Orders"]} />
            <Line type="monotone" dataKey="orders" stroke="var(--chart-1)" strokeWidth={2} dot={false} activeDot={{ r: 4 }} isAnimationActive={false} />
          </LineChart>
        </ChartCard>
        {canOrders && (
          <ChartCard title="Order status distribution" subtitle="Open orders by status, right now" loading={counts.pending_confirmation.isLoading} empty={statusDist.every((s) => s.value === 0)} height={240}>
            <BarChart data={statusDist} layout="vertical" margin={{ top: 0, right: 16, left: 8, bottom: 0 }}>
              <CartesianGrid horizontal={false} stroke="var(--border)" />
              <XAxis type="number" allowDecimals={false} tickLine={false} axisLine={false} fontSize={11} />
              <YAxis type="category" dataKey="name" tickLine={false} axisLine={false} fontSize={11} width={150} />
              <Tooltip cursor={{ fill: "var(--alice)" }} formatter={(v) => [v, "Orders"]} />
              <Bar dataKey="value" fill="var(--chart-2)" radius={[0, 4, 4, 0]} maxBarSize={18} isAnimationActive={false} />
            </BarChart>
          </ChartCard>
        )}
        <ChartCard title="New customers" subtitle="First-time customers per day" loading={stats.isLoading} empty={totals.newCustomers === 0} height={240}>
          <LineChart data={series} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--border)" />
            <XAxis dataKey="label" tickLine={false} axisLine={false} fontSize={11} minTickGap={16} />
            <YAxis allowDecimals={false} tickLine={false} axisLine={false} fontSize={11} width={32} />
            <Tooltip formatter={(v) => [v, "New customers"]} />
            <Line type="monotone" dataKey="newCustomers" stroke="var(--chart-1)" strokeWidth={2} dot={false} activeDot={{ r: 4 }} isAnimationActive={false} />
          </LineChart>
        </ChartCard>
      </div>

      <div className="mt-5 grid gap-5 xl:grid-cols-2">
        <Section title="Bestselling products" description="Units ordered in the selected range">
          {best.length === 0 ? (
            <EmptyState title="No sales in this range" />
          ) : (
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-muted-foreground">
                <tr><th className="pb-2 font-medium">Product</th><th className="pb-2 text-right font-medium">Units</th><th className="pb-2 text-right font-medium">Order value</th></tr>
              </thead>
              <tbody>
                {best.map((b) => (
                  <tr key={b.id} className="border-t">
                    <td className="py-2"><Link to="/admin/products/$id/edit" params={{ id: b.id }} className="hover:text-primary">{b.name}</Link></td>
                    <td className="py-2 text-right tabular">
                      <span className="mr-2 inline-block h-1.5 rounded-full bg-primary align-middle" style={{ width: `${Math.max(4, (b.units / best[0]!.units) * 80)}px` }} aria-hidden />
                      {b.units}
                    </td>
                    <td className="py-2 text-right tabular">{formatLKR(b.revenue)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Section>
        <Section title="Sales by category" description="Order value by product category in the selected range">
          {byCategory.length === 0 ? (
            <EmptyState title="No sales in this range" />
          ) : (
            <ul className="space-y-3">
              {byCategory.map((c) => (
                <li key={c.id}>
                  <div className="flex justify-between text-sm"><span>{c.name}</span><span className="tabular">{formatLKR(c.value)}</span></div>
                  <div className="mt-1 h-2 overflow-hidden rounded-full bg-alice"><div className="h-full rounded-full bg-primary" style={{ width: `${(c.value / byCategory[0]!.value) * 100}%` }} /></div>
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>

      <RecentActivity />
    </div>
  );
}

function PipelineTile({ label, value, to, tone }: { label: string; value: number | undefined; to: OrderStatus; tone?: "warning" }) {
  return (
    <Link to="/admin/orders" search={{ status: to } as never} className="group rounded-md border bg-alice/40 p-3 hover:border-primary">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={`mt-1 text-xl font-semibold tabular ${tone === "warning" && value ? "text-warning" : ""}`}>{value ?? "…"}</p>
    </Link>
  );
}

function ChartCard({ title, subtitle, loading, empty, children, height = 260 }: { title: string; subtitle: string; loading: boolean; empty: boolean; children: ReactNode; height?: number }) {
  return (
    <Section title={title} description={subtitle}>
      {loading ? <LoadingRows rows={4} /> : empty ? <EmptyState title="No data for this range yet" /> : (
        <div style={{ height }} role="img" aria-label={`${title}: ${subtitle}`}>
          <ResponsiveContainer width="100%" height="100%">{children as never}</ResponsiveContainer>
        </div>
      )}
    </Section>
  );
}

function RecentActivity() {
  const { can } = useAuth();
  const orders = useList<OrderDoc>(["orders", "recent"], query(collection(db, "orders"), orderBy("createdAt", "desc"), limit(6)), { enabled: can("orders.read") });
  const audit = useList<AuditLogDoc>(["audit", "recent"], query(collection(db, "adminAuditLogs"), orderBy("createdAt", "desc"), limit(8)), { enabled: can("audit.read") });
  const products = useAllProducts(can("catalog.read"));
  const pendingReviews = useCount(["reviews", "pending"], query(collection(db, "reviews"), where("status", "==", "pending")), { enabled: can("reviews.read") });
  const lowStock = (products.data ?? []).filter((p) => p.status !== "archived" && p.inventory?.track && p.inventory.stock <= p.inventory.lowStockThreshold).slice(0, 6);
  const recentProducts = [...(products.data ?? [])].sort((a, b) => (toMillis(b.updatedAt) ?? 0) - (toMillis(a.updatedAt) ?? 0)).slice(0, 5);

  return (
    <div className="mt-5 grid gap-5 xl:grid-cols-3">
      {can("orders.read") && (
        <Section title="Recent orders" actions={<Link to="/admin/orders" className="text-sm text-primary hover:underline">View all</Link>} className="xl:col-span-2">
          {orders.isLoading ? <LoadingRows rows={4} /> : orders.isError ? <ErrorState error={orders.error} /> : !orders.data?.length ? <EmptyState title="No orders yet" /> : (
            <ul className="divide-y">
              {orders.data.map((o) => (
                <li key={o.id}>
                  <Link to="/admin/orders/$id" params={{ id: o.id }} className="flex items-center gap-3 py-2 text-sm hover:text-primary">
                    <span className="w-28 font-medium">{o.orderNumber}</span>
                    <span className="min-w-0 flex-1 truncate">{o.customer?.name} · {o.shipping?.city}</span>
                    <span className="tabular">{formatLKR(o.pricing?.total)}</span>
                    <StatusBadge status={o.status} label={ORDER_STATUS_LABELS[o.status]} />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Section>
      )}
      <Section title="Needs attention">
        <div className="space-y-4 text-sm">
          {can("reviews.read") && (
            <Link to="/admin/reviews" className="flex items-center gap-2 hover:text-primary">
              <Star className="size-4 text-warning" /> <span className="tabular font-semibold">{pendingReviews.data ?? "…"}</span> reviews awaiting moderation <ArrowRight className="ml-auto size-3.5" />
            </Link>
          )}
          {can("catalog.read") && (
            <div>
              <p className="mb-1.5 flex items-center gap-2 font-medium"><AlertTriangle className="size-4 text-warning" /> Low stock</p>
              {lowStock.length === 0 ? <p className="text-muted-foreground">Nothing low on stock.</p> : (
                <ul className="space-y-1">
                  {lowStock.map((p) => (
                    <li key={p.id} className="flex justify-between">
                      <Link to="/admin/inventory" search={{ product: p.id } as never} className="truncate hover:text-primary">{p.name}</Link>
                      <span className="tabular text-warning">{p.inventory.stock} left</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      </Section>
      {can("catalog.read") && (
        <Section title="Recently updated products">
          <ul className="space-y-2 text-sm">
            {recentProducts.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-2">
                <Link to="/admin/products/$id/edit" params={{ id: p.id }} className="truncate hover:text-primary">{p.name}</Link>
                <span className="shrink-0 text-xs text-muted-foreground">{fmtDate(p.updatedAt)}</span>
              </li>
            ))}
            {recentProducts.length === 0 && <li className="text-muted-foreground">No products yet.</li>}
          </ul>
        </Section>
      )}
      {can("audit.read") && (
        <Section title="Recent admin activity" className="xl:col-span-2" actions={<Link to="/admin/team" search={{ tab: "audit" } as never} className="text-sm text-primary hover:underline">Audit log</Link>}>
          {audit.isLoading ? <LoadingRows rows={4} /> : !audit.data?.length ? <EmptyState title="No activity recorded yet" /> : (
            <ul className="divide-y text-sm">
              {audit.data.map((a) => (
                <li key={a.id} className="flex gap-3 py-2">
                  <span className="w-32 shrink-0 text-xs text-muted-foreground">{fmtDate(a.createdAt, true)}</span>
                  <span className="min-w-0 flex-1 truncate">{a.summary}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">{a.actorEmail}</span>
                </li>
              ))}
            </ul>
          )}
        </Section>
      )}
    </div>
  );
}

