import { useState } from "react";
import { collection, limit, orderBy, query } from "firebase/firestore";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { bannerInput } from "@shared/schemas";
import type { z } from "zod";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { DateTimeField, FormGrid, NumberField, SelectField, TextField } from "@/components/admin/fields";
import { ImageField } from "@/components/admin/media-picker";
import { EmptyState, ErrorState, LoadingRows, Spinner } from "@/components/admin/page";
import { TableCard } from "@/components/admin/table";
import { StatusBadge } from "@/components/admin/status-badge";
import { ConfirmAction } from "@/components/admin/confirm";
import { Can } from "@/components/admin/gate";
import { useAdminAction } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { db } from "@/lib/firebase";
import { fmtDate, toMillis, useList, type WithId } from "@/lib/data";
import type { BannerDoc } from "@/lib/types";
import { CtaField, IssuesBanner } from "./shared";

type BannerInput = z.infer<typeof bannerInput>;

const PLACEMENTS = [
  { value: "home", label: "Homepage campaign" },
  { value: "announcement", label: "Announcement bar" },
  { value: "shop", label: "Shop page" },
] as const;

/** What customers actually see right now, taking the schedule into account. */
export function effectiveBannerStatus(b: BannerDoc): { status: string; label: string } {
  const now = Date.now();
  const end = toMillis(b.endAt);
  const start = toMillis(b.startAt);
  if (b.status === "expired" || (end != null && end <= now)) return { status: "expired", label: "Expired" };
  if (b.status === "active" && start != null && start > now) return { status: "scheduled", label: `Starts ${fmtDate(b.startAt, true)}` };
  if (b.status === "active") return { status: "active", label: "Live" };
  return { status: b.status, label: b.status === "draft" ? "Draft" : "Inactive" };
}

function emptyBanner(): BannerInput {
  return { id: null, title: "", description: "", image: null, mobileImage: null, cta: null, placement: "home", startAt: null, endAt: null, status: "draft", displayOrder: 0 };
}

function toInput(b: WithId<BannerDoc>): BannerInput {
  return {
    id: b.id, title: b.title, description: b.description ?? "", image: b.image ?? null, mobileImage: b.mobileImage ?? null, cta: b.cta ?? null,
    placement: b.placement, startAt: toMillis(b.startAt), endAt: toMillis(b.endAt),
    status: b.status === "expired" ? "inactive" : b.status, displayOrder: b.displayOrder ?? 0,
  };
}

