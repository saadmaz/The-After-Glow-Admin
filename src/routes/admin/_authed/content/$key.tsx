import { useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { PAGE_KEYS, pageContent, type PageContent } from "@shared/schemas";
import { EMPTY_DOC, type RichDoc } from "@shared/richtext";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FormGrid, TextField } from "@/components/admin/fields";
import { ImageField } from "@/components/admin/media-picker";
import { EmptyState, ErrorState, PageHeader, PageLoading, Section } from "@/components/admin/page";
import { RequirePerm } from "@/components/admin/gate";
import { RichTextEditor, RichTextView } from "@/components/admin/rich-text";
import { ContentActions, CtaField, IssuesBanner, PAGE_NAMES, PreviewFrame, issuesOf, moveItem, newId, useContentEditor } from "@/components/admin/content/shared";
import { useAuth } from "@/lib/auth";

type PageKey = (typeof PAGE_KEYS)[number];

export const Route = createFileRoute("/admin/_authed/content/$key")({
  component: () => (
    <RequirePerm perm="content.read">
      <PageEditorRoute />
    </RequirePerm>
  ),
});

function PageEditorRoute() {
  const { key } = Route.useParams();
  if (!(PAGE_KEYS as readonly string[]).includes(key))
    return <EmptyState title="Unknown page" description="This page isn't one of the editable website pages." action={<Link to="/admin/content" className="underline">Back to website content</Link>} />;
  return <PageEditor key={key} pageKey={key as PageKey} />;
}

function defaultPage(key: PageKey): PageContent {
  return { title: PAGE_NAMES[key], intro: "", sections: [], cta: null, seo: { title: "", description: "", canonicalUrl: null } };
}

type PageSection = PageContent["sections"][number];

