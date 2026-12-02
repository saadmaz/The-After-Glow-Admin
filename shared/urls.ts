/**
 * Link validation for admin-authored content (CTAs, navigation, rich text links).
 * Only site-relative paths, https/http, mailto, tel and in-page anchors are allowed — never
 * `javascript:`, `data:` or protocol-relative `//host` URLs.
 */
export function isSafeHref(href: string): boolean {
  const h = href.trim();
  if (!h || h.length > 500) return false;
  // Control characters / whitespace inside URLs are a common obfuscation vector.
  // eslint-disable-next-line no-control-regex -- intentional: reject control characters in URLs
  if (/[\u0000-\u001f\u007f\s]/.test(h)) return false;
  if (h.startsWith("/")) return !h.startsWith("//") && !h.startsWith("/\\");
  if (h.startsWith("#")) return true;
  const m = /^([a-z][a-z0-9+.-]*):/i.exec(h);
  if (!m) return false;
  const scheme = m[1]!.toLowerCase();
  if (scheme === "https" || scheme === "http") {
    try {
      const u = new URL(h);
      return !!u.hostname;
    } catch {
      return false;
    }
  }
  return scheme === "mailto" || scheme === "tel";
}

/** Image sources must be https URLs (Firebase Storage or the site's CDN). */
export function isSafeImageSrc(src: string): boolean {
  try {
    const u = new URL(src);
    return u.protocol === "https:" || (u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1"));
  } catch {
    return false;
  }
}
