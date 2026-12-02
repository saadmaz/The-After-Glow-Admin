import { useState } from "react";
import { MessageCircle, Phone, PhoneMissed, Truck } from "lucide-react";
import { ORDER_STATUS_LABELS, ORDER_TRANSITIONS, REASON_REQUIRED, type OrderStatus } from "@shared/orders";
import { CONFIRMATION_OUTCOMES } from "@shared/schemas";
import { normalizePhone } from "@shared/text";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { ConfirmAction } from "@/components/admin/confirm";
import { Can } from "@/components/admin/gate";
import { Spinner } from "@/components/admin/page";
import { useAdminAction } from "@/lib/api";

export const OUTCOME_LABELS: Record<(typeof CONFIRMATION_OUTCOMES)[number], string> = {
  no_answer: "No answer",
  wrong_number: "Wrong number",
  call_back_later: "Asked to call back later",
  customer_declined: "Customer declined the order",
  other: "Other",
};

const invalidateOrder = (orderId: string) => [["orders"], ["doc", `orders/${orderId}`], ["count", "orders"]];

export function useOrderStatus(orderId: string) {
  return useAdminAction<{ orderId: string; to: OrderStatus; reason: string | null }>("orders.updateStatus", {
    success: "Order status updated",
    invalidate: invalidateOrder(orderId),
  });
}

/** Buttons for every transition allowed from the current status. Reasons are asked for where required. */
export function StatusTransitionButtons({ orderId, orderNumber, status, size = "sm" }: { orderId: string; orderNumber: string; status: OrderStatus; size?: "sm" | "default" }) {
  const mutate = useOrderStatus(orderId);
  const next = ORDER_TRANSITIONS[status];
  if (next.length === 0) return <p className="text-sm text-muted-foreground">This order is closed — no further status changes.</p>;
  return (
    <Can perm="orders.update" fallback={<p className="text-sm text-muted-foreground">You can view this order but not change it.</p>}>
      <div className="flex flex-wrap gap-2">
        {next.map((to) => {
          const needsReason = REASON_REQUIRED.includes(to);
          const danger = to === "cancelled" || to === "delivery_failed" || to === "returned";
          return (
            <ConfirmAction
              key={to}
              title={`Mark ${orderNumber} as ${ORDER_STATUS_LABELS[to]}?`}
              description={
                to === "cancelled" ? "Stock for this order is returned to inventory. This can't be undone." :
                to === "delivered" ? "Marks the COD payment as collected and counts the order as revenue." :
                to === "returned" ? "Items go back into stock. If the payment was collected it is marked refunded." :
                "The change is recorded in the order history with your name."
              }
              confirmLabel={ORDER_STATUS_LABELS[to]}
              destructive={danger}
              reason={needsReason ? { label: "Reason", required: true } : { label: "Note for the history" }}
              onConfirm={(reason) => mutate.mutateAsync({ orderId, to, reason })}
              trigger={(open) => (
                <Button size={size} variant={danger ? "outline" : to === next[0] ? "default" : "outline"} className={danger ? "text-destructive" : undefined} onClick={open} disabled={mutate.isPending}>
                  {ORDER_STATUS_LABELS[to]}
                </Button>
              )}
            />
          );
        })}
      </div>
    </Can>
  );
}

