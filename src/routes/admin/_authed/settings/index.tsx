import { useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowDown, ArrowUp, Plus, Save, Trash2, Truck } from "lucide-react";
import { publicSettingsInput, privateSettingsInput, type PrivateSettings, type PublicSettings } from "@shared/schemas";
import { COURIER_FIELDS, type CourierField, type CourierTemplate } from "@shared/courier";
import { slugify } from "@shared/text";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PageHeader, Section, Spinner, ErrorState, PageLoading } from "@/components/admin/page";
import { RequirePerm } from "@/components/admin/gate";
import { Field, FormGrid, NumberField, SwitchField, TagInput, TextField } from "@/components/admin/fields";
import { ImageField } from "@/components/admin/media-picker";
import { ConfirmAction } from "@/components/admin/confirm";
import { useAdminAction } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { usePrivateSettings, usePublicSettings, useSavePublicSettings } from "@/components/admin/system/settings-data";

export const Route = createFileRoute("/admin/_authed/settings/")({
  component: () => (
    <RequirePerm perm="settings.read">
      <SettingsPage />
    </RequirePerm>
  ),
});

function issues(r: { success: boolean; error?: { issues: { path: PropertyKey[]; message: string }[] } }) {
  return r.success ? [] : (r.error?.issues ?? []).slice(0, 3).map((i) => `${i.path.join(".")}: ${i.message}`);
}

