import { useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { collection, orderBy, query, limit } from "firebase/firestore";
import { Gift, Pencil, Plus, Trash2 } from "lucide-react";
import { giftBoxInput, type GiftBoxInput } from "@shared/schemas";
import { formatLKR } from "@shared/text";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PageHeader, EmptyState, ErrorState, LoadingRows, Spinner } from "@/components/admin/page";
import { RequirePerm, Can } from "@/components/admin/gate";
import { FormGrid, MoneyField, NumberField, SwitchField, TagInput, TextField } from "@/components/admin/fields";
import { ImageField } from "@/components/admin/media-picker";
import { ProductPicker } from "@/components/admin/product-picker";
import { StatusBadge } from "@/components/admin/status-badge";
import { ConfirmAction } from "@/components/admin/confirm";
import { useAdminAction } from "@/lib/api";
import { categoryLabel, useCategories } from "@/lib/catalog";
import { db } from "@/lib/firebase";
import { useList, type WithId } from "@/lib/data";
import type { GiftBoxDoc } from "@/lib/types";

export const Route = createFileRoute("/admin/_authed/gift-boxes/")({
  component: () => (
    <RequirePerm perm="catalog.read">
      <GiftBoxesPage />
    </RequirePerm>
  ),
});

const empty = (): GiftBoxInput => ({
  id: null, name: "", finish: "", description: "", image: null, price: 0, eligibleCategoryIds: [], eligibleProductIds: [],
  messageCardOptions: [], allowCustomMessage: true, active: false, displayOrder: 0,
});

const toInput = (g: WithId<GiftBoxDoc>): GiftBoxInput => ({
  id: g.id, name: g.name, finish: g.finish ?? "", description: g.description ?? "", image: g.image ?? null, price: g.price,
  eligibleCategoryIds: g.eligibleCategoryIds ?? [], eligibleProductIds: g.eligibleProductIds ?? [], messageCardOptions: g.messageCardOptions ?? [],
  allowCustomMessage: !!g.allowCustomMessage, active: !!g.active, displayOrder: g.displayOrder ?? 0,
});