function PageEditor({ pageKey }: { pageKey: PageKey }) {
  const ed = useContentEditor<PageContent>(pageKey, () => defaultPage(pageKey));
  const [preview, setPreview] = useState(false);
  const readOnly = !useAuth().can("content.write");
  if (ed.loading || (!ed.data && !ed.error)) return <PageLoading />;
  if (ed.error && !ed.data) return <ErrorState error={ed.error} onRetry={() => void ed.draft.refetch()} />;
  const page = ed.data!;
  const issues = issuesOf(pageContent, page);
  const set = <K extends keyof PageContent>(k: K, v: PageContent[K]) => ed.setData({ ...page, [k]: v });
  const setSection = (i: number, patch: Partial<PageSection>) => set("sections", page.sections.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  return (
    <div className="space-y-5">
      <PageHeader title={PAGE_NAMES[pageKey]} description="Structured page content. Saved drafts are private; publish to update the live page." />
      <ContentActions contentKey={pageKey} data={page} dirty={ed.dirty} draft={ed.draft.data} published={ed.published.data} issues={issues} onPreview={() => setPreview(true)} />
      {ed.dirty && <IssuesBanner issues={issues} />}
      <fieldset disabled={readOnly} className="grid gap-5 lg:grid-cols-[1fr_320px]">
        <div className="min-w-0 space-y-5">
          <Section title="Page header">
            <div className="space-y-4">
              <TextField label="Page title" required value={page.title} maxLength={120} onChange={(v) => set("title", v)} error={!page.title.trim() ? "Required" : null} />
              <TextField label="Introduction" value={page.intro} maxLength={1000} multiline rows={3} onChange={(v) => set("intro", v)} />
            </div>
          </Section>
          <Section
            title="Content sections"
            description="Each section has a heading, rich text, and an optional image and pull quote."
            actions={<Button type="button" size="sm" variant="outline" disabled={page.sections.length >= 30} onClick={() => set("sections", [...page.sections, { id: newId("sec"), heading: "", body: EMPTY_DOC as PageSection["body"], image: null, quote: null }])}><Plus /> Add section</Button>}
          >
            {page.sections.length === 0 ? (
              <EmptyState title="No sections yet" description="Add a section to write the page content." />
            ) : (
              <div className="space-y-5">
                {page.sections.map((s, i) => (
                  <div key={s.id} className="rounded-md border p-4">
                    <div className="mb-3 flex items-center gap-2">
                      <span className="text-sm font-semibold">Section {i + 1}</span>
                      <div className="ml-auto flex">
                        <Button type="button" variant="ghost" size="icon" aria-label="Move up" disabled={i === 0} onClick={() => set("sections", moveItem(page.sections, i, -1))}><ArrowUp /></Button>
                        <Button type="button" variant="ghost" size="icon" aria-label="Move down" disabled={i === page.sections.length - 1} onClick={() => set("sections", moveItem(page.sections, i, 1))}><ArrowDown /></Button>
                        <Button type="button" variant="ghost" size="icon" aria-label="Remove section" onClick={() => set("sections", page.sections.filter((_, j) => j !== i))}><Trash2 /></Button>
                      </div>
                    </div>
                    <div className="space-y-4">
                      <TextField label="Heading" value={s.heading} maxLength={160} onChange={(v) => setSection(i, { heading: v })} />
                      <div className="space-y-1.5">
                        <p className="text-[13px] font-medium">Body</p>
                        <RichTextEditor value={s.body as RichDoc} onChange={(doc) => setSection(i, { body: doc as PageSection["body"] })} folder="brand" entityId={pageKey} label={`Section ${i + 1} body`} />
                      </div>
                      <FormGrid>
                        <ImageField label="Image" value={s.image} onChange={(v) => setSection(i, { image: v })} folder="brand" entityId={pageKey} />
                        <TextField label="Pull quote" value={s.quote ?? ""} maxLength={400} multiline rows={4} onChange={(v) => setSection(i, { quote: v || null })} />
                      </FormGrid>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Section>
        </div>
        <div className="space-y-5">
          <Section title="Call to action"><CtaField label="Button at the end of the page" value={page.cta} onChange={(v) => set("cta", v)} /></Section>
          <Section title="SEO" description="Shown in search results and link previews.">
            <div className="space-y-4">
              <TextField label="SEO title" value={page.seo.title} maxLength={70} onChange={(v) => set("seo", { ...page.seo, title: v })} hint={`${page.seo.title.length}/70 · defaults to the page title`} />
              <TextField label="Meta description" value={page.seo.description} maxLength={170} multiline rows={3} onChange={(v) => set("seo", { ...page.seo, description: v })} hint={`${page.seo.description.length}/170`} />
              <TextField label="Canonical URL" value={page.seo.canonicalUrl ?? ""} maxLength={500} onChange={(v) => set("seo", { ...page.seo, canonicalUrl: v || null })} placeholder="https://… (optional)" />
            </div>
          </Section>
        </div>
      </fieldset>
      <Dialog open={preview} onOpenChange={setPreview}>
        <DialogContent className="max-w-4xl">
          <DialogHeader><DialogTitle>{PAGE_NAMES[pageKey]} — preview</DialogTitle></DialogHeader>
          <PreviewFrame>
            <article className="mx-auto max-w-2xl px-6 py-10">
              <h1 className="font-serif text-5xl">{page.title}</h1>
              {page.intro && <p className="mt-4 text-lg text-foreground/75">{page.intro}</p>}
              {page.sections.map((s) => (
                <section key={s.id} className="mt-10">
                  {s.heading && <h2 className="font-serif text-3xl">{s.heading}</h2>}
                  {s.image && <img src={s.image.url} alt={s.image.alt} className="mt-4 w-full object-cover" />}
                  <div className="mt-3"><RichTextView doc={s.body as RichDoc} /></div>
                  {s.quote && <blockquote className="mt-6 border-l-2 border-primary pl-4 font-serif text-2xl italic text-primary">“{s.quote}”</blockquote>}
                </section>
              ))}
              {page.cta && <span className="mt-10 inline-block bg-primary px-6 py-3 text-xs tracking-[0.2em] text-white">{page.cta.label.toUpperCase()}</span>}
            </article>
          </PreviewFrame>
        </DialogContent>
      </Dialog>
    </div>
  );
}
