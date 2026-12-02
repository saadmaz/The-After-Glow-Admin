import { useMemo, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { collection, limit, orderBy, query } from "firebase/firestore";
import { Archive, CalendarClock, Eye, Plus, Rocket, Save, Undo2, X } from "lucide-react";
import { articleInput, type ArticleInput } from "@shared/schemas";
import { EMPTY_DOC, richTextWordCount, type RichDoc } from "@shared/richtext";
import { estimateReadingMinutes, slugify } from "@shared/text";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { DateTimeField, Field, TagInput, TextField } from "@/components/admin/fields";
import { ImageField } from "@/components/admin/media-picker";
import { ProductPicker } from "@/components/admin/product-picker";
import { PageHeader, Section, Spinner } from "@/components/admin/page";
import { StatusBadge } from "@/components/admin/status-badge";
import { ConfirmAction } from "@/components/admin/confirm";
import { Can } from "@/components/admin/gate";
import { RichTextEditor, RichTextView } from "@/components/admin/rich-text";
import { useAdminAction } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { db } from "@/lib/firebase";
import { fmtDate, useList } from "@/lib/data";
import type { ArticleDoc } from "@/lib/types";
import { PreviewFrame } from "./shared";

export function emptyArticle(author = ""): ArticleInput {
  return {
    id: "", isNew: true, title: "", subtitle: "", featuredImage: null, author, category: "", tags: [],
    content: EMPTY_DOC as ArticleInput["content"], relatedProductIds: [], relatedArticleIds: [],
    seo: { title: "", description: "", canonicalUrl: null },
  };
}

export function articleToInput(id: string, a: ArticleDoc): ArticleInput {
  return {
    id, isNew: false, title: a.title, subtitle: a.subtitle ?? "", featuredImage: a.featuredImage ?? null, author: a.author ?? "",
    category: a.category ?? "", tags: a.tags ?? [], content: (a.content ?? EMPTY_DOC) as ArticleInput["content"],
    relatedProductIds: a.relatedProductIds ?? [], relatedArticleIds: a.relatedArticleIds ?? [],
    seo: { title: a.seo?.title ?? "", description: a.seo?.description ?? "", canonicalUrl: a.seo?.canonicalUrl ?? null },
  };
}

function validate(a: ArticleInput): Record<string, string> {
  const r = articleInput.safeParse(a);
  if (r.success) return {};
  const out: Record<string, string> = {};
  for (const i of r.error.issues) out[i.path.join(".")] ??= i.message;
  return out;
}

function RelatedArticles({ selfId, value, onChange }: { selfId: string; value: string[]; onChange: (v: string[]) => void }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const articles = useList<ArticleDoc>(["journal", "all"], query(collection(db, "journalArticles"), orderBy("updatedAt", "desc"), limit(200)));
  const byId = new Map((articles.data ?? []).map((a) => [a.id, a]));
  const options = (articles.data ?? []).filter((a) => a.id !== selfId && !value.includes(a.id) && (!q || a.title.toLowerCase().includes(q.toLowerCase()))).slice(0, 25);
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <p className="text-[13px] font-medium">Related articles</p>
        <span className="text-xs text-muted-foreground">{value.length}/6</span>
      </div>
      {value.length > 0 && (
        <ul className="divide-y rounded-md border">
          {value.map((id) => (
            <li key={id} className="flex items-center gap-2 px-2 py-1.5 text-sm">
              <span className="min-w-0 flex-1 truncate">{byId.get(id)?.title ?? id}</span>
              {byId.get(id) && byId.get(id)!.status !== "published" && <StatusBadge status={byId.get(id)!.status} />}
              <Button type="button" variant="ghost" size="icon" className="size-7" aria-label="Remove" onClick={() => onChange(value.filter((x) => x !== id))}><X /></Button>
            </li>
          ))}
        </ul>
      )}
      {value.length < 6 && (
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <Button type="button" size="sm" variant="outline"><Plus /> Add article</Button>
          </PopoverTrigger>
          <PopoverContent className="w-80 p-2" align="start">
            <Input autoFocus placeholder="Search articles…" value={q} onChange={(e) => setQ(e.target.value)} className="mb-2 h-8" />
            <ul className="max-h-60 overflow-y-auto">
              {options.length === 0 && <li className="px-2 py-3 text-center text-xs text-muted-foreground">{articles.isLoading ? "Loading…" : "No other articles"}</li>}
              {options.map((a) => (
                <li key={a.id}>
                  <button type="button" className="w-full truncate rounded px-2 py-1.5 text-left text-sm hover:bg-accent" onClick={() => { onChange([...value, a.id]); setQ(""); }}>{a.title}</button>
                </li>
              ))}
            </ul>
          </PopoverContent>
        </Popover>
      )}
    </div>
  );
}

