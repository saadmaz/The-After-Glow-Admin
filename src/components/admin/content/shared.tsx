import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Eye, RotateCcw, Rocket, Save } from "lucide-react";
import type { z } from "zod";
import { isSafeHref } from "@shared/urls";
import type { ContentKey, PAGE_KEYS } from "@shared/schemas";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Field } from "@/components/admin/fields";
import { Spinner } from "@/components/admin/page";
import { StatusBadge } from "@/components/admin/status-badge";
import { ConfirmAction } from "@/components/admin/confirm";
import { Can } from "@/components/admin/gate";
import { useAdminAction } from "@/lib/api";
import { fmtDate, useDocument } from "@/lib/data";
import type { ContentDraftDoc, ContentPublishedDoc } from "@/lib/types";

export const PAGE_NAMES: Record<(typeof PAGE_KEYS)[number], string> = {
  "page_our-story": "Our Story",
  page_about: "About",
  page_contact: "Contact",
  page_faq: "FAQ",
  page_shipping: "Shipping Policy",
  page_returns: "Returns & Refunds",
  page_privacy: "Privacy Policy",
  page_terms: "Terms & Conditions",
};

export function newId(prefix = "s") {
  return `${prefix}-${Math.random().toString(36).slice(2, 9)}`;
}

export function moveItem<T>(list: T[], i: number, d: -1 | 1): T[] {
  const j = i + d;
  if (j < 0 || j >= list.length) return list;
  const next = [...list];
  [next[i], next[j]] = [next[j]!, next[i]!];
  return next;
}

export function issuesOf(schema: z.ZodType, data: unknown): string[] {
  const r = schema.safeParse(data);
  return r.success ? [] : r.error.issues.slice(0, 8).map((i) => `${i.path.join(" › ") || "content"}: ${i.message}`);
}

/**
 * Loads the draft + published versions of a content document and exposes local editing state.
 * Falls back to the published version (then `fallback`) when no draft exists yet.
 */
export function useContentEditor<T>(key: ContentKey, fallback: () => T) {
  const draft = useDocument<ContentDraftDoc<T>>(`contentDrafts/${key}`);
  const published = useDocument<ContentPublishedDoc<T>>(`contentPublished/${key}`);
  const loading = draft.isLoading || published.isLoading;
  const source = useMemo(() => draft.data?.data ?? published.data?.data ?? null, [draft.data, published.data]);
  const [data, setData] = useState<T | null>(null);
  const [baseline, setBaseline] = useState<string>("");
  useEffect(() => {
    if (loading) return;
    const d = source ?? fallback();
    setData(d);
    setBaseline(JSON.stringify(d));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, source]);
  const dirty = data != null && JSON.stringify(data) !== baseline;
  return { draft, published, loading, error: draft.error ?? published.error, data, setData, dirty };
}

