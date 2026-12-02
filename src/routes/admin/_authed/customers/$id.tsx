import { createFileRoute, Link } from "@tanstack/react-router";
import { collection, limit, orderBy, query, where } from "firebase/firestore";
import { ArrowLeft } from "lucide-react";
import { ORDER_STATUS_LABELS } from "@shared/orders";
import { formatLKR } from "@shared/text";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Detail, EmptyState, ErrorState, LoadingRows, PageHeader, PageLoading, Section, StatCard } from "@/components/admin/page";
import { RequirePerm } from "@/components/admin/gate";
import { StatusBadge } from "@/components/admin/status-badge";
import { ContactLinks } from "@/components/admin/commerce/order-actions";
import { useAuth } from "@/lib/auth";
import { db } from "@/lib/firebase";
import { fmtDate, useDocument, useList } from "@/lib/data";
import type { CustomerDoc, OrderDoc } from "@/lib/types";

export const Route = createFileRoute("/admin/_authed/customers/$id")({
  component: () => (
    <RequirePerm perm="customers.read">
      <CustomerDetail />
    </RequirePerm>
  ),
});

function CustomerDetail() {
  const { id } = Route.useParams();
  const { can } = useAuth();
  const customer = useDocument<CustomerDoc>(`customers/${id}`);
  const orders = useList<OrderDoc>(["orders", "customer", id], can("orders.read") ? query(collection(db, "orders"), where("customerId", "==", id), orderBy("createdAt", "desc"), limit(50)) : null);
  if (customer.isLoading) return <PageLoading />;
  if (customer.isError) return <ErrorState error={customer.error} onRetry={() => customer.refetch()} />;
  const c = customer.data;
  if (!c) return <EmptyState title="Customer not found" action={<Link to="/admin/customers" className="underline">Back to customers</Link>} />;
  return (
    <div>
      <PageHeader
        title={c.name}
        description={`Customer since ${fmtDate(c.createdAt)}${c.uid ? " · has a storefront account" : " · guest checkout"}`}
        actions={<Button variant="outline" asChild><Link to="/admin/customers"><ArrowLeft /> All customers</Link></Button>}
      />
      <div className="mb-5 grid gap-3 sm:grid-cols-3">
        <StatCard label="Orders" value={c.orderCount ?? 0} />
        <StatCard label="Total spent" value={formatLKR(c.totalSpent ?? 0)} hint="Delivered orders only" tone="primary" />
        <StatCard label="Last order" value={fmtDate(c.lastOrderAt)} />
      </div>
      <div className="grid gap-5 lg:grid-cols-[320px_1fr]">
        <div className="space-y-5">
          <Section title="Contact">
            <dl className="grid gap-3">
              <Detail label="Phone"><span className="inline-flex items-center gap-1">{c.phone} <ContactLinks phone={c.phone} /></span></Detail>
              <Detail label="Email">{c.email}</Detail>
            </dl>
          </Section>
          <Section title="Delivery addresses" description="Saved from recent orders (up to 5).">
            {(c.addresses ?? []).length === 0 ? (
              <p className="text-sm text-muted-foreground">None saved.</p>
            ) : (
              <ul className="space-y-2 text-sm">
                {c.addresses.map((a, i) => (
                  <li key={i} className="rounded-md bg-alice p-2.5">
                    {a.address}
                    <span className="block text-xs text-muted-foreground">{a.city}{a.district ? `, ${a.district}` : ""}</span>
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </div>
        <Section title="Order history">
          {!can("orders.read") ? (
            <p className="text-sm text-muted-foreground">You don't have permission to view orders.</p>
          ) : orders.isLoading ? (
            <LoadingRows rows={3} />
          ) : orders.isError ? (
            <ErrorState error={orders.error} onRetry={() => orders.refetch()} />
          ) : (orders.data ?? []).length === 0 ? (
            <p className="text-sm text-muted-foreground">No orders found.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Order</TableHead>
                  <TableHead>Date</TableHead>
                  <TableHead>Items</TableHead>
                  <TableHead className="text-right">Total</TableHead>
                  <TableHead>Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(orders.data ?? []).map((o) => (
                  <TableRow key={o.id}>
                    <TableCell><Link to="/admin/orders/$id" params={{ id: o.id }} className="font-medium text-primary hover:underline">{o.orderNumber}</Link></TableCell>
                    <TableCell className="whitespace-nowrap text-xs text-muted-foreground">{fmtDate(o.createdAt, true)}</TableCell>
                    <TableCell className="max-w-64 truncate text-sm">{o.items.map((i) => `${i.name} ×${i.qty}`).join(", ")}</TableCell>
                    <TableCell className="text-right tabular">{formatLKR(o.pricing.total)}</TableCell>
                    <TableCell><StatusBadge status={o.status} label={ORDER_STATUS_LABELS[o.status]} /></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Section>
      </div>
    </div>
  );
}
