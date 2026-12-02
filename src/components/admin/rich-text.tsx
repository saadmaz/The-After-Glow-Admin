import { useRef, useState } from "react";
import { EditorContent, NodeViewWrapper, ReactNodeViewRenderer, useEditor, useEditorState, type Editor, type NodeViewProps } from "@tiptap/react";
import { Node, mergeAttributes } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import Image from "@tiptap/extension-image";
import {
  Bold,
  Heading2,
  Heading3,
  Heading4,
  Image as ImageIcon,
  Italic,
  Link2,
  Link2Off,
  List,
  ListOrdered,
  Minus,
  Package,
  Pilcrow,
  Quote,
  Underline as UnderlineIcon,
  Undo2,
  Redo2,
  Upload,
  Library,
} from "lucide-react";
import { toast } from "sonner";
import { isSafeHref } from "@shared/urls";
import type { RichDoc } from "@shared/richtext";
import type { ImageRef, MediaFolder } from "@shared/schemas";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { uploadAsset, UploadError } from "@/lib/upload";
import { errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/utils";
import { MediaLibraryDialog } from "./media-picker";
import { useProductOptions } from "./product-picker";
import { Spinner } from "./page";

/** Image node limited to the attributes the server-side sanitiser keeps, plus a caption. */
const CaptionedImage = Image.extend({
  addAttributes() {
    return {
      src: { default: null },
      alt: { default: "" },
      title: { default: null },
      caption: {
        default: null,
        parseHTML: (el) => el.querySelector("figcaption")?.textContent ?? el.getAttribute("data-caption"),
        renderHTML: () => ({}),
      },
    };
  },
  parseHTML() {
    return [{ tag: "figure", getAttrs: (el) => {
      const img = (el as HTMLElement).querySelector("img");
      return img ? { src: img.getAttribute("src"), alt: img.getAttribute("alt") ?? "" } : false;
    } }, { tag: 'img[src]:not([src^="data:"])' }];
  },
  renderHTML({ node, HTMLAttributes }) {
    const { caption: _c, ...img } = HTMLAttributes;
    const caption = node.attrs["caption"] as string | null;
    return caption
      ? ["figure", {}, ["img", mergeAttributes(img)], ["figcaption", { class: "mt-1 text-center text-xs text-muted-foreground" }, caption]]
      : ["img", mergeAttributes(img)];
  },
});

function ProductRefView({ node }: NodeViewProps) {
  const products = useProductOptions();
  const id = String(node.attrs["productId"] ?? "");
  const p = products.data?.find((x) => x.id === id);
  return (
    <NodeViewWrapper as="span" data-product-ref={id} contentEditable={false}>
      <Package className="size-3" aria-hidden />
      {p?.name ?? id}
    </NodeViewWrapper>
  );
}

/** Inline, atomic reference to a product; the storefront renders it as a product link/card. */
const ProductRef = Node.create({
  name: "productRef",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  addAttributes() {
    return {
      productId: {
        default: null,
        parseHTML: (el) => el.getAttribute("data-product-ref"),
        renderHTML: (a) => ({ "data-product-ref": a["productId"] }),
      },
    };
  },
  parseHTML() {
    return [{ tag: "span[data-product-ref]" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["span", mergeAttributes(HTMLAttributes), `Product: ${HTMLAttributes["data-product-ref"] ?? ""}`];
  },
  addNodeView() {
    return ReactNodeViewRenderer(ProductRefView);
  },
});

function ToolButton({ label, active, disabled, onClick, children }: { label: string; active?: boolean; disabled?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={label}
          aria-pressed={active}
          disabled={disabled}
          onMouseDown={(e) => e.preventDefault()}
          onClick={onClick}
          className={cn("grid size-8 place-items-center rounded text-foreground/80 hover:bg-accent disabled:opacity-40 [&_svg]:size-4", active && "bg-primary/10 text-primary")}
        >
          {children}
        </button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

function LinkButton({ editor }: { editor: Editor }) {
  const [open, setOpen] = useState(false);
  const [href, setHref] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const apply = () => {
    const h = href.trim();
    if (!isSafeHref(h)) return setErr("Use a site path like /shop, an https:// link, mailto: or tel:");
    editor.chain().focus().extendMarkRange("link").setLink({ href: h }).run();
    setOpen(false);
  };
  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) {
          setHref(String(editor.getAttributes("link")["href"] ?? ""));
          setErr(null);
        }
      }}
    >
      <PopoverTrigger asChild>
        <button type="button" aria-label="Add link" onMouseDown={(e) => e.preventDefault()} className={cn("grid size-8 place-items-center rounded hover:bg-accent [&_svg]:size-4", editor.isActive("link") && "bg-primary/10 text-primary")}>
          <Link2 />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-80 space-y-2" align="start">
        <Label htmlFor="rt-link">Link address</Label>
        <Input id="rt-link" autoFocus value={href} placeholder="/shop or https://…" onChange={(e) => { setHref(e.target.value); setErr(null); }} onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), apply())} />
        {err && <p className="text-xs text-destructive">{err}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" size="sm" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
          <Button type="button" size="sm" onClick={apply}>Apply</Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

function ProductRefButton({ editor }: { editor: Editor }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const products = useProductOptions(open);
  const results = (products.data ?? []).filter((p) => !q || p.name.toLowerCase().includes(q.toLowerCase())).slice(0, 25);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" aria-label="Insert product reference" onMouseDown={(e) => e.preventDefault()} className="grid size-8 place-items-center rounded hover:bg-accent [&_svg]:size-4">
          <Package />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-80 p-2" align="start">
        <Input autoFocus placeholder="Search products…" value={q} onChange={(e) => setQ(e.target.value)} className="mb-2 h-8" />
        <ul className="max-h-64 overflow-y-auto">
          {results.length === 0 && <li className="px-2 py-3 text-center text-xs text-muted-foreground">{products.isLoading ? "Loading…" : "No matching products"}</li>}
          {results.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                className="w-full rounded px-2 py-1.5 text-left text-sm hover:bg-accent"
                onClick={() => {
                  editor.chain().focus().insertContent({ type: "productRef", attrs: { productId: p.id } }).insertContent(" ").run();
                  setOpen(false);
                  setQ("");
                }}
              >
                {p.name}
              </button>
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

function ImageButton({ editor, folder, entityId }: { editor: Editor; folder: MediaFolder; entityId?: string }) {
  const [open, setOpen] = useState(false);
  const [lib, setLib] = useState(false);
  const [img, setImg] = useState<ImageRef | null>(null);
  const [caption, setCaption] = useState("");
  const [progress, setProgress] = useState<number | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const canUpload = useAuth().can("media.write");
  const reset = () => {
    setImg(null);
    setCaption("");
  };
  return (
    <>
      <ToolButton label="Insert image" onClick={() => { reset(); setOpen(true); }}>
        <ImageIcon />
      </ToolButton>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Insert image</DialogTitle>
          </DialogHeader>
          {img ? (
            <div className="space-y-3">
              <img src={img.url} alt={img.alt} className="max-h-60 w-full rounded object-contain bg-muted" />
              <div className="space-y-1.5">
                <Label htmlFor="rt-alt">Alt text</Label>
                <Input id="rt-alt" value={img.alt} maxLength={300} placeholder="Describe the image" onChange={(e) => setImg({ ...img, alt: e.target.value })} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="rt-cap">Caption (optional)</Label>
                <Input id="rt-cap" value={caption} maxLength={300} onChange={(e) => setCaption(e.target.value)} />
              </div>
            </div>
          ) : (
            <div className="grid place-items-center rounded-md border border-dashed bg-alice/50 p-8">
              {progress != null ? (
                <span className="text-sm text-muted-foreground"><Spinner className="mx-auto mb-1" />Uploading {progress}%</span>
              ) : (
                <div className="flex gap-2">
                  {canUpload && <Button type="button" variant="outline" onClick={() => input.current?.click()}><Upload /> Upload</Button>}
                  <Button type="button" variant="outline" onClick={() => setLib(true)}><Library /> Library</Button>
                </div>
              )}
            </div>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button
              type="button"
              disabled={!img}
              onClick={() => {
                if (!img) return;
                editor.chain().focus().insertContent({ type: "image", attrs: { src: img.url, alt: img.alt, title: null, caption: caption.trim() || null } }).run();
                setOpen(false);
              }}
            >
              Insert
            </Button>
          </div>
          <input
            ref={input}
            type="file"
            hidden
            accept="image/jpeg,image/png,image/webp,image/avif,image/gif"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (!f) return;
              try {
                setProgress(0);
                const r = await uploadAsset({ file: f, folder, entityId, onProgress: setProgress });
                setImg({ path: r.path, url: r.url, alt: "" });
              } catch (err) {
                toast.error(err instanceof UploadError ? err.message : errorMessage(err));
              } finally {
                setProgress(null);
              }
            }}
          />
          <MediaLibraryDialog open={lib} onOpenChange={setLib} folder={folder} onSelect={(r) => r[0] && setImg(r[0])} />
        </DialogContent>
      </Dialog>
    </>
  );
}

function Toolbar({ editor, folder, entityId }: { editor: Editor; folder: MediaFolder; entityId?: string }) {
  const s = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      h2: e.isActive("heading", { level: 2 }),
      h3: e.isActive("heading", { level: 3 }),
      h4: e.isActive("heading", { level: 4 }),
      p: e.isActive("paragraph"),
      bold: e.isActive("bold"),
      italic: e.isActive("italic"),
      underline: e.isActive("underline"),
      bullet: e.isActive("bulletList"),
      ordered: e.isActive("orderedList"),
      quote: e.isActive("blockquote"),
      link: e.isActive("link"),
      canUndo: e.can().undo(),
      canRedo: e.can().redo(),
    }),
  });
  const c = () => editor.chain().focus();
  return (
    <div className="flex flex-wrap items-center gap-0.5 border-b bg-alice/40 p-1" role="toolbar" aria-label="Formatting">
      <ToolButton label="Paragraph" active={s.p} onClick={() => c().setParagraph().run()}><Pilcrow /></ToolButton>
      <ToolButton label="Heading 2" active={s.h2} onClick={() => c().toggleHeading({ level: 2 }).run()}><Heading2 /></ToolButton>
      <ToolButton label="Heading 3" active={s.h3} onClick={() => c().toggleHeading({ level: 3 }).run()}><Heading3 /></ToolButton>
      <ToolButton label="Heading 4" active={s.h4} onClick={() => c().toggleHeading({ level: 4 }).run()}><Heading4 /></ToolButton>
      <span className="mx-1 h-5 w-px bg-border" />
      <ToolButton label="Bold" active={s.bold} onClick={() => c().toggleBold().run()}><Bold /></ToolButton>
      <ToolButton label="Italic" active={s.italic} onClick={() => c().toggleItalic().run()}><Italic /></ToolButton>
      <ToolButton label="Underline" active={s.underline} onClick={() => c().toggleUnderline().run()}><UnderlineIcon /></ToolButton>
      <LinkButton editor={editor} />
      {s.link && <ToolButton label="Remove link" onClick={() => c().unsetLink().run()}><Link2Off /></ToolButton>}
      <span className="mx-1 h-5 w-px bg-border" />
      <ToolButton label="Bullet list" active={s.bullet} onClick={() => c().toggleBulletList().run()}><List /></ToolButton>
      <ToolButton label="Numbered list" active={s.ordered} onClick={() => c().toggleOrderedList().run()}><ListOrdered /></ToolButton>
      <ToolButton label="Quote" active={s.quote} onClick={() => c().toggleBlockquote().run()}><Quote /></ToolButton>
      <ToolButton label="Divider" onClick={() => c().setHorizontalRule().run()}><Minus /></ToolButton>
      <span className="mx-1 h-5 w-px bg-border" />
      <ImageButton editor={editor} folder={folder} entityId={entityId} />
      <ProductRefButton editor={editor} />
      <span className="ml-auto" />
      <ToolButton label="Undo" disabled={!s.canUndo} onClick={() => c().undo().run()}><Undo2 /></ToolButton>
      <ToolButton label="Redo" disabled={!s.canRedo} onClick={() => c().redo().run()}><Redo2 /></ToolButton>
    </div>
  );
}

