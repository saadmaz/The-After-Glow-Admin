import { useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { CornerDownRight, Pencil, Plus, Trash2 } from "lucide-react";
import { categoryInput, PRODUCT_TYPES, type CategoryInput } from "@shared/schemas";
import { slugify } from "@shared/text";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageHeader, EmptyState, ErrorState, LoadingRows, Spinner } from "@/components/admin/page";
import { RequirePerm, Can } from "@/components/admin/gate";
import { TableCard } from "@/components/admin/table";
import { StatusBadge } from "@/components/admin/status-badge";
import { ConfirmAction } from "@/components/admin/confirm";
import { FormGrid, NumberField, SelectField, TextField } from "@/components/admin/fields";
import { ImageField } from "@/components/admin/media-picker";
import { useAdminAction } from "@/lib/api";
import { useAllProducts, useCategories, type Category } from "@/lib/catalog";
import type { WithId } from "@/lib/data";

export const Route = createFileRoute("/admin/_authed/categories/")({
  component: () => (
    <RequirePerm perm="catalog.read">
      <CategoriesPage />
    </RequirePerm>
  ),
});

const TYPE_OPTIONS = [{ value: "none", label: "Mixed / not set" }, ...PRODUCT_TYPES.map((t) => ({ value: t, label: t[0]!.toUpperCase() + t.slice(1) }))];

function emptyCategory(): CategoryInput {
  return { id: "", isNew: true, name: "", parentId: null, description: "", image: null, banner: null, displayOrder: 0, productType: null, cardText: "white", status: "active" };
}

