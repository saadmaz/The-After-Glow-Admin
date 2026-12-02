import { useMemo, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { Save, Trash2 } from "lucide-react";
import { discountInput, type DiscountInput } from "@shared/schemas";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DateTimeField, Field, FormGrid, MoneyField, NumberField, SelectField, SwitchField, TextField } from "@/components/admin/fields";
import { PageHeader, Section, Spinner } from "@/components/admin/page";
import { ProductPicker } from "@/components/admin/product-picker";
import { StatusBadge } from "@/components/admin/status-badge";
import { ConfirmAction } from "@/components/admin/confirm";
import { useAdminAction } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { categoryLabel, useCategories, useCollections } from "@/lib/catalog";
import { toMillis } from "@/lib/data";
import type { DiscountDoc } from "@/lib/types";

export function emptyDiscount(): DiscountInput {
  return {
    code: "", isNew: true, description: "", type: "percent", value: 10, kind: "standard", bundleMinItems: null,
    eligibleProductIds: [], eligibleCategoryIds: [], eligibleCollectionIds: [], minOrderValue: 0,
    automatic: false, active: true, startAt: null, endAt: null, usageLimit: null, perCustomerLimit: null,
    showOnStorefront: false, publicLabel: null,
  };
}

export function discountToInput(d: DiscountDoc): DiscountInput {
  return {
    code: d.code, isNew: false, description: d.description, type: d.type, value: d.value, kind: d.kind ?? "standard",
    bundleMinItems: d.bundleMinItems ?? null, eligibleProductIds: d.eligibleProductIds ?? [], eligibleCategoryIds: d.eligibleCategoryIds ?? [],
    eligibleCollectionIds: d.eligibleCollectionIds ?? [], minOrderValue: d.minOrderValue ?? 0, automatic: !!d.automatic, active: !!d.active,
    startAt: toMillis(d.startAt), endAt: toMillis(d.endAt), usageLimit: d.usageLimit ?? null, perCustomerLimit: d.perCustomerLimit ?? null,
    showOnStorefront: !!d.showOnStorefront, publicLabel: d.publicLabel ?? null,
  };
}