/**
 * Structured rich-text editor. Produces TipTap JSON restricted to what `sanitizeRichText` allows
 * (headings 2–4, paragraphs, lists, quotes, rules, images with captions, product references,
 * bold/italic/underline/safe links). Never HTML.
 */
export function RichTextEditor({ value, onChange, folder, entityId, placeholder = "Start writing…", label }: { value: RichDoc; onChange: (doc: RichDoc) => void; folder: MediaFolder; entityId?: string; placeholder?: string; label?: string }) {
  const editor = useEditor({
    immediatelyRender: true,
    extensions: [
      StarterKit.configure({
        heading: { levels: [2, 3, 4] },
        code: false,
        codeBlock: false,
        strike: false,
        link: {
          openOnClick: false,
          autolink: false,
          linkOnPaste: false,
          isAllowedUri: (url) => isSafeHref(url),
          HTMLAttributes: { target: null, rel: "noopener noreferrer", class: null },
        },
      }),
      CaptionedImage.configure({ inline: false, allowBase64: false }),
      ProductRef,
    ],
    content: value,
    editorProps: {
      attributes: { class: "prose-editor px-4 py-3", "aria-label": label ?? "Rich text", "data-placeholder": placeholder },
    },
    onUpdate: ({ editor: e }) => onChange(e.getJSON() as RichDoc),
  });
  return (
    <div className="overflow-hidden rounded-md border border-input bg-background focus-within:ring-1 focus-within:ring-ring">
      {editor && <Toolbar editor={editor} folder={folder} entityId={entityId} />}
      <EditorContent editor={editor} />
    </div>
  );
}

