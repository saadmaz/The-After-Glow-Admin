import { useState } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { Save } from "lucide-react";
import { collectionInput, type CollectionInput, type ImageRef } from "@shared/schemas";
import { slugify } from "@shared/text";
import { Button } from "@/components/ui/button";
import { PageHeader, Section, EmptyState, ErrorState, PageLoading, Spinner } from "@/components/admin/page";
import { RequirePerm } from "@/components/admin/gate";
import { DateTimeField, FormGrid, NumberField, SelectField, SwitchField, TextField } from "@/components/admin/fields";
import { ImageField } from "@/components/admin/media-picker";
import { ProductPicker } from "@/components/admin/product-picker";
import { useAdminAction } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { toMillis, useDocument } from "@/lib/data";
import type { Timestamp } from "firebase/firestore";

export const Route = createFileRoute("/admin/_authed/collections/$id")({
  component: () => (
    <RequirePerm perm="catalog.read">
      <CollectionEditorRoute />
    </RequirePerm>
  ),
});

type CollectionDocFull = {
  name: string; description: string; banner: ImageRef | null; productIds: string[]; displayOrder: number; featured: boolean;
  status: CollectionInput["status"]; publishAt: Timestamp | null; unpublishAt: Timestamp | null;
};

function CollectionEditorRoute() {
  const { id } = Route.useParams();
  const isNew = id === "new";
  const doc = useDocument<CollectionDocFull>(isNew ? null : `collections/${id}`);
  if (isNew) return <CollectionEditor initial={{ id: "", isNew: true, name: "", description: "", banner: null, productIds: [], displayOrder: 0, featured: false, status: "draft", publishAt: null, unpublishAt: null }} />;
  if (doc.isLoading) return <PageLoading />;
  if (doc.isError) return <ErrorState error={doc.error} onRetry={() => doc.refetch()} />;
  if (!doc.data) return <EmptyState title="Collection not found" action={<Link to="/admin/collections" className="underline">Back to collections</Link>} />;
  const d = doc.data;
  return (
    <CollectionEditor
      key={String(toMillis((d as unknown as { updatedAt: unknown }).updatedAt))}
      initial={{ id, isNew: false, name: d.name, description: d.description ?? "", banner: d.banner ?? null, productIds: d.productIds ?? [], displayOrder: d.displayOrder ?? 0, featured: !!d.featured, status: d.status, publishAt: toMillis(d.publishAt), unpublishAt: toMillis(d.unpublishAt) }}
    />
  );
}

function CollectionEditor({ initial }: { initial: CollectionInput }) {
  const navigate = useNavigate();
  const { can } = useAuth();
  const [c, setC] = useState(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = <K extends keyof CollectionInput>(k: K, v: CollectionInput[K]) => setC((x) => ({ ...x, [k]: v }));
  const save = useAdminAction<CollectionInput, { id: string }>("collections.save", { success: "Collection saved", invalidate: [["collections"], ["doc", `collections/${c.id}`]] });
  const canPublish = can("catalog.publish");

  const submit = async () => {
    const r = collectionInput.safeParse(c);
    if (!r.success) {
      const e: Record<string, string> = {};
      for (const i of r.error.issues) e[i.path.join(".")] ??= i.message;
      return setErrors(e);
    }
    setErrors({});
    const out = await save.mutateAsync(r.data);
    if (c.isNew) void navigate({ to: "/admin/collections/$id", params: { id: out.id } });
  };

  return (
    <div>
      <PageHeader
        title={c.isNew ? "New collection" : c.name}
        description="Collections are curated by hand. Scheduled collections go live automatically at the publish time."
        actions={can("catalog.write") && <Button onClick={submit} disabled={save.isPending}>{save.isPending ? <Spinner /> : <Save />} Save collection</Button>}
      />
      <fieldset disabled={!can("catalog.write")} className="grid gap-5 lg:grid-cols-[1fr_340px]">
        <div className="space-y-5">
          <Section title="Details">
            <div className="space-y-4">
              <FormGrid>
                <TextField label="Name" required value={c.name} maxLength={80} error={errors["name"]} onChange={(v) => setC((x) => ({ ...x, name: v, id: x.isNew ? slugify(v) : x.id }))} />
                <TextField label="Slug" required value={c.id} disabled={!c.isNew} error={errors["id"]} onChange={(v) => set("id", slugify(v))} hint="Fixed after creation." />
              </FormGrid>
              <TextField label="Description" value={c.description} multiline rows={3} maxLength={1000} onChange={(v) => set("description", v)} />
              <ImageField label="Collection banner" value={c.banner} onChange={(v) => set("banner", v)} folder="collections" entityId={c.id || "new"} />
            </div>
          </Section>
          <Section title="Products" description="Drag order matters: products appear in this order on the storefront.">
            <ProductPicker label="Products in this collection" value={c.productIds} onChange={(v) => set("productIds", v)} max={200} hint="Draft or archived products stay hidden on the storefront even if listed here." />
          </Section>
        </div>
        <div className="space-y-5">
          <Section title="Publishing">
            <div className="space-y-4">
              <SelectField
                label="Status"
                value={c.status}
                onChange={(v) => set("status", v)}
                options={[
                  { value: "draft", label: "Draft" },
                  ...(canPublish || initial.status === "scheduled" ? [{ value: "scheduled" as const, label: "Scheduled" }] : []),
                  ...(canPublish || initial.status === "published" ? [{ value: "published" as const, label: "Published" }] : []),
                  { value: "archived", label: "Archived" },
                ]}
                hint={!canPublish ? "Publishing needs the catalogue publish permission." : undefined}
              />
              {(c.status === "scheduled" || c.publishAt != null) && <DateTimeField label="Publish at" value={c.publishAt} onChange={(v) => set("publishAt", v)} error={errors["publishAt"]} />}
              <DateTimeField label="Stop showing at (optional)" value={c.unpublishAt} onChange={(v) => set("unpublishAt", v)} hint="The collection is archived automatically at this time." />
              <NumberField label="Display order" value={c.displayOrder} min={0} max={10000} onChange={(v) => set("displayOrder", v ?? 0)} />
              <SwitchField label="Featured" description="Highlight in featured collection spots." checked={c.featured} onChange={(v) => set("featured", v)} />
            </div>
          </Section>
        </div>
      </fieldset>
    </div>
  );
}
