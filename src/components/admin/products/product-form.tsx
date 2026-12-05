import { useMemo, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { Archive, Eye, Plus, Rocket, Save, Trash2, Undo2 } from "lucide-react";
import { emptyAuthenticity, productInput, PRODUCT_TYPES, type ProductInput } from "@shared/schemas";
import { effectivePrice } from "@shared/pricing";
import { formatLKR, normalizeExpiry, slugify } from "@shared/text";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FormGrid, MoneyField, NumberField, SelectField, SwitchField, TagInput, TextField } from "@/components/admin/fields";
import { ImageListField } from "@/components/admin/media-picker";
import { ProductPicker } from "@/components/admin/product-picker";
import { PageHeader, Section, Spinner } from "@/components/admin/page";
import { StatusBadge } from "@/components/admin/status-badge";
import { ConfirmAction } from "@/components/admin/confirm";
import { Can } from "@/components/admin/gate";
import { useAdminAction } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { categoryLabel, useCategories } from "@/lib/catalog";
import { fmtDate } from "@/lib/data";
import type { ProductDoc } from "@/lib/types";

const TYPE_LABELS: Record<(typeof PRODUCT_TYPES)[number], string> = { skincare: "Skincare", fragrance: "Fragrance", body: "Body care", gift: "Gift set", other: "Other" };
const SKIN_TYPES = ["Dry", "Oily", "Combination", "Normal", "Sensitive", "All skin types"];
// Includes the storefront's skincare filter chips (Acne, Dullness, Dehydration, Redness, Sun protection).
const SKIN_CONCERNS = ["Acne", "Dullness", "Dehydration", "Redness", "Sun protection", "Dryness", "Dull-looking skin", "Uneven tone", "Oily skin", "Sensitive skin", "Fine lines", "Breakouts", "Daily essentials"];
const ORIGINS = ["Korea", "Japan", "France", "USA", "UK"];
const OCCASIONS = ["Everyday", "Evening", "Office", "Special occasions", "Summer", "Winter"];
const CONCENTRATIONS = [
  { value: "parfum", label: "Parfum / Extrait" },
  { value: "edp", label: "Eau de Parfum" },
  { value: "edt", label: "Eau de Toilette" },
  { value: "edc", label: "Eau de Cologne" },
  { value: "body_mist", label: "Body mist" },
  { value: "oil", label: "Perfume oil" },
] as const;

export function emptyProduct(): ProductInput {
  return {
    id: "", isNew: true, name: "", sku: "", shortDescription: "", description: "", howToUse: "",
    categoryId: "", productType: "skincare", brand: null, tags: [], benefits: [],
    price: 0, salePrice: null, taxIncluded: true, showDiscountBadge: true,
    inventory: { track: true, initialStock: 0, lowStockThreshold: 5 },
    availability: "in_stock", images: [], video: null,
    flags: { featured: false, bestseller: false, newArrival: true },
    origin: "", authenticity: emptyAuthenticity(), bestsellerRank: null,
    skincare: null, fragrance: null, hasVariants: false, variants: [],
    countsTowardFreeDelivery: true, related: emptyRelated(),
  };
}

const emptyRelated = (): ProductInput["related"] => ({ completeRoutine: [], pairsWith: [], frequentlyBoughtTogether: [], similar: [] });
const RELATED_LABELS: { key: keyof ProductInput["related"]; label: string; hint: string }[] = [
  { key: "completeRoutine", label: "Complete the routine", hint: "Steps that go before or after this product." },
  { key: "pairsWith", label: "Pairs well with", hint: "Shown on the product page." },
  { key: "frequentlyBoughtTogether", label: "Frequently bought together", hint: "Suggested in the bag." },
  { key: "similar", label: "Similar products", hint: "Alternatives if this one is out of stock." },
];

const emptySkincare = (): NonNullable<ProductInput["skincare"]> => ({ skinTypes: [], skinConcerns: [], keyIngredients: [], ingredients: "", texture: "", usageFrequency: "", timeOfDay: [], size: "" });
const emptyFragrance = (): NonNullable<ProductInput["fragrance"]> => ({ family: "", topNotes: [], heartNotes: [], baseNotes: [], scentProfile: "", concentration: "", sizes: [], occasions: [], longevity: null, projection: null });

