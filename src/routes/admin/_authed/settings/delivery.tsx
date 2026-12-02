import { useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { Plus, Save, Trash2 } from "lucide-react";
import { publicSettingsInput, SRI_LANKA_DISTRICTS, type PublicSettings } from "@shared/schemas";
import { deliveryFeeFor } from "@shared/pricing";
import { formatLKR } from "@shared/text";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PageHeader, Section, Spinner, ErrorState, PageLoading } from "@/components/admin/page";
import { RequirePerm } from "@/components/admin/gate";
import { FormGrid, MoneyField, SwitchField, TextField } from "@/components/admin/fields";
import { useAuth } from "@/lib/auth";
import { usePublicSettings, useSavePublicSettings } from "@/components/admin/system/settings-data";

export const Route = createFileRoute("/admin/_authed/settings/delivery")({
  component: () => (
    <RequirePerm perm="settings.read">
      <DeliveryPage />
    </RequirePerm>
  ),
});

function DeliveryPage() {
  const pub = usePublicSettings();
  if (pub.isLoading) return <PageLoading />;
  if (pub.isError) return <ErrorState error={pub.error} onRetry={() => pub.refetch()} />;
  return <DeliveryForm key={String(pub.dataUpdatedAt)} initial={pub.settings!} exists={pub.exists} />;
}

const digits = (v: string) => (v.replace(/\D/g, "") === "" ? null : Math.min(10_000_000, Number(v.replace(/\D/g, ""))));

function DeliveryForm({ initial, exists }: { initial: PublicSettings; exists: boolean }) {
  const canManage = useAuth().can("settings.manage");
  const [s, setS] = useState(initial);
  const [cityRows, setCityRows] = useState(() => Object.entries(initial.delivery.cityFees).map(([city, fee]) => ({ city, fee })));
  const [errs, setErrs] = useState<string[]>([]);
  const save = useSavePublicSettings("Delivery settings saved");
  const d = s.delivery;
  const setD = (patch: Partial<PublicSettings["delivery"]>) => setS((x) => ({ ...x, delivery: { ...x.delivery, ...patch } }));
  const setDistrict = (name: string, fee: number | null) => {
    const next = { ...d.districtFees };
    if (fee == null) delete next[name];
    else next[name] = fee;
    setD({ districtFees: next });
  };
  const sample = 8900;

  return (
    <div>
      <PageHeader
        title="Delivery Settings"
        description="The storefront's free-delivery progress bar and delivery messaging read these values. At checkout the server recalculates the delivery fee from these settings — the customer's browser never decides it."
        actions={
          canManage && (
            <>
              {errs.length > 0 && <p className="text-sm text-destructive">{errs.join(" · ")}</p>}
              <Button
                disabled={save.isPending}
                onClick={() => {
                  const cityFees: Record<string, number> = {};
                  for (const r of cityRows) if (r.city.trim()) cityFees[r.city.trim()] = r.fee;
                  const next = { ...s, delivery: { ...s.delivery, cityFees } };
                  const r = publicSettingsInput.safeParse(next);
                  setErrs(r.success ? [] : r.error.issues.slice(0, 3).map((i) => `${i.path.join(".")}: ${i.message}`));
                  if (r.success) save.mutate(r.data);
                }}
              >
                {save.isPending ? <Spinner /> : <Save />} Save delivery settings
              </Button>
            </>
          )
        }
      />
      {!exists && <p className="mb-4 rounded-md bg-warning/10 p-3 text-sm text-warning">Settings haven't been saved yet — these are the storefront's current defaults (free over LKR 15,000, otherwise LKR 400).</p>}
      <fieldset disabled={!canManage} className="grid gap-5 lg:grid-cols-[1fr_320px]">
        <div className="min-w-0 space-y-5">
          <Section title="Islandwide delivery">
            <div className="space-y-4">
              <SwitchField label="Delivery available" description="Turning this off stops checkout from accepting new orders." checked={d.enabled} onChange={(v) => setD({ enabled: v })} />
              <FormGrid>
                <MoneyField label="Free delivery from" nullable value={d.freeThreshold} onChange={(v) => setD({ freeThreshold: v })} hint="Bag subtotal before discounts. Leave empty to never offer free delivery." />
                <MoneyField label="Default delivery charge" value={d.defaultFee} onChange={(v) => setD({ defaultFee: v ?? 0 })} hint="Used when no district or city charge applies." />
              </FormGrid>
              <TextField label="Estimated delivery message" value={d.estimatedMessage} onChange={(v) => setD({ estimatedMessage: v })} maxLength={200} placeholder="e.g. Islandwide delivery in 2–4 working days." />
            </div>
          </Section>
          <Section title="District charges" description="Leave blank to use the default charge. A city charge overrides its district.">
            <div className="grid gap-x-6 gap-y-2 sm:grid-cols-2 xl:grid-cols-3">
              {SRI_LANKA_DISTRICTS.map((name) => (
                <label key={name} className="flex items-center justify-between gap-3 text-sm">
                  <span>{name}</span>
                  <Input inputMode="numeric" className="h-8 w-28 text-right tabular" placeholder={String(d.defaultFee)} value={d.districtFees[name] ?? ""} onChange={(e) => setDistrict(name, digits(e.target.value))} aria-label={`${name} delivery charge`} />
                </label>
              ))}
            </div>
          </Section>
          <Section
            title="City charges"
            description="Optional overrides for specific cities (matched case-insensitively against the city the customer types)."
            actions={canManage && <Button size="sm" variant="outline" onClick={() => setCityRows((r) => [...r, { city: "", fee: d.defaultFee }])}><Plus /> Add city</Button>}
          >
            {cityRows.length === 0 ? (
              <p className="text-sm text-muted-foreground">No city overrides.</p>
            ) : (
              <div className="space-y-2">
                {cityRows.map((r, i) => (
                  <div key={i} className="flex items-center gap-2">
                    <Input value={r.city} placeholder="City" maxLength={60} aria-label="City" onChange={(e) => setCityRows((rows) => rows.map((x, j) => (j === i ? { ...x, city: e.target.value } : x)))} />
                    <Input inputMode="numeric" className="w-32 text-right tabular" value={r.fee} aria-label="Charge" onChange={(e) => setCityRows((rows) => rows.map((x, j) => (j === i ? { ...x, fee: digits(e.target.value) ?? 0 } : x)))} />
                    <Button variant="ghost" size="icon" aria-label="Remove city" onClick={() => setCityRows((rows) => rows.filter((_, j) => j !== i))}><Trash2 /></Button>
                  </div>
                ))}
              </div>
            )}
          </Section>
        </div>
        <Section title="Preview" description={`What a ${formatLKR(sample)} bag would pay:`} className="h-fit">
          <ul className="space-y-1.5 text-sm">
            {["Colombo", "Kandy", "Jaffna"].map((district) => (
              <li key={district} className="flex justify-between">
                <span>{district}</span>
                <span className="tabular">{d.enabled ? formatLKR(deliveryFeeFor(d, sample, { district })) : "Unavailable"}</span>
              </li>
            ))}
            {d.freeThreshold != null && (
              <li className="flex justify-between border-t pt-1.5 text-muted-foreground">
                <span>Bag of {formatLKR(d.freeThreshold)}+</span>
                <span>Free</span>
              </li>
            )}
          </ul>
        </Section>
      </fieldset>
    </div>
  );
}
