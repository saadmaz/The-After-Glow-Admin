import { useState } from "react";
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Plus, Trash2 } from "lucide-react";
import { homepageContent, HOME_SECTION_TYPES, VIRTUAL_COLLECTION_IDS, type HeroSlide, type HomeSection, type HomepageContent } from "@shared/schemas";
import { formatLKR } from "@shared/text";
import { effectivePrice } from "@shared/pricing";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { FormGrid, SelectField, TextField } from "@/components/admin/fields";
import { ImageField } from "@/components/admin/media-picker";
import { ProductPicker, useProductOptions } from "@/components/admin/product-picker";
import { EmptyState, ErrorState, PageLoading, Section } from "@/components/admin/page";
import { StatusBadge } from "@/components/admin/status-badge";
import { useAuth } from "@/lib/auth";
import { useCollections } from "@/lib/catalog";
import { ContentActions, CtaField, IssuesBanner, PreviewFrame, issuesOf, moveItem, newId, useContentEditor } from "./shared";

export const SECTION_LABELS: Record<(typeof HOME_SECTION_TYPES)[number], string> = {
  categories: "Shop by Category",
  bestsellers: "Bestsellers",
  skincare_editorial: "Skincare teaser",
  fragrance_campaign: "Fragrance Campaign",
  brand_story: "Brand Story",
  reviews: "Customer Reviews",
  journal: "Journal",
  newsletter: "Newsletter",
  collection: "Collection",
  custom: "Custom section",
};

const SECTION_HELP: Partial<Record<HomeSection["type"], string>> = {
  categories:
    "Shows active top-level categories in their display order, with each category's name and description. Each shows as a tall card on its category image, four across on desktop.",
  bestsellers:
    "Big product cards in a slider, with category filter chips and a 'Shop all' link to the full list. Leave Products empty to show products marked Bestseller, by best-seller rank (up to 12); products picked here show in the order picked instead. Three cards show beside the image tile on desktop, so add at least four to give shoppers something to swipe to. The Image is the tile before the cards (with 'loved on repeat' over it); leave it empty to keep the built-in photo.",
  skincare_editorial:
    "A teaser block (image, text, button). The filterable skincare grid has its own page, so point the button at /skincare.",
  reviews: "Shows approved customer reviews only.",
  journal: "Shows the latest published journal articles.",
  newsletter: "Sign-up form. Subscribers must opt in; nobody is added automatically.",
  collection:
    "Shows products from the chosen collection. The automatic ones are filled from product flags. Shown as big product cards in a slider, like best sellers (up to 12). The automatic ones get a 'Shop all' link to the full list in the shop.",
};

/** The storefront only renders a section image for these types (for best sellers, the tile before the cards). */
const IMAGE_TYPES: HomeSection["type"][] = ["bestsellers", "skincare_editorial", "fragrance_campaign", "brand_story", "custom"];
/** Field hints for section images whose use differs from the editorial block's. */
const IMAGE_HINT: Partial<Record<HomeSection["type"], string>> = {
  bestsellers:
    "The tile before the cards, with 'loved on repeat' in white over a dark fade at the bottom. Portrait, at least 800 × 1000 px, subject in the upper half. Empty keeps the built-in photo.",
};
/** Title for a newly added section, where it differs from the type's label. */
const NEW_SECTION_TITLE: Partial<Record<HomeSection["type"], string>> = { custom: "", skincare_editorial: "Skincare", bestsellers: "Best sellers" };

/** Collections the storefront fills from product flags, without a collection document. */
const VIRTUAL_COLLECTION_LABELS: Record<(typeof VIRTUAL_COLLECTION_IDS)[number], string> = {
  new: "New arrivals (automatic)",
  bestsellers: "Best sellers (automatic)",
  offers: "Offers (automatic)",
};
const isVirtualCollection = (id: string | null) => id != null && (VIRTUAL_COLLECTION_IDS as readonly string[]).includes(id);