export function productToInput(id: string, p: ProductDoc): ProductInput {
  return {
    id, isNew: false, name: p.name, sku: p.sku ?? "", shortDescription: p.shortDescription ?? "", description: p.description ?? "", howToUse: p.howToUse ?? "",
    categoryId: p.categoryId, productType: p.productType, brand: p.brand ?? null, tags: p.tags ?? [], benefits: p.benefits ?? [],
    price: p.price, salePrice: p.salePrice ?? null, taxIncluded: p.taxIncluded ?? true, showDiscountBadge: p.showDiscountBadge ?? true,
    inventory: { track: p.inventory?.track ?? false, initialStock: 0, lowStockThreshold: p.inventory?.lowStockThreshold ?? 5 },
    availability: p.availability, images: p.images ?? [], video: p.video ?? null,
    flags: { featured: !!p.flags?.featured, bestseller: !!p.flags?.bestseller, newArrival: !!p.flags?.newArrival },
    origin: p.origin ?? "",
    authenticity: { ...emptyAuthenticity(), ...(p.authenticity ?? {}) },
    bestsellerRank: p.bestsellerRank ?? null,
    skincare: p.skincare ?? null, fragrance: p.fragrance ?? null,
    hasVariants: !!p.hasVariants,
    variants: (p.variants ?? []).map((v) => ({ id: v.id, label: v.label, sku: v.sku ?? "", price: v.price, salePrice: v.salePrice ?? null, initialStock: v.stock ?? 0, available: v.available, imagePath: v.imagePath ?? null, attributes: v.attributes ?? {} })),
    countsTowardFreeDelivery: p.countsTowardFreeDelivery ?? true,
    related: { ...emptyRelated(), ...(p.related ?? {}) },
  };
}

type Errors = Record<string, string>;

function validate(p: ProductInput): Errors {
  const r = productInput.safeParse(p);
  if (r.success) return {};
  const out: Errors = {};
  for (const i of r.error.issues) out[i.path.join(".")] ??= i.message;
  return out;
}