/** Save draft / preview / publish / discard bar shared by homepage, pages and navigation. */
export function ContentActions({
  contentKey,
  data,
  dirty,
  draft,
  published,
  issues,
  onPreview,
}: {
  contentKey: ContentKey;
  data: unknown;
  dirty: boolean;
  draft: ContentDraftDoc<unknown> | null | undefined;
  published: ContentPublishedDoc<unknown> | null | undefined;
  issues: string[];
  onPreview?: () => void;
}) {
  const inv = [["doc", `contentDrafts/${contentKey}`], ["doc", `contentPublished/${contentKey}`], ["content"]];
  const save = useAdminAction<{ key: string; data: unknown }>("content.saveDraft", { success: "Draft saved — not live yet", invalidate: inv });
  const publish = useAdminAction<{ key: string }, { version: number }>("content.publish", { success: (r) => `Published (version ${r.version}). The storefront now shows these changes.`, invalidate: inv });
  const discard = useAdminAction<{ key: string }>("content.discardDraft", { success: "Draft reverted to the published version", invalidate: inv });
  const busy = save.isPending || publish.isPending || discard.isPending;
  const unpublished = dirty || !!draft?.hasUnpublishedChanges || (!published && !!draft);
  return (
    <div className="flex flex-col gap-3 rounded-lg border bg-card p-3 shadow-xs sm:flex-row sm:items-center sm:justify-between">
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        {published ? <StatusBadge status="published" label={`Live: v${published.version}`} /> : <StatusBadge status="draft" label="Never published" />}
        {dirty ? <StatusBadge status="pending" label="Unsaved edits" /> : unpublished ? <StatusBadge status="scheduled" label="Draft has unpublished changes" /> : null}
        {published?.publishedAt && <span>Published {fmtDate(published.publishedAt, true)}</span>}
        {draft?.updatedAt && <span>· Draft saved {fmtDate(draft.updatedAt, true)}</span>}
      </div>
      <div className="flex flex-wrap gap-2">
        {onPreview && <Button variant="outline" size="sm" onClick={onPreview}><Eye /> Preview</Button>}
        <Can perm="content.write">
          {published && unpublished && !dirty && (
            <ConfirmAction
              title="Discard draft changes?"
              description="The draft will be replaced with the version that's currently live."
              confirmLabel="Discard changes"
              destructive
              onConfirm={() => discard.mutateAsync({ key: contentKey })}
              trigger={(open) => <Button variant="outline" size="sm" onClick={open} disabled={busy}><RotateCcw /> Discard</Button>}
            />
          )}
          <Button variant="outline" size="sm" disabled={busy || !dirty || issues.length > 0} onClick={() => save.mutate({ key: contentKey, data })}>
            {save.isPending ? <Spinner /> : <Save />} Save draft
          </Button>
        </Can>
        <Can perm="content.publish">
          <ConfirmAction
            title="Publish to the live website?"
            description={dirty ? "Your unsaved edits will be saved first, then published. Customers will see them straight away." : "Customers will see the current draft straight away."}
            confirmLabel="Publish"
            onConfirm={async () => {
              if (dirty) await save.mutateAsync({ key: contentKey, data });
              await publish.mutateAsync({ key: contentKey });
            }}
            trigger={(open) => <Button size="sm" onClick={open} disabled={busy || issues.length > 0 || (!unpublished && !!published)}><Rocket /> Publish</Button>}
          />
        </Can>
      </div>
    </div>
  );
}

export function IssuesBanner({ issues }: { issues: string[] }) {
  if (!issues.length) return null;
  return (
    <div role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
      <p className="font-medium">Fix these before saving:</p>
      <ul className="mt-1 list-disc pl-5 text-xs">
        {issues.map((i) => (
          <li key={i}>{i}</li>
        ))}
      </ul>
    </div>
  );
}

export type Cta = { label: string; href: string } | null;

/** Optional call-to-action: label + safe link. */
export function CtaField({ label, value, onChange }: { label: string; value: Cta; onChange: (v: Cta) => void }) {
  const bad = value && value.href && !isSafeHref(value.href);
  return (
    <div className="space-y-2 rounded-md border p-3">
      <div className="flex items-center justify-between">
        <span className="text-[13px] font-medium">{label}</span>
        <Switch checked={!!value} onCheckedChange={(on) => onChange(on ? { label: "", href: "/shop" } : null)} aria-label={`Enable ${label}`} />
      </div>
      {value && (
        <div className="grid gap-2 sm:grid-cols-2">
          <Field label="Button label" error={!value.label.trim() ? "Required" : null}>
            {(id) => <Input id={id} value={value.label} maxLength={60} onChange={(e) => onChange({ ...value, label: e.target.value })} />}
          </Field>
          <Field label="Link" error={bad ? "Use a site path like /shop or an https:// link" : null}>
            {(id) => <Input id={id} value={value.href} maxLength={500} placeholder="/shop" onChange={(e) => onChange({ ...value, href: e.target.value })} aria-invalid={!!bad} />}
          </Field>
        </div>
      )}
    </div>
  );
}

export function PreviewFrame({ children }: { children: ReactNode }) {
  return (
    <div className="max-h-[75vh] overflow-y-auto rounded-md border bg-[#f7f9fa]">
      <div className="sticky top-0 z-10 bg-warning/90 px-3 py-1 text-center text-xs font-medium text-white">DRAFT PREVIEW — not visible to customers until published</div>
      {children}
    </div>
  );
}