export function ArticleForm({ initial, existing }: { initial: ArticleInput; existing?: ArticleDoc }) {
  const navigate = useNavigate();
  const { can } = useAuth();
  const [a, setA] = useState<ArticleInput>(initial);
  const [touched, setTouched] = useState(false);
  const [preview, setPreview] = useState(false);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [publishAt, setPublishAt] = useState<number | null>(null);
  const errors = useMemo(() => (touched ? validate(a) : {}), [a, touched]);
  const status = existing?.status ?? "draft";
  const readOnly = !can("content.write");
  const inv = [["journal"], ["doc", `journalArticles/${a.id}`]];
  const save = useAdminAction<ArticleInput, { id: string }>("journal.save", { success: a.isNew ? "Article created as a draft" : status === "published" ? "Saved — the live article is updated" : "Draft saved", invalidate: inv });
  const setStatus = useAdminAction<{ id: string; status: string; publishAt: number | null }>("journal.setStatus", { success: "Article status updated", invalidate: inv });
  const busy = save.isPending || setStatus.isPending;
  const set = <K extends keyof ArticleInput>(k: K, v: ArticleInput[K]) => setA((x) => ({ ...x, [k]: v }));
  const readMins = estimateReadingMinutes(richTextWordCount(a.content as RichDoc));

  const doSave = async (): Promise<string | null> => {
    setTouched(true);
    if (Object.keys(validate(a)).length) {
      document.querySelector("[aria-invalid=true]")?.scrollIntoView({ behavior: "smooth", block: "center" });
      return null;
    }
    const r = await save.mutateAsync(a);
    return r.id;
  };
  const afterSave = (id: string) => {
    if (a.isNew) void navigate({ to: "/admin/journal/$id/edit", params: { id } });
  };
  const saveAndStatus = async (s: "published" | "scheduled", at: number | null) => {
    if (!a.featuredImage && s === "published") {
      setTouched(true);
      return;
    }
    const id = await doSave();
    if (!id) return;
    await setStatus.mutateAsync({ id, status: s, publishAt: at });
    afterSave(id);
  };

  return (
    <div>
      <PageHeader
        title={a.isNew ? "New article" : a.title || "Edit article"}
        description={
          a.isNew ? "Articles are saved as drafts until you publish or schedule them." : (
            <span className="inline-flex flex-wrap items-center gap-2">
              <StatusBadge status={status} />
              {status === "scheduled" && existing?.publishAt && <>Goes live {fmtDate(existing.publishAt, true)}</>}
              {status === "published" && existing?.publishedAt && <>Published {fmtDate(existing.publishedAt, true)}</>}
              <span>· Updated {fmtDate(existing?.updatedAt, true)}</span>
            </span>
          )
        }
        actions={
          <>
            <Button variant="outline" onClick={() => setPreview(true)}><Eye /> Preview</Button>
            {!readOnly && (
              <Button variant="outline" disabled={busy} onClick={async () => { const id = await doSave(); if (id) afterSave(id); }}>
                {save.isPending ? <Spinner /> : <Save />} {status === "published" ? "Save changes" : "Save draft"}
              </Button>
            )}
            <Can perm="content.publish">
              {status !== "published" && (
                <>
                  <Button variant="outline" disabled={busy || readOnly} onClick={() => { setPublishAt(null); setScheduleOpen(true); }}><CalendarClock /> Schedule</Button>
                  <Button disabled={busy || readOnly} onClick={() => saveAndStatus("published", null)}><Rocket /> Publish</Button>
                </>
              )}
              {(status === "published" || status === "scheduled") && (
                <ConfirmAction
                  title={status === "published" ? "Unpublish this article?" : "Cancel the schedule?"}
                  description={status === "published" ? "It will be removed from the journal straight away." : "The article goes back to draft and won't publish automatically."}
                  confirmLabel={status === "published" ? "Unpublish" : "Back to draft"}
                  onConfirm={() => setStatus.mutateAsync({ id: a.id, status: "draft", publishAt: null })}
                  trigger={(open) => <Button variant="outline" disabled={busy} onClick={open}><Undo2 /> {status === "published" ? "Unpublish" : "Unschedule"}</Button>}
                />
              )}
            </Can>
          </>
        }
      />
      {touched && (Object.keys(errors).length > 0 || !a.featuredImage) && (
        <div role="alert" className="mb-4 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
          {Object.keys(errors).length > 0 ? `Please fix: ${Object.values(errors).slice(0, 3).join(" · ")}` : "A featured image is required before publishing."}
        </div>
      )}
      <fieldset disabled={readOnly} className="grid gap-5 lg:grid-cols-[1fr_340px]">
        <div className="min-w-0 space-y-5">
          <Section>
            <div className="space-y-4">
              <TextField label="Title" required value={a.title} maxLength={160} error={errors["title"]} onChange={(v) => setA((x) => ({ ...x, title: v, id: x.isNew ? slugify(v) : x.id }))} />
              <Field label="URL slug" required error={errors["id"]} hint={a.isNew ? "Can't be changed after the article is created." : "Fixed so existing links keep working."}>
                {(id) => (
                  <div className="flex items-center rounded-md border border-input bg-muted/50 pl-3 text-sm">
                    <span className="text-muted-foreground">/journal/</span>
                    <Input id={id} value={a.id} disabled={!a.isNew} onChange={(e) => set("id", slugify(e.target.value))} className="border-0 bg-transparent shadow-none focus-visible:ring-0" aria-invalid={!!errors["id"]} />
                  </div>
                )}
              </Field>
              <TextField label="Subtitle" value={a.subtitle} maxLength={300} multiline rows={2} onChange={(v) => set("subtitle", v)} />
            </div>
          </Section>
          <Section title="Article" description={`About ${readMins} min read`}>
            <RichTextEditor value={a.content as RichDoc} onChange={(doc) => set("content", doc as ArticleInput["content"])} folder="journal" entityId={a.id || "new"} label="Article body" />
          </Section>
          <Section title="Related">
            <div className="space-y-5">
              <ProductPicker label="Related products" value={a.relatedProductIds} onChange={(v) => set("relatedProductIds", v)} max={8} />
              <RelatedArticles selfId={a.id} value={a.relatedArticleIds} onChange={(v) => set("relatedArticleIds", v)} />
            </div>
          </Section>
        </div>
        <div className="space-y-5">
          <Section title="Featured image">
            <ImageField label="Image" value={a.featuredImage} onChange={(v) => set("featuredImage", v)} folder="journal" entityId={a.id || "new"} hint="Required to publish." />
          </Section>
          <Section title="Details">
            <div className="space-y-4">
              <TextField label="Author" value={a.author} maxLength={80} onChange={(v) => set("author", v)} />
              <TextField label="Category" value={a.category} maxLength={60} onChange={(v) => set("category", v)} placeholder="e.g. Skincare, Fragrance, Rituals" />
              <TagInput label="Tags" value={a.tags} onChange={(v) => set("tags", v)} max={15} />
              {existing?.publishedAt && <p className="text-xs text-muted-foreground">Publication date: {fmtDate(existing.publishedAt, true)}</p>}
            </div>
          </Section>
          <Section title="SEO">
            <div className="space-y-4">
              <TextField label="SEO title" value={a.seo.title} maxLength={70} onChange={(v) => set("seo", { ...a.seo, title: v })} hint={`${a.seo.title.length}/70 · defaults to the title`} />
              <TextField label="Meta description" value={a.seo.description} maxLength={170} multiline rows={3} onChange={(v) => set("seo", { ...a.seo, description: v })} hint={`${a.seo.description.length}/170`} />
              <TextField label="Canonical URL" value={a.seo.canonicalUrl ?? ""} maxLength={500} error={errors["seo.canonicalUrl"]} onChange={(v) => set("seo", { ...a.seo, canonicalUrl: v || null })} placeholder="Only if first published elsewhere" />
            </div>
          </Section>
          {!a.isNew && status !== "archived" && (
            <Can perm="content.publish">
              <Section title="Archive">
                <ConfirmAction
                  title="Archive this article?"
                  description="It will be hidden from the journal. You can restore it to draft later."
                  confirmLabel="Archive"
                  destructive
                  onConfirm={() => setStatus.mutateAsync({ id: a.id, status: "archived", publishAt: null })}
                  trigger={(open) => <Button variant="outline" className="w-full text-destructive" onClick={open}><Archive /> Archive article</Button>}
                />
              </Section>
            </Can>
          )}
          {status === "archived" && (
            <Can perm="content.write">
              <Button variant="outline" className="w-full" onClick={() => setStatus.mutate({ id: a.id, status: "draft", publishAt: null })}><Undo2 /> Restore to draft</Button>
            </Can>
          )}
        </div>
      </fieldset>

      <Dialog open={scheduleOpen} onOpenChange={setScheduleOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>Schedule publication</DialogTitle></DialogHeader>
          <DateTimeField label="Publish on" value={publishAt} onChange={setPublishAt} hint="The scheduler checks every 15 minutes, so it can go live up to 15 minutes after this time." error={publishAt != null && publishAt <= Date.now() ? "Choose a time in the future" : null} />
          {!a.featuredImage && <p className="text-xs text-destructive">Add a featured image first.</p>}
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setScheduleOpen(false)}>Cancel</Button>
            <Button
              disabled={busy || publishAt == null || publishAt <= Date.now() || !a.featuredImage}
              onClick={async () => {
                await saveAndStatus("scheduled", publishAt);
                setScheduleOpen(false);
              }}
            >
              {busy && <Spinner />} Schedule
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={preview} onOpenChange={setPreview}>
        <DialogContent className="max-w-4xl">
          <DialogHeader><DialogTitle>Article preview</DialogTitle></DialogHeader>
          <PreviewFrame>
            <article className="mx-auto max-w-2xl px-6 py-10">
              {a.category && <p className="eyebrow text-primary">{a.category}</p>}
              <h1 className="mt-2 font-serif text-5xl leading-tight">{a.title || "Untitled"}</h1>
              {a.subtitle && <p className="mt-3 text-lg text-foreground/75">{a.subtitle}</p>}
              <p className="mt-3 text-xs text-muted-foreground">{a.author && `By ${a.author} · `}{readMins} min read</p>
              {a.featuredImage && <img src={a.featuredImage.url} alt={a.featuredImage.alt} className="mt-6 w-full object-cover" />}
              <div className="mt-6"><RichTextView doc={a.content as RichDoc} /></div>
            </article>
          </PreviewFrame>
        </DialogContent>
      </Dialog>
    </div>
  );
}