function section(type: HomeSection["type"], heading: string, text = "", eyebrow = ""): HomeSection {
  return { id: newId(type.slice(0, 4)), type, enabled: true, eyebrow, heading, text, productIds: [], collectionId: null, image: null, cta: null };
}

export function newSlide(): HeroSlide {
  return { id: newId("hero"), heading: "", text: "", desktopImage: null, mobileImage: null, primaryCta: { label: "Shop now", href: "/shop" }, secondaryCta: null, background: "light-gradient", enabled: true };
}

/**
 * The first draft: the storefront's own default (DEFAULT_HOMEPAGE in ../website/src/lib/content.ts), which it
 * shows until a homepage is published. Keep the two in step. The hero button's #new anchor exists only while
 * the "Just landed" collection section is on the page.
 */
export function defaultHomepage(): HomepageContent {
  return {
    hero: [
      {
        ...newSlide(),
        heading: "Glow from everywhere.",
        text: "Skincare, makeup and perfume from Korea, Japan and France. Checked for authenticity, delivered to you.",
        primaryCta: { label: "Shop new arrivals", href: "#new" },
        secondaryCta: null,
        background: "light-gradient",
      },
    ],
    sections: [
      section("bestsellers", "Best sellers", "", "everyone is talking about"),
      section("categories", "Shop by category", "", "find your ritual"),
      { ...section("collection", "Just landed", "", "fresh off the plane"), collectionId: "new" },
    ],
  };
}

