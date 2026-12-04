import { useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { collection, limit, orderBy, query } from "firebase/firestore";
import { ArrowLeft, Truck } from "lucide-react";
import { ORDER_STATUS_LABELS, type OrderStatus } from "@shared/orders";
import { formatLKR } from "@shared/text";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Detail, EmptyState, ErrorState, PageHeader, PageLoading, Section, Spinner } from "@/components/admin/page";
import { RequirePerm, Can } from "@/components/admin/gate";
import { StatusBadge, humanize } from "@/components/admin/status-badge";
import { ContactLinks, DeliveryDetailsButton, LogAttemptButton, OUTCOME_LABELS, StatusTransitionButtons } from "@/components/admin/commerce/order-actions";
import { DEFAULT_COURIER_TEMPLATES } from "@shared/courier";
import { CourierExportDialog } from "@/components/admin/commerce/courier-export";
import { useAdminAction } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { db } from "@/lib/firebase";
import { fmtDate, useDocument, useList } from "@/lib/data";
import type { OrderDoc, OrderEvent, OrderNote } from "@/lib/types";

export const Route = createFileRoute("/admin/_authed/orders/$id")({
  component: () => (
    <RequirePerm perm="orders.read">
      <OrderDetail />
    </RequirePerm>
  ),
});