/** Create / edit form. `existing` is undefined for a new product. */
export function ProductForm({ initial, existing }: { initial: ProductInput; existing?: ProductDoc }) {
  const navigate = useNavigate();
  const { can } = useAuth();
  const [p, setP] = useState<ProductInput>(initial);
  const [touched, setTouched] = useState(false);
  const [preview, setPreview] = useState(false);
  const cats = useCategories();
  const errors = useMemo(() => (touched ? validate(p) : {}), [p, touched]);
  const status = existing?.status ?? "draft";
  const readOnly = !can("catalog.write");

  const save = useAdminAction<ProductInput, { id: string }>("products.save", { success: p.isNew ? "Product created as a draft" : "Product saved", invalidate: [["products"], ["doc", `products/${p.id}`]] });
  const setStatus = useAdminAction<{ ids: string[]; status: string }, { changed: number; errors: string[] }>("products.setStatus", {
    success: (r) => (r.errors.length ? `Updated with warnings: ${r.errors.join("; ")}` : "Status updated"),
    invalidate: [["products"], ["doc", `products/${p.id}`]],
  });

  const set = <K extends keyof ProductInput>(k: K, v: ProductInput[K]) => setP((x) => ({ ...x, [k]: v }));

  const onSave = async (then?: "published") => {
    setTouched(true);
    const errs = validate(p);
    if (Object.keys(errs).length) {
      document.querySelector("[aria-invalid=true]")?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    const r = await save.mutateAsync(p);
    if (then) await setStatus.mutateAsync({ ids: [r.id], status: then });
    if (p.isNew) void navigate({ to: "/admin/products/$id/edit", params: { id: r.id } });
  };

  const changeCategory = (id: string) => {
    const c = cats.data?.find((x) => x.id === id);
    setP((x) => {
      const productType = (c?.productType as ProductInput["productType"] | null) ?? x.productType;
      return { ...x, categoryId: id, productType, skincare: productType === "skincare" ? (x.skincare ?? emptySkincare()) : x.skincare, fragrance: productType === "fragrance" ? (x.fragrance ?? emptyFragrance()) : x.fragrance };
    });
  };
  const changeType = (t: ProductInput["productType"]) =>
    setP((x) => ({ ...x, productType: t, skincare: t === "skincare" ? (x.skincare ?? emptySkincare()) : x.skincare, fragrance: t === "fragrance" ? (x.fragrance ?? emptyFragrance()) : x.fragrance }));

  const busy = save.isPending || setStatus.isPending;
  const sk = p.productType === "skincare" ? (p.skincare ?? emptySkincare()) : null;
  const fr = p.productType === "fragrance" ? (p.fragrance ?? emptyFragrance()) : null;
  const setSk = (patch: Partial<NonNullable<ProductInput["skincare"]>>) => set("skincare", { ...(sk ?? emptySkincare()), ...patch });
  const setFr = (patch: Partial<NonNullable<ProductInput["fragrance"]>>) => set("fragrance", { ...(fr ?? emptyFragrance()), ...patch });

  return (
    <div>
      <PageHeader
        title={p.isNew ? "New product" : p.name || "Edit product"}
        description={
          p.isNew ? "New products are saved as drafts. Publish when they're ready to appear on the storefront." : (
            <span className="inline-flex flex-wrap items-center gap-2">
              <StatusBadge status={status} /> Last updated {fmtDate(existing?.updatedAt, true)}
              {existing?.publishedAt && <> · Published {fmtDate(existing.publishedAt)}</>}
            </span>
          )
        }
        actions={
          <>
            <Button variant="outline" onClick={() => setPreview(true)}><Eye /> Preview</Button>
            {!readOnly && (
              <Button variant="outline" onClick={() => onSave()} disabled={busy}>
                {save.isPending ? <Spinner /> : <Save />} {p.isNew ? "Save as draft" : "Save"}
              </Button>
            )}
            <Can perm="catalog.publish">
              {status !== "published" ? (
                <Button onClick={() => onSave("published")} disabled={busy || readOnly}><Rocket /> {p.isNew ? "Save & publish" : "Save & publish"}</Button>
              ) : (
                <ConfirmAction
                  title="Unpublish this product?"
                  description="It will disappear from the storefront immediately. You can publish it again any time."
                  confirmLabel="Unpublish"
                  onConfirm={() => setStatus.mutateAsync({ ids: [p.id], status: "draft" })}
                  trigger={(open) => <Button variant="outline" onClick={open} disabled={busy}><Undo2 /> Unpublish</Button>}
                />
              )}
            </Can>
          </>
        }
      />
      {touched && Object.keys(errors).length > 0 && (
        <div role="alert" className="mb-4 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
          Please fix {Object.keys(errors).length} field{Object.keys(errors).length > 1 ? "s" : ""} before saving: {Object.values(errors).slice(0, 3).join(" · ")}
        </div>
      )}
      <fieldset disabled={readOnly} className="grid gap-5 lg:grid-cols-[1fr_340px]">
        <div className="min-w-0 space-y-5">
          <Section title="General information">
            <div className="space-y-4">
              <TextField
                label="Product name"
                required
                value={p.name}
                maxLength={120}
                error={errors["name"]}
                onChange={(v) => setP((x) => ({ ...x, name: v, id: x.isNew ? slugify(v) : x.id }))}
              />
              <Field label="URL slug" required error={errors["id"]} hint={p.isNew ? "Used in the product URL. Can't be changed after creation." : "Fixed after creation so existing links keep working."}>
                {(id) => (
                  <div className="flex items-center rounded-md border border-input bg-muted/50 pl-3 text-sm">
                    <span className="text-muted-foreground">/product/</span>
                    <Input id={id} value={p.id} disabled={!p.isNew} onChange={(e) => set("id", slugify(e.target.value))} className="border-0 bg-transparent shadow-none focus-visible:ring-0" aria-invalid={!!errors["id"]} />
                  </div>
                )}
              </Field>
              <TextField label="Short description" value={p.shortDescription} onChange={(v) => set("shortDescription", v)} maxLength={300} multiline rows={2} hint="Shown on product cards and in search results. Only the first line (about 50 characters) shows on homepage cards." error={errors["shortDescription"]} />
              <TextField label="Full description" value={p.description} onChange={(v) => set("description", v)} maxLength={5000} multiline rows={6} error={errors["description"]} />
              <TextField label="How to use" value={p.howToUse} onChange={(v) => set("howToUse", v)} maxLength={2000} multiline rows={3} />
              <TagInput label="Benefits" value={p.benefits} onChange={(v) => set("benefits", v)} max={12} placeholder="e.g. Long-lasting hydration" />
            </div>
          </Section>

          <Section title="Media" description="Images are optimised to WebP on upload. Alt text helps accessibility and SEO.">
            <ImageListField
              label="Product images"
              value={p.images}
              onChange={(v) => set("images", v)}
              folder="products"
              entityId={p.id || "new"}
              hint="1st image: the product on a plain white or light background, shown uncropped on cards. 2nd image: a lifestyle or close-up shot, shown full-card when shoppers hover over homepage cards."
            />
          </Section>

          <Section title="Pricing">
            <FormGrid>
              <MoneyField label="Regular price" required value={p.price} onChange={(v) => set("price", v ?? 0)} error={errors["price"]} />
              <MoneyField label="Sale price" nullable value={p.salePrice} onChange={(v) => set("salePrice", v)} error={errors["salePrice"]} hint="Leave empty when not on sale." />
              <Field label="Currency">{(id) => <Input id={id} value="LKR (Sri Lankan Rupee)" disabled />}</Field>
              <div className="space-y-2">
                <SwitchField label="Prices include tax" checked={p.taxIncluded} onChange={(v) => set("taxIncluded", v)} />
                <SwitchField label="Show discount badge" description="Displays the saving when a sale price is set." checked={p.showDiscountBadge} onChange={(v) => set("showDiscountBadge", v)} />
                <SwitchField label="Counts toward free delivery" description="Turn off for items (e.g. gift sets) that shouldn't unlock free delivery." checked={p.countsTowardFreeDelivery} onChange={(v) => set("countsTowardFreeDelivery", v)} />
              </div>
            </FormGrid>
          </Section>

          <Section
            title="Variants"
            description="Use variants for sizes or options of the same product (e.g. 30 ml / 50 ml / 100 ml). Each has its own SKU, price and stock."
            actions={<Switch checked={p.hasVariants} onCheckedChange={(v) => setP((x) => ({ ...x, hasVariants: v, variants: v && x.variants.length === 0 ? [{ id: "default", label: "", sku: x.sku, price: x.price, salePrice: x.salePrice, initialStock: 0, available: true, imagePath: null, attributes: {} }] : x.variants }))} aria-label="Enable variants" />}
          >
            {p.hasVariants ? (
              <VariantsEditor p={p} setVariants={(v) => set("variants", v)} errors={errors} existing={existing} />
            ) : (
              <p className="text-sm text-muted-foreground">This product is sold as a single item.</p>
            )}
          </Section>

          <Section title="Recommendations" description="Hand-picked products shown with this one on the storefront. Up to 8 in each list.">
            <div className="space-y-4">
              {RELATED_LABELS.map((r) => (
                <div key={r.key}>
                  <ProductPicker label={r.label} hint={r.hint} max={8} value={p.related[r.key]} onChange={(ids) => set("related", { ...p.related, [r.key]: ids.filter((x) => x !== p.id) })} />
                  {errors[`related.${r.key}`] && <p className="mt-1 text-xs text-destructive">{errors[`related.${r.key}`]}</p>}
                </div>
              ))}
            </div>
          </Section>

          {sk && (
            <Section title="Skincare details" description="Shown on the product page and used for storefront filtering.">
              <div className="space-y-4">
                <FormGrid>
                  <TagInput label="Skin types" value={sk.skinTypes} onChange={(v) => setSk({ skinTypes: v })} suggestions={SKIN_TYPES} max={10} />
                  <TagInput label="Skin concerns" value={sk.skinConcerns} onChange={(v) => setSk({ skinConcerns: v })} suggestions={SKIN_CONCERNS} max={15} />
                </FormGrid>
                <TagInput label="Key ingredients" value={sk.keyIngredients} onChange={(v) => setSk({ keyIngredients: v })} max={15} placeholder="e.g. Niacinamide" />
                <TextField label="Full ingredients list (INCI)" value={sk.ingredients} onChange={(v) => setSk({ ingredients: v })} multiline rows={3} maxLength={4000} />
                <FormGrid cols={3}>
                  <TextField label="Texture" value={sk.texture} onChange={(v) => setSk({ texture: v })} placeholder="e.g. Lightweight gel" maxLength={80} />
                  <TextField label="Usage frequency" value={sk.usageFrequency} onChange={(v) => setSk({ usageFrequency: v })} placeholder="e.g. Twice daily" maxLength={80} />
                  <TextField label="Product size" value={sk.size} onChange={(v) => setSk({ size: v })} placeholder="e.g. 30 ml" maxLength={40} />
                </FormGrid>
                <div className="flex gap-2">
                  {(["am", "pm"] as const).map((t) => (
                    <SwitchField key={t} label={t === "am" ? "Morning use" : "Evening use"} checked={sk.timeOfDay.includes(t)} onChange={(on) => setSk({ timeOfDay: on ? [...sk.timeOfDay, t] : sk.timeOfDay.filter((x) => x !== t) })} />
                  ))}
                </div>
              </div>
            </Section>
          )}

          {fr && (
            <Section title="Fragrance details" description="Only add longevity and projection if they have been verified.">
              <div className="space-y-4">
                <FormGrid>
                  <TextField label="Fragrance family" value={fr.family} onChange={(v) => setFr({ family: v })} placeholder="e.g. Floral Oriental" maxLength={60} />
                  <SelectField label="Concentration" value={fr.concentration} onChange={(v) => setFr({ concentration: v })} options={CONCENTRATIONS} />
                </FormGrid>
                <FormGrid cols={3}>
                  <TagInput label="Top notes" value={fr.topNotes} onChange={(v) => setFr({ topNotes: v })} max={15} />
                  <TagInput label="Heart notes" value={fr.heartNotes} onChange={(v) => setFr({ heartNotes: v })} max={15} />
                  <TagInput label="Base notes" value={fr.baseNotes} onChange={(v) => setFr({ baseNotes: v })} max={15} />
                </FormGrid>
                <TextField label="Scent profile" value={fr.scentProfile} onChange={(v) => setFr({ scentProfile: v })} multiline rows={2} maxLength={300} />
                <FormGrid>
                  <TagInput label="Available sizes" value={fr.sizes} onChange={(v) => setFr({ sizes: v })} max={10} placeholder="e.g. 50 ml" />
                  <TagInput label="Occasions" value={fr.occasions} onChange={(v) => setFr({ occasions: v })} suggestions={OCCASIONS} max={10} />
                  <TextField label="Longevity (verified only)" value={fr.longevity ?? ""} onChange={(v) => setFr({ longevity: v || null })} placeholder="e.g. 6–8 hours" maxLength={60} />
                  <TextField label="Projection (verified only)" value={fr.projection ?? ""} onChange={(v) => setFr({ projection: v || null })} placeholder="e.g. Moderate" maxLength={60} />
                </FormGrid>
              </div>
            </Section>
          )}
        </div>

        <div className="space-y-5">
          <Section title="Organisation">
            <div className="space-y-4">
              <SelectField
                label="Category"
                required
                value={p.categoryId}
                onChange={changeCategory}
                error={errors["categoryId"]}
                placeholder={cats.isLoading ? "Loading…" : "Choose a category"}
                options={(cats.data ?? []).filter((c) => c.status === "active" || c.id === p.categoryId).map((c) => ({ value: c.id, label: categoryLabel(c, cats.data ?? []) }))}
                hint={cats.data?.length === 0 ? <Link to="/admin/categories" className="underline">Create a category first</Link> : undefined}
              />
              <SelectField label="Product type" value={p.productType} onChange={changeType} options={PRODUCT_TYPES.map((t) => ({ value: t, label: TYPE_LABELS[t] }))} hint="Controls which detail fields appear." />
              <TextField label="Brand" value={p.brand ?? ""} onChange={(v) => set("brand", v || null)} maxLength={80} placeholder="Optional" />
              <TagInput label="Tags" value={p.tags} onChange={(v) => set("tags", v)} max={20} />
            </div>
          </Section>

          <Section title="Authenticity" description="Shown on the product page's Authenticity card. Batch is included in WhatsApp orders. Leave a field empty if you don't know it.">
            <div className="space-y-4">
              <TextField label="Origin" value={p.origin} onChange={(v) => set("origin", v)} maxLength={60} suggestions={ORIGINS} placeholder="e.g. Korea" hint="Shown as “Imported from …” on product cards." error={errors["origin"]} />
              <TextField label="Bought from" value={p.authenticity.boughtFrom} onChange={(v) => set("authenticity", { ...p.authenticity, boughtFrom: v })} maxLength={120} placeholder="e.g. Olive Young, Seoul" error={errors["authenticity.boughtFrom"]} />
              <FormGrid>
                <TextField label="Batch number" value={p.authenticity.batch} onChange={(v) => set("authenticity", { ...p.authenticity, batch: v })} maxLength={60} error={errors["authenticity.batch"]} />
                <TextField
                  label="Expires"
                  value={p.authenticity.expiry}
                  onChange={(v) => set("authenticity", { ...p.authenticity, expiry: v })}
                  onBlur={() => set("authenticity", { ...p.authenticity, expiry: normalizeExpiry(p.authenticity.expiry) })}
                  maxLength={9}
                  placeholder="MM / YYYY"
                  error={errors["authenticity.expiry"]}
                />
              </FormGrid>
            </div>
          </Section>

          <Section title="Inventory">
            <div className="space-y-4">
              <TextField label="SKU" value={p.sku} onChange={(v) => set("sku", v)} maxLength={60} placeholder="e.g. AG-SER-030" />
              <SwitchField label="Track inventory" description="Stock decreases with each order and the product shows out of stock at zero." checked={p.inventory.track} onChange={(v) => set("inventory", { ...p.inventory, track: v })} />
              {!p.hasVariants &&
                (p.isNew || existing?.hasVariants ? (
                  <NumberField label="Opening stock" value={p.inventory.initialStock} min={0} max={1_000_000} onChange={(v) => set("inventory", { ...p.inventory, initialStock: v ?? 0 })} hint="Recorded in inventory history as stock received." />
                ) : (
                  <Field label="Stock on hand" hint={<>Change stock from <Link to="/admin/inventory" search={{ product: p.id } as never} className="underline">Inventory</Link> so every change is logged.</>}>
                    {(id) => <Input id={id} value={existing?.inventory?.stock ?? 0} disabled className="tabular" />}
                  </Field>
                ))}
              <NumberField label="Low-stock alert at" value={p.inventory.lowStockThreshold} min={0} max={100000} onChange={(v) => set("inventory", { ...p.inventory, lowStockThreshold: v ?? 0 })} />
              <SelectField
                label="Availability"
                value={p.availability}
                onChange={(v) => set("availability", v)}
                options={[
                  { value: "in_stock", label: "In stock" },
                  { value: "out_of_stock", label: "Out of stock" },
                  { value: "preorder", label: "Pre-order" },
                  { value: "discontinued", label: "Discontinued" },
                ]}
              />
            </div>
          </Section>

          <Section title="Merchandising">
            <div className="space-y-2">
              <SwitchField label="Featured" checked={p.flags.featured} onChange={(v) => set("flags", { ...p.flags, featured: v })} />
              <SwitchField label="Bestseller" checked={p.flags.bestseller} onChange={(v) => setP((x) => ({ ...x, flags: { ...x.flags, bestseller: v }, bestsellerRank: v ? x.bestsellerRank : null }))} />
              {p.flags.bestseller && (
                <NumberField
                  label="Best-seller rank"
                  nullable
                  min={1}
                  max={999}
                  value={p.bestsellerRank}
                  onChange={(v) => set("bestsellerRank", v)}
                  placeholder="Unranked"
                  error={errors["bestsellerRank"]}
                  hint="Lower shows first in the best-sellers rail; unranked products go last. Badges (#1, #2…) follow the order shown, skipping sold-out products."
                />
              )}
              <SwitchField label="New arrival" checked={p.flags.newArrival} onChange={(v) => set("flags", { ...p.flags, newArrival: v })} />
            </div>
          </Section>

          {!p.isNew && (
            <Can perm="catalog.publish">
              <Section title="Danger zone">
                {status === "archived" ? (
                  <Button variant="outline" className="w-full" onClick={() => setStatus.mutate({ ids: [p.id], status: "draft" })}><Undo2 /> Restore to draft</Button>
                ) : (
                  <ConfirmAction
                    title="Archive this product?"
                    description="Archived products are hidden from the storefront and the default product list. Order history is kept."
                    confirmLabel="Archive"
                    destructive
                    onConfirm={() => setStatus.mutateAsync({ ids: [p.id], status: "archived" })}
                    trigger={(open) => <Button variant="outline" className="w-full text-destructive" onClick={open}><Archive /> Archive product</Button>}
                  />
                )}
              </Section>
            </Can>
          )}
        </div>
      </fieldset>
      <ProductPreview open={preview} onOpenChange={setPreview} p={p} />
    </div>
  );
}

function VariantsEditor({ p, setVariants, errors, existing }: { p: ProductInput; setVariants: (v: ProductInput["variants"]) => void; errors: Errors; existing?: ProductDoc }) {
  const existingIds = new Set((existing?.variants ?? []).map((v) => v.id));
  const update = (i: number, patch: Partial<ProductInput["variants"][number]>) => setVariants(p.variants.map((v, j) => (j === i ? { ...v, ...patch } : v)));
  return (
    <div className="space-y-3">
      {errors["variants"] && <p className="text-xs text-destructive">{errors["variants"]}</p>}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] text-sm">
          <thead className="text-left text-xs text-muted-foreground">
            <tr>
              <th className="pb-2 font-medium">Option</th>
              <th className="pb-2 font-medium">SKU</th>
              <th className="pb-2 font-medium">Price (LKR)</th>
              <th className="pb-2 font-medium">Sale (LKR)</th>
              <th className="pb-2 font-medium">Stock</th>
              <th className="pb-2 font-medium">Available</th>
              <th />
            </tr>
          </thead>
          <tbody className="align-top">
            {p.variants.map((v, i) => {
              const isExisting = existingIds.has(v.id);
              return (
                <tr key={i} className="border-t">
                  <td className="py-2 pr-2">
                    <Input value={v.label} placeholder="e.g. 50 ml" maxLength={60} aria-label="Option label" aria-invalid={!!errors[`variants.${i}.label`]}
                      onChange={(e) => update(i, { label: e.target.value, id: isExisting ? v.id : slugify(e.target.value) || `v${i + 1}`, attributes: { ...v.attributes, option: e.target.value } })} />
                  </td>
                  <td className="py-2 pr-2"><Input value={v.sku} maxLength={60} aria-label="Variant SKU" onChange={(e) => update(i, { sku: e.target.value })} /></td>
                  <td className="py-2 pr-2"><Input inputMode="numeric" className="tabular" value={v.price} aria-label="Variant price" onChange={(e) => update(i, { price: Number(e.target.value.replace(/\D/g, "")) || 0 })} /></td>
                  <td className="py-2 pr-2">
                    <Input inputMode="numeric" className="tabular" value={v.salePrice ?? ""} placeholder="-" aria-label="Variant sale price" aria-invalid={!!errors[`variants.${i}.salePrice`]}
                      onChange={(e) => update(i, { salePrice: e.target.value.replace(/\D/g, "") ? Number(e.target.value.replace(/\D/g, "")) : null })} />
                  </td>
                  <td className="py-2 pr-2">
                    {isExisting ? (
                      <span className="inline-block pt-2 tabular" title="Adjust stock from Inventory">{existing?.variants.find((x) => x.id === v.id)?.stock ?? 0}</span>
                    ) : (
                      <Input inputMode="numeric" className="tabular" value={v.initialStock} aria-label="Opening stock" onChange={(e) => update(i, { initialStock: Number(e.target.value.replace(/\D/g, "")) || 0 })} />
                    )}
                  </td>
                  <td className="py-2 pr-2 pt-3.5"><Switch checked={v.available} onCheckedChange={(on) => update(i, { available: on })} aria-label="Variant available" /></td>
                  <td className="py-2">
                    <Button type="button" variant="ghost" size="icon" aria-label="Remove variant" onClick={() => setVariants(p.variants.filter((_, j) => j !== i))}><Trash2 /></Button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <Button type="button" variant="outline" size="sm" disabled={p.variants.length >= 20} onClick={() => setVariants([...p.variants, { id: `v${p.variants.length + 1}`, label: "", sku: "", price: p.price, salePrice: null, initialStock: 0, available: true, imagePath: null, attributes: {} }])}>
        <Plus /> Add variant
      </Button>
      <p className="text-xs text-muted-foreground">Stock for saved variants is changed from Inventory so every adjustment is recorded.</p>
    </div>
  );
}

/** Approximates the storefront product page so drafts can be reviewed before publishing. */
function ProductPreview({ open, onOpenChange, p }: { open: boolean; onOpenChange: (o: boolean) => void; p: ProductInput }) {
  const price = effectivePrice(p.price, p.salePrice);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-4xl">
        <DialogHeader>
          <DialogTitle>Preview, not visible to customers until published</DialogTitle>
        </DialogHeader>
        <div className="grid gap-8 bg-alice p-6 md:grid-cols-2">
          <div className="space-y-2">
            {p.images[0] ? <img src={p.images[0].url} alt={p.images[0].alt} className="aspect-[4/5] w-full object-cover" /> : <div className="grid aspect-[4/5] place-items-center bg-muted text-sm text-muted-foreground">No image yet</div>}
            <div className="grid grid-cols-5 gap-2">{p.images.slice(1, 6).map((i) => <img key={i.path} src={i.url} alt={i.alt} className="aspect-square object-cover" />)}</div>
          </div>
          <div>
            <p className="eyebrow text-primary">{p.brand || TYPE_LABELS[p.productType]}</p>
            {p.origin.trim() && <p className="mt-2 inline-block rounded-full border px-2.5 py-0.5 text-xs text-muted-foreground">Imported from {p.origin.trim()}</p>}
            <h2 className="mt-2 font-serif text-4xl font-medium">{p.name || "Product name"}</h2>
            <p className="mt-3 text-lg">
              {formatLKR(price)} {p.salePrice != null && p.salePrice < p.price && <span className="ml-2 text-sm text-muted-foreground line-through">{formatLKR(p.price)}</span>}
            </p>
            {p.hasVariants && <div className="mt-4 flex flex-wrap gap-2">{p.variants.map((v) => <span key={v.id} className="border px-3 py-1.5 text-xs">{v.label || "Option"}</span>)}</div>}
            <p className="mt-5 text-sm leading-relaxed text-foreground/80">{p.description || p.shortDescription || "No description yet."}</p>
            {p.benefits.length > 0 && <ul className="mt-4 list-disc pl-5 text-sm">{p.benefits.map((b) => <li key={b}>{b}</li>)}</ul>}
            {p.howToUse && <p className="mt-4 text-sm"><strong>How to use:</strong> {p.howToUse}</p>}
            {p.skincare && p.skincare.keyIngredients.length > 0 && <p className="mt-3 text-sm"><strong>Key ingredients:</strong> {p.skincare.keyIngredients.join(", ")}</p>}
            {p.fragrance && (p.fragrance.topNotes.length > 0 || p.fragrance.baseNotes.length > 0) && (
              <p className="mt-3 text-sm"><strong>Notes:</strong> {[...p.fragrance.topNotes, ...p.fragrance.heartNotes, ...p.fragrance.baseNotes].join(" · ")}</p>
            )}
            <div className="mt-6 bg-primary py-3 text-center text-xs tracking-[0.2em] text-primary-foreground">{p.availability === "in_stock" ? "ADD TO BAG" : p.availability === "preorder" ? "PRE-ORDER" : "OUT OF STOCK"}</div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