function HeroEditor({ slides, onChange }: { slides: HeroSlide[]; onChange: (s: HeroSlide[]) => void }) {
  const upd = (i: number, patch: Partial<HeroSlide>) => onChange(slides.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  return (
    <Section
      title="Hero campaign"
      description="The large banner at the top of the homepage. With several enabled slides the storefront rotates them in this order."
      actions={<Button type="button" size="sm" variant="outline" disabled={slides.length >= 5} onClick={() => onChange([...slides, newSlide()])}><Plus /> Add slide</Button>}
    >
      {slides.length === 0 ? (
        <EmptyState title="No hero slides" description="Add a slide so the homepage has a hero banner." />
      ) : (
        <div className="space-y-4">
          {slides.map((s, i) => (
            <div key={s.id} className="rounded-md border p-4">
              <div className="mb-3 flex items-center gap-2">
                <span className="text-sm font-semibold">Slide {i + 1}</span>
                {!s.enabled && <StatusBadge status="inactive" label="Hidden" />}
                <div className="ml-auto flex items-center gap-1">
                  <span className="text-xs text-muted-foreground">Show</span>
                  <Switch checked={s.enabled} onCheckedChange={(v) => upd(i, { enabled: v })} aria-label={`Show slide ${i + 1}`} />
                  <Button type="button" variant="ghost" size="icon" aria-label="Move up" disabled={i === 0} onClick={() => onChange(moveItem(slides, i, -1))}><ArrowUp /></Button>
                  <Button type="button" variant="ghost" size="icon" aria-label="Move down" disabled={i === slides.length - 1} onClick={() => onChange(moveItem(slides, i, 1))}><ArrowDown /></Button>
                  <Button type="button" variant="ghost" size="icon" aria-label="Remove slide" onClick={() => onChange(slides.filter((_, j) => j !== i))}><Trash2 /></Button>
                </div>
              </div>
              <div className="grid gap-4 lg:grid-cols-2">
                <div className="space-y-3">
                  <TextField label="Heading" required value={s.heading} maxLength={120} onChange={(v) => upd(i, { heading: v })} error={!s.heading.trim() ? "Required" : null} />
                  <TextField label="Supporting text" value={s.text} maxLength={300} multiline rows={3} onChange={(v) => upd(i, { text: v })} />
                  <SelectField
                    label="Background treatment"
                    value={s.background}
                    onChange={(v) => upd(i, { background: v })}
                    options={[
                      { value: "light-gradient", label: "Light fade (dark text)" },
                      { value: "dark-gradient", label: "Dark fade (light text)" },
                      { value: "none", label: "No overlay" },
                    ]}
                  />
                  <CtaField label="Primary button" value={s.primaryCta} onChange={(v) => upd(i, { primaryCta: v })} />
                  <CtaField label="Secondary button" value={s.secondaryCta} onChange={(v) => upd(i, { secondaryCta: v })} />
                </div>
                <div className="grid gap-3 sm:grid-cols-[2fr_1fr]">
                  <ImageField label="Desktop image" value={s.desktopImage} onChange={(v) => upd(i, { desktopImage: v })} folder="homepage" entityId="hero" hint="Landscape, at least 2000 px wide." />
                  <ImageField label="Mobile image" value={s.mobileImage} onChange={(v) => upd(i, { mobileImage: v })} folder="homepage" entityId="hero" aspect="aspect-[3/4]" hint="Portrait. Falls back to desktop image." />
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </Section>
  );
}

function SectionCard({ s, i, count, onChange, onMove, onRemove }: { s: HomeSection; i: number; count: number; onChange: (patch: Partial<HomeSection>) => void; onMove: (d: -1 | 1) => void; onRemove: () => void }) {
  const [open, setOpen] = useState(false);
  const collections = useCollections();
  const showProducts = ["bestsellers", "skincare_editorial", "fragrance_campaign", "custom"].includes(s.type);
  const showImage = IMAGE_TYPES.includes(s.type);
  return (
    <li className="rounded-md border bg-card">
      <div className="flex items-center gap-2 px-3 py-2">
        <button type="button" className="flex min-w-0 flex-1 items-center gap-2 text-left" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
          {open ? <ChevronDown className="size-4 shrink-0" /> : <ChevronRight className="size-4 shrink-0" />}
          <span className="w-6 text-xs tabular text-muted-foreground">{i + 1}.</span>
          <span className="truncate text-sm font-medium">{s.heading || SECTION_LABELS[s.type]}</span>
          <span className="hidden text-xs text-muted-foreground sm:inline">· {SECTION_LABELS[s.type]}</span>
          {!s.enabled && <StatusBadge status="inactive" label="Hidden" />}
        </button>
        <Switch checked={s.enabled} onCheckedChange={(v) => onChange({ enabled: v })} aria-label={`Show ${SECTION_LABELS[s.type]}`} />
        <Button type="button" variant="ghost" size="icon" aria-label="Move up" disabled={i === 0} onClick={() => onMove(-1)}><ArrowUp /></Button>
        <Button type="button" variant="ghost" size="icon" aria-label="Move down" disabled={i === count - 1} onClick={() => onMove(1)}><ArrowDown /></Button>
        <Button type="button" variant="ghost" size="icon" aria-label="Remove section" onClick={onRemove}><Trash2 /></Button>
      </div>
      {open && (
        <div className="space-y-4 border-t p-4">
          {SECTION_HELP[s.type] && <p className="text-xs text-muted-foreground">{SECTION_HELP[s.type]}</p>}
          <FormGrid>
            <TextField label="Script line (above the title)" value={s.eyebrow} maxLength={60} onChange={(v) => onChange({ eyebrow: v })} placeholder="e.g. made for your skin" hint="Shown in handwritten script." />
            <TextField label="Title" value={s.heading} maxLength={120} onChange={(v) => onChange({ heading: v })} />
          </FormGrid>
          <TextField label="Subline" value={s.text} maxLength={600} multiline rows={3} onChange={(v) => onChange({ text: v })} hint="A short muted line under the title." />
          {s.type === "collection" && (
            <SelectField
              label="Collection"
              value={s.collectionId ?? ""}
              onChange={(v) => onChange({ collectionId: v })}
              placeholder={collections.isLoading ? "Loading…" : "Choose a collection"}
              options={[
                ...VIRTUAL_COLLECTION_IDS.map((id) => ({ value: id, label: VIRTUAL_COLLECTION_LABELS[id] })),
                ...(collections.data ?? [])
                  .filter((c) => !isVirtualCollection(c.id))
                  .map((c) => ({ value: c.id, label: `${c.name}${c.status !== "published" ? ` (${c.status})` : ""}` })),
              ]}
              hint="Automatic collections follow product flags. Other collections show only when published."
            />
          )}
          {showProducts && <ProductPicker label="Products" value={s.productIds} onChange={(ids) => onChange({ productIds: ids })} max={12} hint="Only published products appear on the storefront." />}
          <div className="grid gap-4 lg:grid-cols-2">
            {showImage && <ImageField label={s.type === "bestsellers" ? "Tile image" : "Image"} value={s.image} onChange={(v) => onChange({ image: v })} folder="homepage" entityId={s.id} aspect={s.type === "bestsellers" ? "aspect-[3/4]" : undefined} hint={IMAGE_HINT[s.type]} />}
            <CtaField label="Button" value={s.cta} onChange={(v) => onChange({ cta: v })} />
          </div>
        </div>
      )}
    </li>
  );
}

function SectionsEditor({ sections, onChange }: { sections: HomeSection[]; onChange: (s: HomeSection[]) => void }) {
  const present = new Set(sections.map((s) => s.type));
  const addable = HOME_SECTION_TYPES.filter((t) => t === "custom" || t === "collection" || !present.has(t));
  return (
    <Section
      title="Homepage sections"
      description="Turn sections on or off and set their order. Changes stay in the draft until you publish."
      actions={
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" size="sm" variant="outline" disabled={sections.length >= 15}><Plus /> Add section</Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {addable.map((t) => (
              <DropdownMenuItem key={t} onClick={() => onChange([...sections, section(t, NEW_SECTION_TITLE[t] ?? SECTION_LABELS[t])])}>{SECTION_LABELS[t]}</DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      }
    >
      {sections.length === 0 ? (
        <EmptyState title="No sections" description="Add sections to build the homepage." />
      ) : (
        <ol className="space-y-2">
          {sections.map((s, i) => (
            <SectionCard
              key={s.id}
              s={s}
              i={i}
              count={sections.length}
              onChange={(patch) => onChange(sections.map((x, j) => (j === i ? { ...x, ...patch } : x)))}
              onMove={(d) => onChange(moveItem(sections, i, d))}
              onRemove={() => onChange(sections.filter((_, j) => j !== i))}
            />
          ))}
        </ol>
      )}
    </Section>
  );
}

function HomepagePreview({ data, open, onOpenChange }: { data: HomepageContent; open: boolean; onOpenChange: (o: boolean) => void }) {
  const products = useProductOptions(open);
  const collections = useCollections();
  const byId = new Map((products.data ?? []).map((p) => [p.id, p]));
  const hero = data.hero.find((h) => h.enabled);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-5xl">
        <DialogHeader>
          <DialogTitle>Homepage preview</DialogTitle>
        </DialogHeader>
        <PreviewFrame>
          {hero ? (
            <div className="relative h-80 overflow-hidden">
              {hero.desktopImage ? <img src={hero.desktopImage.url} alt={hero.desktopImage.alt} className="absolute inset-0 h-full w-full object-cover" /> : <div className="absolute inset-0 bg-alice" />}
              <div className={hero.background === "dark-gradient" ? "absolute inset-0 bg-gradient-to-r from-black/70 to-transparent" : hero.background === "light-gradient" ? "absolute inset-0 bg-gradient-to-r from-white/85 to-transparent" : ""} />
              <div className={`relative flex h-full max-w-lg flex-col justify-center px-10 ${hero.background === "dark-gradient" ? "text-white" : ""}`}>
                <h2 className="font-serif text-5xl leading-tight">{hero.heading}</h2>
                {hero.text && <p className="mt-3 text-sm opacity-80">{hero.text}</p>}
                <div className="mt-5 flex gap-2">
                  {hero.primaryCta && <span className="bg-primary px-5 py-2.5 text-[11px] tracking-[0.2em] text-white">{hero.primaryCta.label.toUpperCase()}</span>}
                  {hero.secondaryCta && <span className="border border-current px-5 py-2.5 text-[11px] tracking-[0.2em]">{hero.secondaryCta.label.toUpperCase()}</span>}
                </div>
              </div>
            </div>
          ) : (
            <p className="p-6 text-sm text-muted-foreground">No enabled hero slide.</p>
          )}
          {data.sections.filter((s) => s.enabled).map((s) => {
            const items = s.type === "collection" ? (isVirtualCollection(s.collectionId) ? [] : (collections.data?.find((c) => c.id === s.collectionId)?.productIds ?? [])) : s.productIds;
            return (
              <section key={s.id} className="border-t px-10 py-10">
                {s.eyebrow && <p className="eyebrow text-primary">{s.eyebrow}</p>}
                <h3 className="mt-1 font-serif text-3xl">{s.heading || SECTION_LABELS[s.type]}</h3>
                {s.text && <p className="mt-2 max-w-2xl text-sm text-muted-foreground">{s.text}</p>}
                <div className="mt-5 flex gap-6">
                  {s.image && IMAGE_TYPES.includes(s.type) && <img src={s.image.url} alt={s.image.alt} className="h-48 w-72 object-cover" />}
                  {items.length > 0 ? (
                    <div className="grid flex-1 grid-cols-4 gap-3">
                      {items.slice(0, 8).map((id) => {
                        const p = byId.get(id);
                        return (
                          <div key={id} className="relative aspect-[6/7] overflow-hidden rounded-md border bg-white text-xs">
                            {p?.images?.[0] && <img src={p.images[0].url} alt="" className="absolute inset-0 h-full w-full object-contain p-6" />}
                            {s.type === "bestsellers" && p?.categoryName && <p className="absolute left-2.5 top-1.5 truncate text-2xl font-bold lowercase leading-tight">{p.categoryName}</p>}
                            <div className="absolute inset-x-2.5 bottom-2 flex items-baseline justify-between gap-2">
                              <p className="min-w-0 truncate font-bold uppercase">{p?.name ?? id}</p>
                              {p && <p className="shrink-0 tabular">{formatLKR(effectivePrice(p.price, p.salePrice))}</p>}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    !(s.image && IMAGE_TYPES.includes(s.type)) && <p className="text-xs italic text-muted-foreground">[{SECTION_LABELS[s.type]}: content filled automatically on the storefront]</p>
                  )}
                </div>
                {s.cta && <span className="mt-5 inline-block border-b border-primary text-xs tracking-[0.18em] text-primary">{s.cta.label.toUpperCase()}</span>}
              </section>
            );
          })}
        </PreviewFrame>
      </DialogContent>
    </Dialog>
  );
}

export function HomepageEditor() {
  const ed = useContentEditor<HomepageContent>("homepage", defaultHomepage);
  const [preview, setPreview] = useState(false);
  const readOnly = !useAuth().can("content.write");
  if (ed.loading || (!ed.data && !ed.error)) return <PageLoading />;
  if (ed.error && !ed.data) return <ErrorState error={ed.error} onRetry={() => { void ed.draft.refetch(); void ed.published.refetch(); }} />;
  const data = ed.data!;
  const issues = issuesOf(homepageContent, data);
  return (
    <div className="space-y-5">
      <ContentActions contentKey="homepage" data={data} dirty={ed.dirty} draft={ed.draft.data} published={ed.published.data} issues={issues} onPreview={() => setPreview(true)} />
      {ed.dirty && <IssuesBanner issues={issues} />}
      <fieldset disabled={readOnly} className="space-y-5">
        <HeroEditor slides={data.hero} onChange={(hero) => ed.setData({ ...data, hero })} />
        <SectionsEditor sections={data.sections} onChange={(sections) => ed.setData({ ...data, sections })} />
      </fieldset>
      <HomepagePreview data={data} open={preview} onOpenChange={setPreview} />
    </div>
  );
}