function OrderDetail() {
  const { id } = Route.useParams();
  const order = useDocument<OrderDoc>(`orders/${id}`);
  const { can } = useAuth();
  const [exportOpen, setExportOpen] = useState(false);
  if (order.isLoading) return <PageLoading />;
  if (order.isError) return <ErrorState error={order.error} onRetry={() => order.refetch()} />;
  const o = order.data;
  if (!o) return <EmptyState title="Order not found" action={<Link to="/admin/orders" className="underline">Back to orders</Link>} />;
  const p = o.pricing;
  return (
    <div>
      <PageHeader
        title={`Order ${o.orderNumber}`}
        description={
          <span className="inline-flex flex-wrap items-center gap-2">
            <StatusBadge status={o.status} label={ORDER_STATUS_LABELS[o.status]} />
            <StatusBadge status={o.payment?.status ?? "unpaid"} label={`${o.payment?.method?.toUpperCase()} · ${humanize(o.payment?.status ?? "unpaid")}`} />
            Placed {fmtDate(o.createdAt, true)}
          </span>
        }
        actions={
          <>
            <Button variant="outline" asChild><Link to="/admin/orders"><ArrowLeft /> All orders</Link></Button>
            <Can perm="orders.export">
              <Button variant="outline" onClick={() => setExportOpen(true)}><Truck /> Courier CSV</Button>
            </Can>
          </>
        }
      />
      <div className="grid gap-5 lg:grid-cols-[1fr_360px]">
        <div className="min-w-0 space-y-5">
          <Section title="Status" description={`Current: ${ORDER_STATUS_LABELS[o.status]}. Only valid next steps are shown.`}>
            <div className="space-y-3">
              <StatusTransitionButtons orderId={id} orderNumber={o.orderNumber} status={o.status} />
              {o.status === "pending_confirmation" && (
                <div className="flex flex-wrap items-center gap-3 rounded-md bg-alice p-3 text-sm">
                  <span>
                    Confirmation attempts: <strong className="tabular">{o.confirmationAttempts ?? 0}</strong>
                  </span>
                  <ContactLinks phone={o.customer.phone} orderNumber={o.orderNumber} />
                  <LogAttemptButton orderId={id} />
                </div>
              )}
            </div>
          </Section>

          <Section title="Items">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Product</TableHead>
                  <TableHead>SKU</TableHead>
                  <TableHead className="text-right">Unit price</TableHead>
                  <TableHead className="text-right">Qty</TableHead>
                  <TableHead className="text-right">Total</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {o.items.map((i, n) => (
                  <TableRow key={n}>
                    <TableCell>
                      {can("catalog.read") ? <Link to="/admin/products/$id/edit" params={{ id: i.productId }} className="hover:text-primary">{i.name}</Link> : i.name}
                      {i.variantLabel && <span className="block text-xs text-muted-foreground">{i.variantLabel}</span>}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">{i.sku ?? "-"}</TableCell>
                    <TableCell className="text-right tabular">{formatLKR(i.unitPrice)}</TableCell>
                    <TableCell className="text-right tabular">{i.qty}</TableCell>
                    <TableCell className="text-right tabular">{formatLKR(i.lineTotal)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
              <TableFooter className="bg-transparent">
                <SumRow label="Subtotal" value={p.subtotal} />
                {p.discountTotal > 0 && <SumRow label={`Discount${o.discount ? ` (${o.discount.code})` : ""}`} value={-p.discountTotal} />}
                {p.giftBoxFee > 0 && <SumRow label={`Gift box${o.giftBox ? ` (${o.giftBox.name})` : ""}`} value={p.giftBoxFee} />}
                <SumRow label="Delivery" value={p.deliveryFee} free={p.deliveryFee === 0} />
                <SumRow label="Total" value={p.total} strong />
              </TableFooter>
            </Table>
            {o.giftBox?.message && <p className="mt-3 rounded-md bg-alice p-3 text-sm"><strong>Gift message:</strong> {o.giftBox.message}</p>}
          </Section>

          <History orderId={id} />
        </div>

        <div className="space-y-5">
          <Section title="Customer">
            <dl className="grid gap-3">
              <Detail label="Name">{can("customers.read") ? <Link to="/admin/customers/$id" params={{ id: o.customerId }} className="text-primary hover:underline">{o.customer.name}</Link> : o.customer.name}</Detail>
              <Detail label="Phone"><span className="inline-flex items-center gap-1">{o.customer.phone} <ContactLinks phone={o.customer.phone} orderNumber={o.orderNumber} /></span></Detail>
              <Detail label="Email">{o.customer.email}</Detail>
              {o.customerNote && <Detail label="Customer note"><span className="italic">“{o.customerNote}”</span></Detail>}
            </dl>
          </Section>
          {o.recipient && (
            <Section title="Recipient">
              <dl className="grid gap-3">
                <Detail label="Name">{o.recipient.name}</Detail>
                <Detail label="Phone">{o.recipient.phone}</Detail>
              </dl>
            </Section>
          )}
          <Section title="Delivery">
            <dl className="grid gap-3">
              <Detail label="Address">{o.shipping.address}</Detail>
              <div className="grid grid-cols-2 gap-3">
                <Detail label="City">{o.shipping.city}</Detail>
                <Detail label="District">{o.shipping.district}</Detail>
              </div>
              <Detail label="Instructions">{o.shipping.instructions}</Detail>
              <Detail label="Courier">
                {o.courier ? <>{o.courier.name}{o.courier.trackingNumber ? ` · ${o.courier.trackingNumber}` : ""}{o.courier.exportedAt && <span className="block text-xs text-muted-foreground">Exported {fmtDate(o.courier.exportedAt, true)}</span>}</> : null}
              </Detail>
              <Detail label="Estimated delivery">{o.estimatedDeliveryDate ?? null}</Detail>
              <div>
                <DeliveryDetailsButton orderId={id} courier={o.courier} estimatedDeliveryDate={o.estimatedDeliveryDate ?? null} courierNames={DEFAULT_COURIER_TEMPLATES.map((t) => t.name)} />
              </div>
            </dl>
          </Section>
          <Section title="Payment">
            <dl className="grid grid-cols-2 gap-3">
              <Detail label="Method">{o.payment.method === "cod" ? "Cash on delivery" : o.payment.method}</Detail>
              <Detail label="Status"><StatusBadge status={o.payment.status} /></Detail>
              <Detail label="Amount due">{o.payment.status === "unpaid" ? formatLKR(p.total) : formatLKR(0)}</Detail>
            </dl>
          </Section>
          <Notes orderId={id} />
        </div>
      </div>
      <CourierExportDialog open={exportOpen} onOpenChange={setExportOpen} orderIds={[id]} />
    </div>
  );
}

function SumRow({ label, value, strong, free }: { label: string; value: number; strong?: boolean; free?: boolean }) {
  return (
    <TableRow className="border-0 hover:bg-transparent">
      <TableCell colSpan={4} className={strong ? "text-right font-semibold" : "py-1 text-right text-muted-foreground"}>{label}</TableCell>
      <TableCell className={strong ? "text-right font-semibold tabular" : "py-1 text-right tabular"}>{free ? "Free" : value < 0 ? `− ${formatLKR(-value)}` : formatLKR(value)}</TableCell>
    </TableRow>
  );
}

function describeEvent(e: OrderEvent): string {
  switch (e.type) {
    case "created": return "Order placed";
    case "status_change": return `${ORDER_STATUS_LABELS[e.from as OrderStatus] ?? e.from} → ${ORDER_STATUS_LABELS[e.to as OrderStatus] ?? e.to}`;
    case "payment": return `Payment ${e.from} → ${e.to}`;
    case "confirmation_attempt": return `Confirmation attempt: ${OUTCOME_LABELS[e.reason as keyof typeof OUTCOME_LABELS] ?? e.reason}`;
    case "export": return e.reason ?? "Exported";
    default: return humanize(e.type);
  }
}

function History({ orderId }: { orderId: string }) {
  const events = useList<OrderEvent>(["orders", orderId, "events"], query(collection(db, "orders", orderId, "events"), orderBy("createdAt", "asc"), limit(200)));
  return (
    <Section title="History">
      {events.isLoading ? (
        <Spinner />
      ) : events.isError ? (
        <ErrorState error={events.error} onRetry={() => events.refetch()} />
      ) : (
        <ol className="relative space-y-4 border-l pl-5">
          {(events.data ?? []).map((e) => (
            <li key={e.id} className="relative">
              <span className={`absolute -left-[25px] top-1 size-2.5 rounded-full ${e.type === "status_change" ? "bg-primary" : "bg-border"}`} />
              <p className="text-sm font-medium">{describeEvent(e)}</p>
              {e.type !== "confirmation_attempt" && e.type !== "export" && e.reason && <p className="text-sm text-muted-foreground">{e.reason}</p>}
              {e.note && <p className="text-sm text-muted-foreground">{e.note}</p>}
              <p className="text-xs text-muted-foreground">
                {fmtDate(e.createdAt, true)} · {e.actorName ?? humanize(e.actorRole)}
              </p>
            </li>
          ))}
          {events.data?.length === 0 && <li className="text-sm text-muted-foreground">No history recorded.</li>}
        </ol>
      )}
    </Section>
  );
}

function Notes({ orderId }: { orderId: string }) {
  const notes = useList<OrderNote>(["orders", orderId, "notes"], query(collection(db, "orders", orderId, "notes"), orderBy("createdAt", "desc"), limit(100)));
  const [body, setBody] = useState("");
  const add = useAdminAction<{ orderId: string; body: string }>("orders.addNote", { success: "Note added", invalidate: [["orders", orderId, "notes"]] });
  return (
    <Section title="Internal notes" description="Only visible to staff.">
      <Can perm="orders.update">
        <form
          className="mb-4 space-y-2"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!body.trim()) return;
            await add.mutateAsync({ orderId, body: body.trim() });
            setBody("");
          }}
        >
          <Textarea value={body} onChange={(e) => setBody(e.target.value)} rows={3} maxLength={2000} placeholder="Add a note for the team…" aria-label="New internal note" />
          <Button type="submit" size="sm" disabled={!body.trim() || add.isPending}>{add.isPending && <Spinner />} Add note</Button>
        </form>
      </Can>
      {notes.isLoading ? (
        <Spinner />
      ) : (notes.data ?? []).length === 0 ? (
        <p className="text-sm text-muted-foreground">No notes yet.</p>
      ) : (
        <ul className="space-y-3">
          {(notes.data ?? []).map((n) => (
            <li key={n.id} className="rounded-md bg-alice p-3">
              <p className="whitespace-pre-wrap text-sm">{n.body}</p>
              <p className="mt-1 text-xs text-muted-foreground">{n.authorName} · {fmtDate(n.createdAt, true)}</p>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
