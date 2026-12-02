import { useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { collection, orderBy, query, where, limit } from "firebase/firestore";
import { BadgeCheck, Check, Flag, History, Star, Trash2, X } from "lucide-react";
import { REVIEW_STATUSES } from "@shared/schemas";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PageHeader, EmptyState, ErrorState, LoadingRows, Spinner } from "@/components/admin/page";
import { RequirePerm, Can } from "@/components/admin/gate";
import { Pager, TableCard } from "@/components/admin/table";
import { StatusBadge, humanize } from "@/components/admin/status-badge";
import { ConfirmAction } from "@/components/admin/confirm";
import { useAdminAction } from "@/lib/api";
import { fmtDate, useList, usePaged, type WithId } from "@/lib/data";
import { db } from "@/lib/firebase";
import type { ReviewDoc } from "@/lib/types";

type Status = (typeof REVIEW_STATUSES)[number];

export const Route = createFileRoute("/admin/_authed/reviews/")({
  validateSearch: (s: Record<string, unknown>): { status?: Status } => ({
    status: (REVIEW_STATUSES as readonly string[]).includes(String(s["status"])) ? (s["status"] as Status) : undefined,
  }),
  component: () => (
    <RequirePerm perm="reviews.read">
      <ReviewsPage />
    </RequirePerm>
  ),
});

