import { ArrowDown, ArrowUp, CornerDownRight, Plus, Trash2 } from "lucide-react";
import { navigationContent, type NavigationContent } from "@shared/schemas";
import { isSafeHref } from "@shared/urls";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { EmptyState, ErrorState, PageLoading, Section } from "@/components/admin/page";
import { useAuth } from "@/lib/auth";
import { ContentActions, IssuesBanner, issuesOf, moveItem, newId, useContentEditor } from "./shared";

type Item = NavigationContent["items"][number];

/** Mirrors the storefront's current header so the first draft matches what customers see today. */
export function defaultNavigation(): NavigationContent {
  const items: [string, string, boolean][] = [
    ["Shop", "/shop", true],
    ["Skincare", "/shop?category=Skincare", false],
    ["Fragrance", "/shop?category=Fragrance", false],
    ["Body Care", "/shop?category=Body%20Care", false],
    ["Our Story", "/our-story", false],
    ["Journal", "/journal", false],
  ];
  return { items: items.map(([label, href, megaMenu], i) => ({ id: newId("nav"), label, href, parentId: null, order: i, active: true, megaMenu })) };
}

export function NavigationEditor() {
  const ed = useContentEditor<NavigationContent>("navigation", defaultNavigation);
  const readOnly = !useAuth().can("content.write");
  if (ed.loading || (!ed.data && !ed.error)) return <PageLoading />;
  if (ed.error && !ed.data) return <ErrorState error={ed.error} onRetry={() => void ed.draft.refetch()} />;
  const items = ed.data!.items;
  // Order is the list position; normalise before saving.
  const data: NavigationContent = { items: items.map((it, i) => ({ ...it, order: i })) };
  const issues = issuesOf(navigationContent, data);
  const setItems = (next: Item[]) => ed.setData({ items: next });
  const upd = (i: number, patch: Partial<Item>) => setItems(items.map((it, j) => (j === i ? { ...it, ...patch } : it)));
  const topLevel = items.filter((it) => !it.parentId);
  return (
    <div className="space-y-4">
      <ContentActions contentKey="navigation" data={data} dirty={ed.dirty} draft={ed.draft.data} published={ed.published.data} issues={issues} />
      {ed.dirty && <IssuesBanner issues={issues} />}
      <Section
        title="Main navigation"
        description="Links in the storefront header. Child items appear under their parent; “Mega menu” shows the category panel on hover. Only site paths and https:// links are allowed."
        actions={<Button size="sm" variant="outline" disabled={readOnly || items.length >= 60} onClick={() => setItems([...items, { id: newId("nav"), label: "", href: "/", parentId: null, order: items.length, active: true, megaMenu: false }])}><Plus /> Add link</Button>}
      >
        {items.length === 0 ? (
          <EmptyState title="No navigation links" />
        ) : (
          <fieldset disabled={readOnly}>
            <div className="hidden grid-cols-[1fr_1.4fr_1fr_auto_auto_auto] gap-2 px-1 pb-1 text-xs text-muted-foreground md:grid">
              <span>Label</span><span>Link</span><span>Parent</span><span>Active</span><span>Mega</span><span />
            </div>
            <ul className="space-y-2">
              {items.map((it, i) => {
                const badHref = !!it.href && !isSafeHref(it.href);
                return (
                  <li key={it.id} className="grid items-center gap-2 rounded-md border p-2 md:grid-cols-[1fr_1.4fr_1fr_auto_auto_auto] md:border-0 md:p-0">
                    <div className="flex items-center gap-1">
                      {it.parentId && <CornerDownRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />}
                      <Input value={it.label} maxLength={40} placeholder="Label" aria-label="Label" aria-invalid={!it.label.trim()} onChange={(e) => upd(i, { label: e.target.value })} />
                    </div>
                    <div>
                      <Input value={it.href} maxLength={500} placeholder="/shop" aria-label="Link" aria-invalid={badHref} onChange={(e) => upd(i, { href: e.target.value })} />
                      {badHref && <p className="mt-0.5 text-xs text-destructive">Unsafe or invalid link</p>}
                    </div>
                    <select
                      aria-label="Parent item"
                      value={it.parentId ?? ""}
                      onChange={(e) => upd(i, { parentId: e.target.value || null })}
                      className="h-9 rounded-md border border-input bg-background px-2 text-sm"
                    >
                      <option value="">Top level</option>
                      {topLevel.filter((p) => p.id !== it.id && !items.some((c) => c.parentId === it.id)).map((p) => (
                        <option key={p.id} value={p.id}>Under “{p.label || "untitled"}”</option>
                      ))}
                    </select>
                    <Switch checked={it.active} onCheckedChange={(v) => upd(i, { active: v })} aria-label="Active" />
                    <Switch checked={it.megaMenu} onCheckedChange={(v) => upd(i, { megaMenu: v })} aria-label="Mega menu" />
                    <div className="flex">
                      <Button type="button" variant="ghost" size="icon" aria-label="Move up" disabled={i === 0} onClick={() => setItems(moveItem(items, i, -1))}><ArrowUp /></Button>
                      <Button type="button" variant="ghost" size="icon" aria-label="Move down" disabled={i === items.length - 1} onClick={() => setItems(moveItem(items, i, 1))}><ArrowDown /></Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label="Remove link"
                        onClick={() => setItems(items.filter((_, j) => j !== i).map((c) => (c.parentId === it.id ? { ...c, parentId: null } : c)))}
                      >
                        <Trash2 />
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </fieldset>
        )}
      </Section>
    </div>
  );
}