function CategoriesPage() {
  const cats = useCategories();
  const products = useAllProducts();
  const [editing, setEditing] = useState<CategoryInput | null>(null);
  const del = useAdminAction<{ id: string }>("categories.delete", { success: "Category deleted", invalidate: [["categories"]] });

  const all = cats.data ?? [];
  const counts = new Map<string, number>();
  for (const p of products.data ?? []) counts.set(p.categoryId, (counts.get(p.categoryId) ?? 0) + 1);
  const parents = all.filter((c) => !c.parentId);
  const ordered: { c: WithId<Category>; depth: number }[] = [];
  for (const p of parents) {
    ordered.push({ c: p, depth: 0 });
    for (const ch of all.filter((x) => x.parentId === p.id)) ordered.push({ c: ch, depth: 1 });
  }
  // Orphans (parent deleted) still need to be visible.
  for (const c of all) if (!ordered.some((o) => o.c.id === c.id)) ordered.push({ c, depth: 0 });

  const toInput = (c: WithId<Category>): CategoryInput => ({ id: c.id, isNew: false, name: c.name, parentId: c.parentId, description: c.description ?? "", image: c.image ?? null, banner: c.banner ?? null, displayOrder: c.displayOrder ?? 0, productType: (c.productType as CategoryInput["productType"]) ?? null, cardText: c.cardText ?? "white", status: c.status });

  return (
    <div>
      <PageHeader
        title="Categories"
        description="The category tree shoppers browse. Nest one level deep, e.g. Skincare › Serums."
        actions={<Can perm="catalog.write"><Button onClick={() => setEditing(emptyCategory())}><Plus /> Add category</Button></Can>}
      />
      <TableCard>
        {cats.isLoading ? <LoadingRows /> : cats.isError ? <ErrorState error={cats.error} onRetry={() => cats.refetch()} /> : ordered.length === 0 ? (
          <EmptyState title="No categories yet" description="Create top-level categories like Skincare and Fragrance, then add sub-categories." action={<Can perm="catalog.write"><Button onClick={() => setEditing(emptyCategory())}><Plus /> Add category</Button></Can>} />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Category</TableHead>
                <TableHead>Slug</TableHead>
                <TableHead className="text-right">Products</TableHead>
                <TableHead className="text-right">Order</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="w-24" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {ordered.map(({ c, depth }) => (
                <TableRow key={c.id}>
                  <TableCell>
                    <div className="flex items-center gap-2" style={{ paddingLeft: depth * 20 }}>
                      {depth > 0 && <CornerDownRight className="size-3.5 text-muted-foreground" />}
                      {c.image ? <img src={c.image.url} alt="" className="size-8 rounded object-cover" /> : <div className="size-8 rounded bg-muted" />}
                      <span className="font-medium">{c.name}</span>
                    </div>
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">{c.slug}</TableCell>
                  <TableCell className="text-right tabular">{counts.get(c.id) ?? 0}</TableCell>
                  <TableCell className="text-right tabular">{c.displayOrder}</TableCell>
                  <TableCell><StatusBadge status={c.status} /></TableCell>
                  <TableCell>
                    <Can perm="catalog.write">
                      <div className="flex justify-end">
                        <Button variant="ghost" size="icon" aria-label={`Edit ${c.name}`} onClick={() => setEditing(toInput(c))}><Pencil /></Button>
                        <ConfirmAction
                          title={`Delete “${c.name}”?`}
                          description="Only empty categories can be deleted. If products use it, archive it instead."
                          confirmLabel="Delete"
                          destructive
                          onConfirm={() => del.mutateAsync({ id: c.id })}
                          trigger={(open) => <Button variant="ghost" size="icon" aria-label={`Delete ${c.name}`} onClick={open}><Trash2 /></Button>}
                        />
                      </div>
                    </Can>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </TableCard>
      {editing && <CategoryDialog initial={editing} all={all} onClose={() => setEditing(null)} />}
    </div>
  );
}

function CategoryDialog({ initial, all, onClose }: { initial: CategoryInput; all: WithId<Category>[]; onClose: () => void }) {
  const [c, setC] = useState(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useAdminAction<CategoryInput>("categories.save", { success: initial.isNew ? "Category created" : "Category saved", invalidate: [["categories"], ["products"]] });
  const set = <K extends keyof CategoryInput>(k: K, v: CategoryInput[K]) => setC((x) => ({ ...x, [k]: v }));
  const hasChildren = all.some((x) => x.parentId === c.id);
  const submit = async () => {
    const r = categoryInput.safeParse(c);
    if (!r.success) {
      const e: Record<string, string> = {};
      for (const i of r.error.issues) e[i.path.join(".")] ??= i.message;
      return setErrors(e);
    }
    await save.mutateAsync(r.data);
    onClose();
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader><DialogTitle>{c.isNew ? "New category" : `Edit ${initial.name}`}</DialogTitle></DialogHeader>
        <div className="space-y-4">
          <FormGrid>
            <TextField label="Name" required value={c.name} maxLength={80} error={errors["name"]} onChange={(v) => setC((x) => ({ ...x, name: v, id: x.isNew ? slugify(v) : x.id }))} hint="Shown large on homepage cards. Keep it to one or two short words." />
            <TextField label="Slug" required value={c.id} disabled={!c.isNew} error={errors["id"]} onChange={(v) => set("id", slugify(v))} hint={c.isNew ? "Used in URLs. Fixed after creation." : "Fixed after creation."} />
            <SelectField
              label="Parent category"
              value={c.parentId ?? "none"}
              onChange={(v) => set("parentId", v === "none" ? null : v)}
              disabled={hasChildren}
              hint={hasChildren ? "Has sub-categories, so it stays top-level." : undefined}
              options={[{ value: "none", label: "None (top level)" }, ...all.filter((x) => !x.parentId && x.id !== c.id).map((x) => ({ value: x.id, label: x.name }))]}
            />
            <SelectField label="Product type" value={c.productType ?? "none"} onChange={(v) => set("productType", v === "none" ? null : (v as CategoryInput["productType"]))} options={TYPE_OPTIONS} hint="New products in this category get these detail fields." />
            <NumberField label="Display order" value={c.displayOrder} min={0} max={10000} onChange={(v) => set("displayOrder", v ?? 0)} hint="Lower numbers show first." />
            <SelectField label="Status" value={c.status} onChange={(v) => set("status", v)} options={[{ value: "active", label: "Active" }, { value: "archived", label: "Archived (hidden)" }]} />
          </FormGrid>
          <TextField label="Description" value={c.description} multiline rows={3} maxLength={1000} onChange={(v) => set("description", v)} hint="The first two lines show on the homepage card." />
          <FormGrid>
            <ImageField
              label="Category image"
              value={c.image}
              onChange={(v) => set("image", v)}
              folder="categories"
              entityId={c.id || "new"}
              aspect="aspect-[6/7]"
              hint="Portrait 6:7. Fills the homepage card with the name at the top, so keep the top calm and the subject centred."
            />
            <ImageField label="Category banner" value={c.banner} onChange={(v) => set("banner", v)} folder="categories" entityId={c.id || "new"} />
          </FormGrid>
          <SelectField
            label="Card text"
            value={c.cardText}
            onChange={(v) => set("cardText", v as CategoryInput["cardText"])}
            options={[{ value: "white", label: "White (for darker photos)" }, { value: "dark", label: "Dark (for pale photos)" }]}
            hint="The colour of the name and lines on the homepage card over this category's image. Pick dark for light or white-background photos so the text stays readable. Without an image, the card uses the shop's own art with dark text."
          />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={submit} disabled={save.isPending}>{save.isPending && <Spinner />} Save category</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