function CheckList({ label, options, value, onChange, empty }: { label: string; options: { value: string; label: string }[]; value: string[]; onChange: (v: string[]) => void; empty: string }) {
  return (
    <div className="space-y-1.5">
      <p className="text-[13px] font-medium">{label}</p>
      {options.length === 0 ? (
        <p className="text-xs text-muted-foreground">{empty}</p>
      ) : (
        <div className="grid max-h-48 gap-1 overflow-y-auto rounded-md border bg-card p-2 sm:grid-cols-2">
          {options.map((o) => (
            <label key={o.value} className="flex items-center gap-2 rounded px-1.5 py-1 text-sm hover:bg-accent">
              <Checkbox checked={value.includes(o.value)} onCheckedChange={(on) => onChange(on ? [...value, o.value] : value.filter((x) => x !== o.value))} />
              {o.label}
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

export function DiscountForm({ initial, existing }: { initial: DiscountInput; existing?: DiscountDoc }) {
  const navigate = useNavigate();
  const { can } = useAuth();
  const [d, setD] = useState<DiscountInput>(initial);
  const [touched, setTouched] = useState(false);
  const cats = useCategories();
  const cols = useCollections();
  const readOnly = !can("promotions.write");
  const set = <K extends keyof DiscountInput>(k: K, v: DiscountInput[K]) => setD((x) => ({ ...x, [k]: v }));

  const errors = useMemo(() => {
    if (!touched) return {} as Record<string, string>;
    const r = discountInput.safeParse(d);
    const out: Record<string, string> = {};
    if (!r.success) for (const i of r.error.issues) out[i.path.join(".")] ??= i.message;
    return out;
  }, [d, touched]);

  const save = useAdminAction<DiscountInput, { code: string }>("promotions.save", { success: d.isNew ? "Discount created" : "Discount saved", invalidate: [["discounts"], ["doc", `discounts/${d.code}`]] });
  const del = useAdminAction<{ code: string }>("promotions.delete", { success: "Discount deleted", invalidate: [["discounts"]] });

  const onSave = async () => {
    setTouched(true);
    const r = discountInput.safeParse(d);
    if (!r.success) return;
    const out = await save.mutateAsync(r.data);
    if (d.isNew) void navigate({ to: "/admin/promotions/$code", params: { code: out.code } });
  };

  const noScope = d.eligibleProductIds.length + d.eligibleCategoryIds.length + d.eligibleCollectionIds.length === 0;

  return (
    <div>
      <PageHeader
        title={d.isNew ? "New discount" : d.code}
        description={
          existing ? (
            <span className="inline-flex items-center gap-2">
              <StatusBadge status={existing.active ? "active" : "inactive"} /> Used {existing.usageCount ?? 0}
              {existing.usageLimit != null && ` of ${existing.usageLimit}`} time(s)
            </span>
          ) : (
            "Final discounts are always validated on the server at checkout — the storefront can't decide the amount."
          )
        }
        actions={
          !readOnly && (
            <>
              {!d.isNew && (
                <ConfirmAction
                  title={`Delete ${d.code}?`}
                  description="Codes that have already been used can't be deleted — deactivate them instead."
                  confirmLabel="Delete"
                  destructive
                  onConfirm={async () => {
                    await del.mutateAsync({ code: d.code });
                    void navigate({ to: "/admin/promotions" });
                  }}
                  trigger={(open) => (
                    <Button variant="outline" onClick={open}>
                      <Trash2 /> Delete
                    </Button>
                  )}
                />
              )}
              <Button onClick={onSave} disabled={save.isPending}>
                {save.isPending ? <Spinner /> : <Save />} Save
              </Button>
            </>
          )
        }
      />
      {touched && Object.keys(errors).length > 0 && (
        <div role="alert" className="mb-4 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
          Please fix: {Object.values(errors).slice(0, 3).join(" · ")}
        </div>
      )}
      <fieldset disabled={readOnly} className="grid gap-5 lg:grid-cols-[1fr_340px]">
        <div className="min-w-0 space-y-5">
          <Section title="Discount">
            <div className="space-y-4">
              <FormGrid>
                <TextField
                  label="Code"
                  required
                  value={d.code}
                  disabled={!d.isNew}
                  maxLength={30}
                  error={errors["code"]}
                  hint={d.isNew ? "Customers type this at checkout. Can't be changed later." : "Codes are fixed after creation."}
                  onChange={(v) => set("code", v.toUpperCase().replace(/[^A-Z0-9_-]/g, ""))}
                />
                <TextField label="Internal description" required value={d.description} onChange={(v) => set("description", v)} maxLength={160} error={errors["description"]} />
              </FormGrid>
              <FormGrid cols={3}>
                <SelectField label="Type" value={d.type} onChange={(v) => set("type", v)} options={[{ value: "percent", label: "Percentage off" }, { value: "fixed", label: "Fixed amount off" }]} />
                {d.type === "percent" ? (
                  <NumberField label="Percentage" value={d.value} min={1} max={100} suffix="%" onChange={(v) => set("value", v ?? 1)} error={errors["value"]} />
                ) : (
                  <MoneyField label="Amount" value={d.value} onChange={(v) => set("value", v ?? 0)} error={errors["value"]} />
                )}
                <MoneyField label="Minimum order value" value={d.minOrderValue} onChange={(v) => set("minOrderValue", v ?? 0)} hint="Bag subtotal before delivery." />
              </FormGrid>
              <FormGrid>
                <SelectField
                  label="Kind"
                  value={d.kind}
                  onChange={(v) => setD((x) => ({ ...x, kind: v, bundleMinItems: v === "bundle" ? (x.bundleMinItems ?? 3) : null }))}
                  options={[{ value: "standard", label: "Standard" }, { value: "bundle", label: "Bundle (needs several eligible items)" }]}
                  hint={d.kind === "bundle" ? "Bundles apply when the bag holds at least the minimum number of different eligible items — this is how the routine builder's 10% bundle works when set to automatic." : undefined}
                />
                {d.kind === "bundle" && <NumberField label="Minimum different items" value={d.bundleMinItems} min={2} max={20} onChange={(v) => set("bundleMinItems", v ?? 2)} error={errors["bundleMinItems"]} />}
              </FormGrid>
            </div>
          </Section>

          <Section title="Eligibility" description={noScope ? "Applies to every product. Add products, categories or collections to limit it." : "Applies to items matching any of the selections below."}>
            <div className="space-y-5">
              <ProductPicker label="Eligible products" value={d.eligibleProductIds} onChange={(v) => set("eligibleProductIds", v)} max={200} />
              <CheckList
                label="Eligible categories"
                options={(cats.data ?? []).map((c) => ({ value: c.id, label: categoryLabel(c, cats.data ?? []) }))}
                value={d.eligibleCategoryIds}
                onChange={(v) => set("eligibleCategoryIds", v)}
                empty="No categories yet."
              />
              <CheckList
                label="Eligible collections"
                options={(cols.data ?? []).map((c) => ({ value: c.id, label: c.name }))}
                value={d.eligibleCollectionIds}
                onChange={(v) => set("eligibleCollectionIds", v)}
                empty="No collections yet."
              />
            </div>
          </Section>
        </div>

        <div className="space-y-5">
          <Section title="Availability">
            <div className="space-y-3">
              <SwitchField label="Active" checked={d.active} onChange={(v) => set("active", v)} />
              <SwitchField label="Apply automatically" description="No code needed — applied at checkout when the bag qualifies. Only one discount applies per order (the larger one)." checked={d.automatic} onChange={(v) => set("automatic", v)} />
              <DateTimeField label="Starts" value={d.startAt} onChange={(v) => set("startAt", v)} hint="Empty = immediately." />
              <DateTimeField label="Ends" value={d.endAt} onChange={(v) => set("endAt", v)} error={errors["endAt"]} hint="Empty = no end date." />
            </div>
          </Section>
          <Section title="Limits">
            <div className="space-y-3">
              <NumberField label="Total uses" nullable value={d.usageLimit} min={1} onChange={(v) => set("usageLimit", v)} />
              <NumberField label="Uses per customer" nullable value={d.perCustomerLimit} min={1} onChange={(v) => set("perCustomerLimit", v)} hint="Customers are identified by account or phone number." />
            </div>
          </Section>
          <Section title="Storefront">
            <div className="space-y-3">
              <SwitchField label="Advertise on storefront" description="Publishes the label, value and dates (never usage data) so the site can promote it." checked={d.showOnStorefront} onChange={(v) => set("showOnStorefront", v)} />
              {d.showOnStorefront && (
                <Field label="Public label">
                  {(id) => (
                    <input
                      id={id}
                      value={d.publicLabel ?? ""}
                      maxLength={80}
                      placeholder="e.g. 10% off your skincare routine"
                      onChange={(e) => set("publicLabel", e.target.value || null)}
                      className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                    />
                  )}
                </Field>
              )}
            </div>
          </Section>
        </div>
      </fieldset>
    </div>
  );
}