function Stars({ rating }: { rating: number }) {
  return (
    <span className="inline-flex" aria-label={`${rating} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <Star key={i} className={i <= rating ? "size-3.5 fill-primary text-primary" : "size-3.5 text-muted-foreground/40"} aria-hidden />
      ))}
    </span>
  );
}

function ReviewsPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const status: Status = search.status ?? "pending";
  const paged = usePaged<ReviewDoc>(["reviews", "list", status], query(collection(db, "reviews"), where("status", "==", status), orderBy("createdAt", "desc")), 20);
  const [history, setHistory] = useState<WithId<ReviewDoc> | null>(null);

  return (
    <div>
      <PageHeader title="Reviews" description="Only approved reviews appear on the storefront. Review text and ratings can't be edited — only moderated." />
      <Tabs value={status} onValueChange={(v) => void navigate({ search: { status: v as Status }, replace: true })} className="mb-4">
        <TabsList>
          {REVIEW_STATUSES.map((s) => (
            <TabsTrigger key={s} value={s}>
              {humanize(s)}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      <TableCard footer={paged.rows.length > 0 && <Pager page={paged.page} hasMore={paged.hasMore} onPrev={paged.prev} onNext={paged.next} count={paged.rows.length} loading={paged.isFetching} />}>
        {paged.isLoading ? (
          <LoadingRows />
        ) : paged.isError ? (
          <ErrorState error={paged.error} onRetry={() => paged.refetch()} />
        ) : paged.rows.length === 0 ? (
          <EmptyState title={`No ${humanize(status).toLowerCase()} reviews`} description={status === "pending" ? "New customer reviews will appear here for moderation." : undefined} />
        ) : (
          <ul className="divide-y">
            {paged.rows.map((r) => (
              <ReviewRow key={r.id} r={r} onHistory={() => setHistory(r)} />
            ))}
          </ul>
        )}
      </TableCard>
      <ModerationHistory review={history} onClose={() => setHistory(null)} />
    </div>
  );
}

function ReviewRow({ r, onHistory }: { r: WithId<ReviewDoc>; onHistory: () => void }) {
  const moderate = useAdminAction<{ id: string; to: string; reason: string | null }>("reviews.moderate", {
    success: "Review updated",
    invalidate: [["reviews"], ["count", "reviews"]],
  });
  const act = (to: string, reason: string | null = null) => moderate.mutateAsync({ id: r.id, to, reason });
  return (
    <li className="grid gap-3 p-4 md:grid-cols-[1fr_auto]">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Stars rating={r.rating} />
          <span className="font-medium">{r.productName}</span>
          <StatusBadge status={r.status} />
          {r.verifiedPurchase && (
            <span className="inline-flex items-center gap-1 text-xs text-success">
              <BadgeCheck className="size-3.5" /> Verified purchase
            </span>
          )}
        </div>
        {r.title && <p className="mt-2 font-medium">{r.title}</p>}
        <p className="mt-1 whitespace-pre-line text-sm text-foreground/80">{r.body}</p>
        {r.images?.length > 0 && (
          <div className="mt-2 flex gap-2">
            {r.images.map((i) => (
              <a key={i.path} href={i.url} target="_blank" rel="noreferrer">
                <img src={i.url} alt={i.alt || "Customer photo"} className="size-16 rounded object-cover" />
              </a>
            ))}
          </div>
        )}
        <p className="mt-2 text-xs text-muted-foreground">
          {r.customerName} · {fmtDate(r.createdAt, true)}
          {r.moderatedAt && <> · moderated {fmtDate(r.moderatedAt, true)}</>}
        </p>
      </div>
      <div className="flex flex-wrap items-start gap-1.5 md:justify-end">
        <Can perm="reviews.moderate">
          {r.status !== "approved" && (
            <Button size="sm" onClick={() => act("approved")} disabled={moderate.isPending}>
              {moderate.isPending ? <Spinner /> : <Check />} Approve
            </Button>
          )}
          {r.status !== "flagged" && (
            <ConfirmAction
              title="Flag this review?"
              description="Flagged reviews stay hidden while someone looks into them."
              confirmLabel="Flag"
              reason={{ label: "Why is it flagged?" }}
              onConfirm={(reason) => act("flagged", reason)}
              trigger={(open) => (
                <Button size="sm" variant="outline" onClick={open}>
                  <Flag /> Flag
                </Button>
              )}
            />
          )}
          {r.status !== "rejected" && r.status !== "approved" && (
            <ConfirmAction
              title="Reject this review?"
              description="It won't be shown on the storefront."
              confirmLabel="Reject"
              destructive
              reason={{ label: "Reason", required: true }}
              onConfirm={(reason) => act("rejected", reason)}
              trigger={(open) => (
                <Button size="sm" variant="outline" onClick={open}>
                  <X /> Reject
                </Button>
              )}
            />
          )}
          {r.status === "approved" && (
            <ConfirmAction
              title="Remove from public display?"
              description="The review will be hidden from the storefront and the product rating updated."
              confirmLabel="Remove"
              destructive
              reason={{ label: "Reason", required: true }}
              onConfirm={(reason) => act("removed", reason)}
              trigger={(open) => (
                <Button size="sm" variant="outline" onClick={open}>
                  <Trash2 /> Remove
                </Button>
              )}
            />
          )}
        </Can>
        <Button size="sm" variant="ghost" onClick={onHistory}>
          <History /> History
        </Button>
      </div>
    </li>
  );
}

type ModerationEntry = { from: string; to: string; reason: string | null; actorId: string; createdAt: unknown };

function ModerationHistory({ review, onClose }: { review: WithId<ReviewDoc> | null; onClose: () => void }) {
  const list = useList<ModerationEntry>(
    ["reviews", "moderation", review?.id],
    review ? query(collection(db, "reviews", review.id, "moderation"), orderBy("createdAt", "desc"), limit(50)) : null,
  );
  return (
    <Dialog open={!!review} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Moderation history</DialogTitle>
        </DialogHeader>
        {list.isLoading ? (
          <LoadingRows rows={3} />
        ) : !list.data?.length ? (
          <p className="text-sm text-muted-foreground">No moderation actions yet.</p>
        ) : (
          <ol className="space-y-3 text-sm">
            {list.data.map((m) => (
              <li key={m.id} className="border-l-2 border-primary/40 pl-3">
                <p>
                  <StatusBadge status={m.from} /> → <StatusBadge status={m.to} />
                </p>
                {m.reason && <p className="mt-1 text-muted-foreground">“{m.reason}”</p>}
                <p className="mt-0.5 text-xs text-muted-foreground">{fmtDate(m.createdAt, true)}</p>
              </li>
            ))}
          </ol>
        )}
      </DialogContent>
    </Dialog>
  );
}