/** Read-only rendering of rich text for previews (mirrors what the storefront renderer will do). */
export function RichTextView({ doc }: { doc: RichDoc | null | undefined }) {
  const products = useProductOptions(!!doc);
  const render = (n: RichDoc["content"][number], key: number): React.ReactNode => {
    const kids = n.content?.map((c, i) => render(c, i));
    switch (n.type) {
      case "text": {
        let el: React.ReactNode = n.text;
        for (const m of n.marks ?? []) {
          if (m.type === "bold") el = <strong>{el}</strong>;
          else if (m.type === "italic") el = <em>{el}</em>;
          else if (m.type === "underline") el = <u>{el}</u>;
          else if (m.type === "link" && typeof m.attrs?.["href"] === "string" && isSafeHref(m.attrs["href"] as string)) el = <a href={m.attrs["href"] as string} rel="noopener noreferrer">{el}</a>;
        }
        return <span key={key}>{el}</span>;
      }
      case "paragraph": return <p key={key}>{kids}</p>;
      case "heading": {
        const level = Number(n.attrs?.["level"] ?? 2);
        return level === 3 ? <h3 key={key}>{kids}</h3> : level === 4 ? <h4 key={key}>{kids}</h4> : <h2 key={key}>{kids}</h2>;
      }
      case "bulletList": return <ul key={key}>{kids}</ul>;
      case "orderedList": return <ol key={key}>{kids}</ol>;
      case "listItem": return <li key={key}>{kids}</li>;
      case "blockquote": return <blockquote key={key}>{kids}</blockquote>;
      case "horizontalRule": return <hr key={key} />;
      case "hardBreak": return <br key={key} />;
      case "image":
        return (
          <figure key={key}>
            <img src={String(n.attrs?.["src"] ?? "")} alt={String(n.attrs?.["alt"] ?? "")} />
            {n.attrs?.["caption"] ? <figcaption className="mt-1 text-center text-xs text-muted-foreground">{String(n.attrs["caption"])}</figcaption> : null}
          </figure>
        );
      case "productRef": {
        const id = String(n.attrs?.["productId"] ?? "");
        return <span key={key} data-product-ref={id}><Package className="size-3" aria-hidden />{products.data?.find((p) => p.id === id)?.name ?? id}</span>;
      }
      default: return null;
    }
  };
  return <div className="prose-editor !min-h-0">{doc?.content?.map((n, i) => render(n, i))}</div>;
}