/** Records a failed / pending confirmation call. Never changes the order status. */
export function LogAttemptButton({ orderId, size = "sm" }: { orderId: string; size?: "sm" | "default" }) {
  const [open, setOpen] = useState(false);
  const [outcome, setOutcome] = useState<(typeof CONFIRMATION_OUTCOMES)[number]>("no_answer");
  const [note, setNote] = useState("");
  const m = useAdminAction<{ orderId: string; outcome: string; note: string | null }>("orders.recordAttempt", {
    success: "Confirmation attempt logged",
    invalidate: invalidateOrder(orderId),
  });
  return (
    <Can perm="orders.update">
      <Button size={size} variant="outline" onClick={() => { setNote(""); setOutcome("no_answer"); setOpen(true); }}>
        <PhoneMissed /> Log attempt
      </Button>
      <Dialog open={open} onOpenChange={(o) => !m.isPending && setOpen(o)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Log a confirmation attempt</DialogTitle>
            <DialogDescription>Records the call outcome in the order history. The order stays pending.</DialogDescription>
          </DialogHeader>
          <fieldset className="space-y-2">
            <legend className="mb-1 text-[13px] font-medium">Outcome</legend>
            {CONFIRMATION_OUTCOMES.map((o) => (
              <label key={o} className="flex items-center gap-2 text-sm">
                <input type="radio" name="outcome" value={o} checked={outcome === o} onChange={() => setOutcome(o)} className="accent-[var(--color-primary)]" />
                {OUTCOME_LABELS[o]}
              </label>
            ))}
          </fieldset>
          <div className="space-y-1.5">
            <Label htmlFor="attempt-note">Note (optional)</Label>
            <Textarea id="attempt-note" rows={2} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
          {outcome === "customer_declined" && <p className="text-xs text-warning">If the customer doesn't want the order, cancel it after logging this attempt.</p>}
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={m.isPending}>Cancel</Button>
            <Button
              disabled={m.isPending}
              onClick={async () => {
                await m.mutateAsync({ orderId, outcome, note: note.trim() || null });
                setOpen(false);
              }}
            >
              {m.isPending && <Spinner />} Log attempt
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Can>
  );
}

/** Courier, tracking number and estimated delivery date (shown on the storefront tracking page). */
export function DeliveryDetailsButton({ orderId, courier, estimatedDeliveryDate, courierNames }: {
  orderId: string;
  courier: { name: string; trackingNumber: string | null } | null;
  estimatedDeliveryDate: string | null;
  courierNames: string[];
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [tracking, setTracking] = useState("");
  const [eta, setEta] = useState("");
  const m = useAdminAction<{ orderId: string; courierName: string | null; trackingNumber: string | null; estimatedDeliveryDate: string | null }>("orders.setDelivery", {
    success: "Delivery details saved",
    invalidate: invalidateOrder(orderId),
  });
  return (
    <Can perm="orders.update">
      <Button size="sm" variant="outline" onClick={() => { setName(courier?.name ?? ""); setTracking(courier?.trackingNumber ?? ""); setEta(estimatedDeliveryDate ?? ""); setOpen(true); }}>
        <Truck /> Edit delivery details
      </Button>
      <Dialog open={open} onOpenChange={(o) => !m.isPending && setOpen(o)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delivery details</DialogTitle>
            <DialogDescription>Customers see the courier, tracking number and estimated date on the order tracking page.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="dd-courier">Courier</Label>
              <Input id="dd-courier" list="dd-couriers" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} />
              <datalist id="dd-couriers">{courierNames.map((c) => <option key={c} value={c} />)}</datalist>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="dd-tracking">Tracking number</Label>
              <Input id="dd-tracking" maxLength={60} value={tracking} onChange={(e) => setTracking(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="dd-eta">Estimated delivery date</Label>
              <Input id="dd-eta" type="date" value={eta} onChange={(e) => setEta(e.target.value)} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={m.isPending}>Cancel</Button>
            <Button
              disabled={m.isPending}
              onClick={async () => {
                await m.mutateAsync({ orderId, courierName: name.trim() || null, trackingNumber: tracking.trim() || null, estimatedDeliveryDate: eta || null });
                setOpen(false);
              }}
            >
              {m.isPending && <Spinner />} Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Can>
  );
}

/** Call / WhatsApp the customer. Opening these links does NOT confirm the order. */
export function ContactLinks({ phone, orderNumber }: { phone: string; orderNumber?: string }) {
  const n = normalizePhone(phone);
  const text = encodeURIComponent(
    orderNumber
      ? `Hello from The After Glow! We're confirming your order ${orderNumber}. Could you please reply to confirm your delivery details?`
      : "Hello from The After Glow!",
  );
  return (
    <span className="inline-flex gap-1">
      <Button asChild size="icon" variant="ghost" className="size-8" title={`Call ${phone}`}>
        <a href={`tel:+${n}`} aria-label={`Call ${phone}`}><Phone /></a>
      </Button>
      <Button asChild size="icon" variant="ghost" className="size-8 text-success" title="Message on WhatsApp">
        <a href={`https://wa.me/${n}?text=${text}`} target="_blank" rel="noreferrer" aria-label="Message on WhatsApp"><MessageCircle /></a>
      </Button>
    </span>
  );
}