function BannerDialog({ initial, open, onOpenChange }: { initial: BannerInput; open: boolean; onOpenChange: (o: boolean) => void }) {
  const [b, setB] = useState<BannerInput>(initial);
  const [touched, setTouched] = useState(false);
  const { can } = useAuth();
  const save = useAdminAction<BannerInput, { id: string }>("banners.save", { success: "Banner saved", invalidate: [["banners"]] });
  const r = bannerInput.safeParse(b);
  const issues = r.success ? [] : r.error.issues.map((i) => `${i.path.join(" › ")}: ${i.message}`);
  if (b.status === "active" && !b.image) issues.push("An active banner needs an image.");
  if (b.startAt != null && b.endAt != null && b.endAt <= b.startAt) issues.push("End date must be after the start date.");
  const set = <K extends keyof BannerInput>(k: K, v: BannerInput[K]) => setB((x) => ({ ...x, [k]: v }));
  const statusOptions = [
    { value: "draft" as const, label: "Draft" },
    { value: "inactive" as const, label: "Inactive" },
    ...(can("content.publish") || initial.status === "active" ? [{ value: "active" as const, label: "Active (shows on the website)" }] : []),
  ];
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{b.id ? "Edit banner" : "New campaign banner"}</DialogTitle>
        </DialogHeader>
        <fieldset disabled={!can("content.write")} className="space-y-4">
          {touched && <IssuesBanner issues={issues} />}
          <FormGrid>
            <TextField label="Heading" required value={b.title} maxLength={120} onChange={(v) => set("title", v)} />
            <SelectField label="Placement" value={b.placement} onChange={(v) => set("placement", v)} options={PLACEMENTS} />
          </FormGrid>
          <TextField label="Description" value={b.description} maxLength={400} multiline rows={2} onChange={(v) => set("description", v)} />
          <div className="grid gap-4 sm:grid-cols-[2fr_1fr]">
            <ImageField label="Desktop image" value={b.image} onChange={(v) => set("image", v)} folder="campaigns" entityId={b.id ?? "new"} />
            <ImageField label="Mobile image" value={b.mobileImage} onChange={(v) => set("mobileImage", v)} folder="campaigns" entityId={b.id ?? "new"} aspect="aspect-[3/4]" />
          </div>
          <CtaField label="Call to action" value={b.cta} onChange={(v) => set("cta", v)} />
          <FormGrid>
            <DateTimeField label="Start" value={b.startAt} onChange={(v) => set("startAt", v)} hint="Leave empty to start immediately when active." />
            <DateTimeField label="End" value={b.endAt} onChange={(v) => set("endAt", v)} hint="Expired banners stop showing automatically." />
            <SelectField label="Status" value={b.status} onChange={(v) => set("status", v)} options={statusOptions} />
            <NumberField label="Display order" value={b.displayOrder} min={0} max={1000} onChange={(v) => set("displayOrder", v ?? 0)} hint="Lower numbers show first." />
          </FormGrid>
        </fieldset>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Can perm="content.write">
            <Button
              disabled={save.isPending}
              onClick={async () => {
                setTouched(true);
                if (issues.length) return;
                await save.mutateAsync(b);
                onOpenChange(false);
              }}
            >
              {save.isPending && <Spinner />} Save banner
            </Button>
          </Can>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function BannersManager() {
  const list = useList<BannerDoc>(["banners", "all"], query(collection(db, "banners"), orderBy("displayOrder"), limit(100)));
  const [editing, setEditing] = useState<BannerInput | null>(null);
  const del = useAdminAction<{ id: string }>("banners.delete", { success: "Banner deleted", invalidate: [["banners"]] });
  return (
    <>
      <TableCard
        toolbar={
          <>
            <p className="text-sm text-muted-foreground">Time-limited campaign banners. Expired campaigns stop displaying automatically (checked every 15 minutes).</p>
            <Can perm="content.write">
              <Button size="sm" className="ml-auto" onClick={() => setEditing(emptyBanner())}><Plus /> New banner</Button>
            </Can>
          </>
        }
      >
        {list.isLoading ? (
          <LoadingRows rows={3} />
        ) : list.isError ? (
          <ErrorState error={list.error} onRetry={() => list.refetch()} />
        ) : !list.data?.length ? (
          <EmptyState title="No campaign banners" description="Create a banner to promote a campaign on the homepage, shop page or announcement bar." />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Banner</TableHead>
                <TableHead>Placement</TableHead>
                <TableHead>Schedule</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="w-24" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.data.map((b) => {
                const eff = effectiveBannerStatus(b);
                return (
                  <TableRow key={b.id}>
                    <TableCell>
                      <div className="flex items-center gap-3">
                        {b.image ? <img src={b.image.url} alt="" className="h-10 w-16 rounded object-cover" /> : <div className="h-10 w-16 rounded bg-muted" />}
                        <span className="font-medium">{b.title}</span>
                      </div>
                    </TableCell>
                    <TableCell className="text-sm">{PLACEMENTS.find((p) => p.value === b.placement)?.label}</TableCell>
                    <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                      {b.startAt ? fmtDate(b.startAt, true) : "Now"} → {b.endAt ? fmtDate(b.endAt, true) : "No end"}
                    </TableCell>
                    <TableCell><StatusBadge status={eff.status} label={eff.label} /></TableCell>
                    <TableCell className="text-right">
                      <Button variant="ghost" size="icon" aria-label={`Edit ${b.title}`} onClick={() => setEditing(toInput(b))}><Pencil /></Button>
                      <Can perm="content.write">
                        <ConfirmAction
                          title="Delete this banner?"
                          description={`“${b.title}” will be removed permanently.`}
                          confirmLabel="Delete"
                          destructive
                          onConfirm={() => del.mutateAsync({ id: b.id })}
                          trigger={(open) => <Button variant="ghost" size="icon" aria-label={`Delete ${b.title}`} onClick={open}><Trash2 /></Button>}
                        />
                      </Can>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </TableCard>
      {editing && <BannerDialog key={editing.id ?? "new"} initial={editing} open onOpenChange={(o) => !o && setEditing(null)} />}
    </>
  );
}