function GiftBoxesPage() {
  const list = useList<GiftBoxDoc>(["giftBoxes", "all"], query(collection(db, "giftBoxes"), orderBy("displayOrder"), limit(100)));
  const [editing, setEditing] = useState<GiftBoxInput | null>(null);
  const del = useAdminAction<{ id: string }>("giftBoxes.delete", { success: "Gift box deleted", invalidate: [["giftBoxes"]] });
  return (
    <div>
      <PageHeader
        title="Gift Boxes"
        description="Packaging options for the gift builder. Prices here are the only source — the storefront and checkout read them from here."
        actions={
          <Can perm="catalog.write">
            <Button onClick={() => setEditing(empty())}>
              <Plus /> New gift box
            </Button>
          </Can>
        }
      />
      {list.isLoading ? (
        <LoadingRows />
      ) : list.isError ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : !list.data?.length ? (
        <div className="rounded-lg border bg-card">
          <EmptyState icon={<Gift className="size-5" />} title="No gift boxes yet" description="Add packaging options customers can choose in the gift builder." />
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {list.data.map((g) => (
            <div key={g.id} className="overflow-hidden rounded-lg border bg-card shadow-xs">
              {g.image ? <img src={g.image.url} alt={g.image.alt} className="aspect-video w-full object-cover" /> : <div className="grid aspect-video place-items-center bg-alice text-muted-foreground"><Gift /></div>}
              <div className="p-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-medium">{g.name}</p>
                    <p className="text-xs text-muted-foreground">{g.finish || "—"}</p>
                  </div>
                  <StatusBadge status={g.active ? "active" : "inactive"} />
                </div>
                <p className="mt-2 text-sm tabular">{formatLKR(g.price)}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {g.eligibleCategoryIds?.length || g.eligibleProductIds?.length ? `${g.eligibleCategoryIds.length} categories · ${g.eligibleProductIds.length} products eligible` : "Available for all products"}
                  {" · "}
                  {g.messageCardOptions?.length ?? 0} card messages
                </p>
                <Can perm="catalog.write">
                  <div className="mt-3 flex gap-2">
                    <Button size="sm" variant="outline" onClick={() => setEditing(toInput(g))}>
                      <Pencil /> Edit
                    </Button>
                    <ConfirmAction
                      title={`Delete “${g.name}”?`}
                      description="It will no longer be offered in the gift builder. Past orders keep their gift box details."
                      confirmLabel="Delete"
                      destructive
                      onConfirm={() => del.mutateAsync({ id: g.id })}
                      trigger={(open) => (
                        <Button size="sm" variant="ghost" className="text-destructive" onClick={open}>
                          <Trash2 /> Delete
                        </Button>
                      )}
                    />
                  </div>
                </Can>
              </div>
            </div>
          ))}
        </div>
      )}
      {editing && <GiftBoxDialog initial={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function GiftBoxDialog({ initial, onClose }: { initial: GiftBoxInput; onClose: () => void }) {
  const [g, setG] = useState(initial);
  const [touched, setTouched] = useState(false);
  const cats = useCategories();
  const set = <K extends keyof GiftBoxInput>(k: K, v: GiftBoxInput[K]) => setG((x) => ({ ...x, [k]: v }));
  const save = useAdminAction<GiftBoxInput>("giftBoxes.save", { success: "Gift box saved", invalidate: [["giftBoxes"]] });
  const parsed = giftBoxInput.safeParse(g);
  const errors: Record<string, string> = {};
  if (touched && !parsed.success) for (const i of parsed.error.issues) errors[i.path.join(".")] ??= i.message;
  return (
    <Dialog open onOpenChange={(o) => !o && !save.isPending && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{g.id ? "Edit gift box" : "New gift box"}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <FormGrid>
            <TextField label="Name" required value={g.name} onChange={(v) => set("name", v)} maxLength={80} error={errors["name"]} />
            <TextField label="Finish" value={g.finish} onChange={(v) => set("finish", v)} maxLength={60} placeholder="e.g. Burgundy linen" />
          </FormGrid>
          <TextField label="Description" value={g.description} onChange={(v) => set("description", v)} multiline rows={2} maxLength={500} />
          <ImageField label="Packaging image" value={g.image} onChange={(v) => set("image", v)} folder="gift-boxes" entityId={g.id ?? "new"} />
          <FormGrid>
            <MoneyField label="Price" value={g.price} onChange={(v) => set("price", v ?? 0)} error={errors["price"]} />
            <NumberField label="Display order" value={g.displayOrder} min={0} max={1000} onChange={(v) => set("displayOrder", v ?? 0)} />
          </FormGrid>
          <div className="space-y-1.5">
            <p className="text-[13px] font-medium">Eligible categories</p>
            <div className="grid max-h-40 gap-1 overflow-y-auto rounded-md border p-2 sm:grid-cols-2">
              {(cats.data ?? []).map((c) => (
                <label key={c.id} className="flex items-center gap-2 text-sm">
                  <Checkbox checked={g.eligibleCategoryIds.includes(c.id)} onCheckedChange={(on) => set("eligibleCategoryIds", on ? [...g.eligibleCategoryIds, c.id] : g.eligibleCategoryIds.filter((x) => x !== c.id))} />
                  {categoryLabel(c, cats.data ?? [])}
                </label>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">Leave categories and products empty to allow the box with any product.</p>
          </div>
          <ProductPicker label="Eligible products" value={g.eligibleProductIds} onChange={(v) => set("eligibleProductIds", v)} max={200} />
          <TagInput label="Message card options" value={g.messageCardOptions} onChange={(v) => set("messageCardOptions", v)} max={10} placeholder="e.g. Happy birthday!" />
          <SwitchField label="Allow a custom message" checked={g.allowCustomMessage} onChange={(v) => set("allowCustomMessage", v)} />
          <SwitchField label="Active" description="Only active boxes are offered on the storefront." checked={g.active} onChange={(v) => set("active", v)} />
        </div>
        <div className="mt-2 flex justify-end gap-2">
          <Button variant="outline" onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button
            disabled={save.isPending}
            onClick={async () => {
              setTouched(true);
              if (!parsed.success) return;
              await save.mutateAsync(parsed.data);
              onClose();
            }}
          >
            {save.isPending && <Spinner />} Save
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