function SettingsPage() {
  const pub = usePublicSettings();
  const priv = usePrivateSettings();
  if (pub.isLoading || priv.isLoading) return <PageLoading />;
  if (pub.isError) return <ErrorState error={pub.error} onRetry={() => pub.refetch()} />;
  if (priv.isError) return <ErrorState error={priv.error} onRetry={() => priv.refetch()} />;
  return (
    <div>
      <PageHeader
        title="Business Settings"
        description={
          <>
            Business details, checkout options and courier export templates. Delivery fees live in{" "}
            <Link to="/admin/settings/delivery" className="underline">
              Delivery Settings
            </Link>
            .
          </>
        }
      />
      {!pub.exists && <p className="mb-4 rounded-md bg-warning/10 p-3 text-sm text-warning">Settings haven't been saved yet — the values below are the current storefront defaults.</p>}
      <div className="space-y-6">
        <PublicForm key={String(pub.dataUpdatedAt)} initial={pub.settings!} />
        <PrivateForm key={String(priv.dataUpdatedAt)} initial={priv.settings!} />
      </div>
    </div>
  );
}

function PublicForm({ initial }: { initial: PublicSettings }) {
  const canManage = useAuth().can("settings.manage");
  const [s, setS] = useState(initial);
  const [errs, setErrs] = useState<string[]>([]);
  const save = useSavePublicSettings("Business settings saved");
  const b = s.business;
  const setB = (patch: Partial<PublicSettings["business"]>) => setS((x) => ({ ...x, business: { ...x.business, ...patch } }));
  const setC = (patch: Partial<PublicSettings["checkout"]>) => setS((x) => ({ ...x, checkout: { ...x.checkout, ...patch } }));
  return (
    <fieldset disabled={!canManage} className="space-y-5">
      <Section title="General" description="Shown on the storefront (footer, contact page, order messages).">
        <div className="grid gap-5 lg:grid-cols-[1fr_280px]">
          <div className="space-y-4">
            <FormGrid>
              <TextField label="Business name" required value={b.name} onChange={(v) => setB({ name: v })} maxLength={80} />
              <TextField label="Contact email" type="email" value={b.email} onChange={(v) => setB({ email: v })} maxLength={200} />
              <TextField label="Contact number" value={b.phone} onChange={(v) => setB({ phone: v })} maxLength={30} placeholder="e.g. 077 123 4567" />
              <TextField label="WhatsApp number" value={b.whatsapp} onChange={(v) => setB({ whatsapp: v.replace(/\D/g, "") })} maxLength={20} placeholder="94771234567" hint="Digits only, with country code. Used for wa.me links." />
            </FormGrid>
            <TextField label="Business address" value={b.address} onChange={(v) => setB({ address: v })} multiline rows={2} maxLength={300} />
            <FormGrid cols={3}>
              <TextField label="Instagram URL" value={b.social.instagram} onChange={(v) => setB({ social: { ...b.social, instagram: v } })} placeholder="https://instagram.com/…" />
              <TextField label="Facebook URL" value={b.social.facebook} onChange={(v) => setB({ social: { ...b.social, facebook: v } })} placeholder="https://facebook.com/…" />
              <TextField label="TikTok URL" value={b.social.tiktok} onChange={(v) => setB({ social: { ...b.social, tiktok: v } })} placeholder="https://tiktok.com/@…" />
            </FormGrid>
          </div>
          <ImageField label="Logo" value={b.logo} onChange={(v) => setB({ logo: v })} folder="brand" entityId="logo" aspect="aspect-[3/2]" />
        </div>
      </Section>
      <Section title="Currency" description="Prices are stored in whole Sri Lankan Rupees. The data model carries a currency code so more currencies can be added later — no automatic conversion is applied.">
        <FormGrid>
          <Field label="Currency">{(id) => <Input id={id} value="LKR — Sri Lankan Rupee" disabled />}</Field>
          <TextField label="Display symbol" value={s.currency.symbol} onChange={(v) => setS((x) => ({ ...x, currency: { ...x.currency, symbol: v } }))} maxLength={8} />
        </FormGrid>
      </Section>
      <Section title="Checkout" description="Checkout rules are enforced by the server when an order is placed.">
        <div className="space-y-3">
          <SwitchField label="Cash on Delivery available" description="Currently the only payment method. Turning it off stops new orders." checked={s.checkout.codEnabled} onChange={(v) => setC({ codEnabled: v })} />
          <SwitchField label="Require email address" checked={s.checkout.requireEmail} onChange={(v) => setC({ requireEmail: v })} />
          <SwitchField label="Require district" description="Needed if you charge by district." checked={s.checkout.requireDistrict} onChange={(v) => setC({ requireDistrict: v })} />
          <NumberField label="Maximum quantity per item" hint="The most units of one product a customer can order at once." value={s.checkout.maxQtyPerItem} min={1} max={100} onChange={(v) => setC({ maxQtyPerItem: Math.min(100, Math.max(1, v ?? 1)) })} />
          <TextField label="Delivery instructions shown at checkout" value={s.checkout.instructions} onChange={(v) => setC({ instructions: v })} multiline rows={2} maxLength={500} />
          <TextField label="Order confirmation message" value={s.checkout.successMessage} onChange={(v) => setC({ successMessage: v })} multiline rows={2} maxLength={500} />
        </div>
      </Section>
      {canManage && (
        <div className="flex items-center justify-end gap-3">
          {errs.length > 0 && <p className="text-sm text-destructive">{errs.join(" · ")}</p>}
          <Button
            disabled={save.isPending}
            onClick={() => {
              const r = publicSettingsInput.safeParse(s);
              setErrs(issues(r));
              if (r.success) save.mutate(r.data);
            }}
          >
            {save.isPending ? <Spinner /> : <Save />} Save business settings
          </Button>
        </div>
      )}
    </fieldset>
  );
}

const FIELD_OPTIONS = Object.entries(COURIER_FIELDS) as [CourierField, string][];

function PrivateForm({ initial }: { initial: PrivateSettings }) {
  const canManage = useAuth().can("settings.manage");
  const [s, setS] = useState(initial);
  const [errs, setErrs] = useState<string[]>([]);
  const save = useAdminAction<PrivateSettings>("settings.savePrivate", { success: "Courier templates saved", invalidate: [["doc", "settings/private"]] });
  const setT = (i: number, t: CourierTemplate) => setS((x) => ({ ...x, couriers: x.couriers.map((c, j) => (j === i ? t : c)) }));
  return (
    <fieldset disabled={!canManage} className="space-y-5">
      <Section
        title="Courier export templates"
        description="Column layouts for the CSV files exported from Orders. Confirm each courier's current bulk-upload format with them. No live courier API is connected."
        actions={
          canManage && (
            <Button size="sm" variant="outline" disabled={s.couriers.length >= 10} onClick={() => setS((x) => ({ ...x, couriers: [...x.couriers, { id: `courier-${x.couriers.length + 1}`, name: "New courier", columns: [{ header: "Order No", field: "orderNumber" }] }] }))}>
              <Plus /> Add courier
            </Button>
          )
        }
      >
        <div className="space-y-5">
          {s.couriers.map((t, i) => (
            <div key={i} className="rounded-md border p-4">
              <div className="mb-3 flex flex-wrap items-end gap-3">
                <TextField label="Courier name" value={t.name} onChange={(v) => setT(i, { ...t, name: v })} maxLength={40} className="w-48" />
                <TextField label="Template id" value={t.id} onChange={(v) => setT(i, { ...t, id: slugify(v) })} maxLength={40} className="w-48" />
                <span className="flex items-center gap-1 pb-2 text-xs text-muted-foreground"><Truck className="size-3.5" /> {t.columns.length} columns</span>
                {canManage && (
                  <ConfirmAction
                    title={`Remove the ${t.name} template?`}
                    confirmLabel="Remove"
                    destructive
                    onConfirm={() => setS((x) => ({ ...x, couriers: x.couriers.filter((_, j) => j !== i) }))}
                    trigger={(open) => <Button size="sm" variant="ghost" className="ml-auto text-destructive" onClick={open}><Trash2 /> Remove</Button>}
                  />
                )}
              </div>
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-muted-foreground">
                  <tr><th className="pb-1 font-medium">Column header</th><th className="pb-1 font-medium">Order field</th><th /></tr>
                </thead>
                <tbody>
                  {t.columns.map((c, k) => (
                    <tr key={k}>
                      <td className="py-1 pr-2">
                        <Input value={c.header} maxLength={60} aria-label="Column header" onChange={(e) => setT(i, { ...t, columns: t.columns.map((x, m) => (m === k ? { ...x, header: e.target.value } : x)) })} />
                      </td>
                      <td className="py-1 pr-2">
                        <select aria-label="Order field" value={c.field} onChange={(e) => setT(i, { ...t, columns: t.columns.map((x, m) => (m === k ? { ...x, field: e.target.value as CourierField } : x)) })} className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm">
                          {FIELD_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                        </select>
                      </td>
                      <td className="whitespace-nowrap py-1">
                        <Button type="button" variant="ghost" size="icon" className="size-8" aria-label="Move up" disabled={k === 0} onClick={() => { const cols = [...t.columns]; [cols[k - 1], cols[k]] = [cols[k]!, cols[k - 1]!]; setT(i, { ...t, columns: cols }); }}><ArrowUp /></Button>
                        <Button type="button" variant="ghost" size="icon" className="size-8" aria-label="Move down" disabled={k === t.columns.length - 1} onClick={() => { const cols = [...t.columns]; [cols[k + 1], cols[k]] = [cols[k]!, cols[k + 1]!]; setT(i, { ...t, columns: cols }); }}><ArrowDown /></Button>
                        <Button type="button" variant="ghost" size="icon" className="size-8" aria-label="Remove column" disabled={t.columns.length <= 1} onClick={() => setT(i, { ...t, columns: t.columns.filter((_, m) => m !== k) })}><Trash2 /></Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {canManage && (
                <Button size="sm" variant="outline" className="mt-2" disabled={t.columns.length >= 40} onClick={() => setT(i, { ...t, columns: [...t.columns, { header: "", field: "blank" }] })}>
                  <Plus /> Add column
                </Button>
              )}
            </div>
          ))}
        </div>
      </Section>
      <Section title="Notifications" description="Staff email addresses for operational notifications (requires an email provider to be connected).">
        <TagInput label="Notification emails" value={s.notificationEmails} onChange={(v) => setS((x) => ({ ...x, notificationEmails: v.map((e) => e.toLowerCase()) }))} max={10} placeholder="name@example.com" />
      </Section>
      {canManage && (
        <div className="flex items-center justify-end gap-3">
          {errs.length > 0 && <p className="text-sm text-destructive">{errs.join(" · ")}</p>}
          <Button
            disabled={save.isPending}
            onClick={() => {
              const ids = s.couriers.map((c) => c.id);
              if (new Set(ids).size !== ids.length) return setErrs(["Each courier template needs a unique id."]);
              const r = privateSettingsInput.safeParse(s);
              setErrs(issues(r));
              if (r.success) save.mutate(r.data);
            }}
          >
            {save.isPending ? <Spinner /> : <Save />} Save templates & notifications
          </Button>
        </div>
      )}
    </fieldset>
  );
}
