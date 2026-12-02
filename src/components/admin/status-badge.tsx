import { cn } from "@/lib/utils";

type Tone = "neutral" | "success" | "warning" | "danger" | "info" | "primary";

const TONES: Record<Tone, string> = {
  neutral: "bg-muted text-muted-foreground border-border",
  success: "bg-success/10 text-success border-success/20",
  warning: "bg-warning/10 text-warning border-warning/25",
  danger: "bg-destructive/10 text-destructive border-destructive/20",
  info: "bg-info/10 text-info border-info/20",
  primary: "bg-primary/10 text-primary border-primary/20",
};

/** Maps every status string used in the system to a colour. */
const STATUS_TONES: Record<string, Tone> = {
  // publishing
  draft: "neutral", published: "success", archived: "neutral", scheduled: "info", active: "success", inactive: "neutral", expired: "neutral",
  // orders
  pending_confirmation: "warning", confirmed: "info", processing: "info", packed: "info", dispatched: "primary",
  out_for_delivery: "primary", delivered: "success", cancelled: "danger", delivery_failed: "danger", returned: "neutral",
  // payment
  unpaid: "warning", paid: "success", refunded: "neutral",
  // availability
  in_stock: "success", out_of_stock: "danger", preorder: "info", discontinued: "neutral", low_stock: "warning",
  // reviews / newsletter
  pending: "warning", approved: "success", rejected: "danger", flagged: "warning", removed: "neutral",
  subscribed: "success", unsubscribed: "neutral",
  disabled: "danger",
};

export function humanize(s: string) {
  return s.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
}

export function StatusBadge({ status, label, tone, className }: { status: string; label?: string; tone?: Tone; className?: string }) {
  const t = tone ?? STATUS_TONES[status] ?? "neutral";
  return (
    <span className={cn("inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-medium", TONES[t], className)}>
      <span className="size-1.5 rounded-full bg-current opacity-70" aria-hidden />
      {label ?? humanize(status)}
    </span>
  );
}
