/**
 * Rich text is stored as TipTap/ProseMirror JSON — never HTML — and sanitised server-side against
 * this whitelist before it is saved. The storefront renders it with a matching whitelist renderer,
 * so admin content can't inject markup or scripts.
 */
import { isSafeHref, isSafeImageSrc } from "./urls";

export type RichNode = {
  type: string;
  attrs?: Record<string, unknown>;
  content?: RichNode[];
  marks?: { type: string; attrs?: Record<string, unknown> }[];
  text?: string;
};

export type RichDoc = { type: "doc"; content: RichNode[] };

export const EMPTY_DOC: RichDoc = { type: "doc", content: [{ type: "paragraph" }] };

const BLOCKS = new Set([
  "paragraph",
  "heading",
  "bulletList",
  "orderedList",
  "listItem",
  "blockquote",
  "horizontalRule",
  "hardBreak",
  "image",
  "productRef",
  "text",
]);
const MARKS = new Set(["bold", "italic", "underline", "link"]);
const MAX_NODES = 5000;
const MAX_DEPTH = 12;
const MAX_TEXT = 20000;

function str(v: unknown, max: number): string | null {
  return typeof v === "string" ? v.slice(0, max) : null;
}

function cleanAttrs(type: string, attrs: Record<string, unknown> | undefined): Record<string, unknown> | undefined | false {
  const a = attrs ?? {};
  switch (type) {
    case "heading": {
      const level = Number(a["level"]);
      return { level: level >= 2 && level <= 4 ? level : 2 };
    }
    case "orderedList": {
      const start = Number(a["start"]);
      return { start: Number.isInteger(start) && start > 0 && start < 1000 ? start : 1 };
    }
    case "image": {
      const src = str(a["src"], 2000);
      if (!src || !isSafeImageSrc(src)) return false;
      return { src, alt: str(a["alt"], 300) ?? "", title: str(a["title"], 300), caption: str(a["caption"], 300) };
    }
    case "productRef": {
      const productId = str(a["productId"], 120);
      if (!productId || !/^[a-z0-9-]+$/.test(productId)) return false;
      return { productId };
    }
    default:
      return undefined;
  }
}

function cleanMarks(marks: RichNode["marks"]): RichNode["marks"] {
  if (!Array.isArray(marks)) return undefined;
  const out: NonNullable<RichNode["marks"]> = [];
  for (const m of marks) {
    if (!m || typeof m.type !== "string" || !MARKS.has(m.type)) continue;
    if (m.type === "link") {
      const href = str(m.attrs?.["href"], 500);
      if (!href || !isSafeHref(href)) continue;
      out.push({ type: "link", attrs: { href } });
    } else out.push({ type: m.type });
  }
  return out.length ? out : undefined;
}

/** Returns a sanitised copy of the document. Unknown nodes are dropped; unsafe links/images removed. */
export function sanitizeRichText(input: unknown): RichDoc {
  let count = 0;
  const walk = (node: unknown, depth: number): RichNode | null => {
    if (!node || typeof node !== "object" || depth > MAX_DEPTH || ++count > MAX_NODES) return null;
    const n = node as RichNode;
    if (typeof n.type !== "string" || !BLOCKS.has(n.type)) return null;
    if (n.type === "text") {
      const text = str(n.text, MAX_TEXT);
      if (!text) return null;
      const marks = cleanMarks(n.marks);
      return marks ? { type: "text", text, marks } : { type: "text", text };
    }
    const attrs = cleanAttrs(n.type, n.attrs);
    if (attrs === false) return null;
    const out: RichNode = { type: n.type };
    if (attrs) out.attrs = attrs;
    if (Array.isArray(n.content)) {
      const children = n.content.map((c) => walk(c, depth + 1)).filter((c): c is RichNode => !!c);
      if (children.length) out.content = children;
    }
    return out;
  };
  const root = input as RichDoc | null;
  if (!root || root.type !== "doc" || !Array.isArray(root.content)) return EMPTY_DOC;
  const content = root.content.map((c) => walk(c, 1)).filter((c): c is RichNode => !!c);
  return { type: "doc", content: content.length ? content : EMPTY_DOC.content };
}

export function richTextToPlain(doc: RichDoc | null | undefined): string {
  const parts: string[] = [];
  const walk = (n: RichNode) => {
    if (n.type === "text" && n.text) parts.push(n.text);
    n.content?.forEach(walk);
    if (["paragraph", "heading", "listItem", "blockquote"].includes(n.type)) parts.push("\n");
  };
  doc?.content?.forEach(walk);
  return parts.join("").replace(/\n{2,}/g, "\n").trim();
}

export function richTextImageSrcs(doc: RichDoc | null | undefined): string[] {
  const out: string[] = [];
  const walk = (n: RichNode) => {
    if (n.type === "image" && typeof n.attrs?.["src"] === "string") out.push(n.attrs["src"] as string);
    n.content?.forEach(walk);
  };
  doc?.content?.forEach(walk);
  return out;
}

export function richTextWordCount(doc: RichDoc | null | undefined): number {
  const t = richTextToPlain(doc);
  return t ? t.split(/\s+/).length : 0;
}
