/** Firebase Storage helpers shared by SPA and functions. */

/** Extracts the object path from a Firebase Storage download URL (or returns null). */
export function storagePathFromUrl(url: string): string | null {
  try {
    const u = new URL(url);
    const m = /\/o\/([^/?]+)/.exec(u.pathname);
    if (m) return decodeURIComponent(m[1]!);
    // R2 media served by the Worker: https://host/media/<path>
    return u.pathname.startsWith("/media/") ? decodeURIComponent(u.pathname.slice(7)) : null;
  } catch {
    return null;
  }
}

/** Collects every referenced Storage path in a document so media deletion can check usage. */
export function collectMediaPaths(value: unknown, out = new Set<string>(), depth = 0): Set<string> {
  if (depth > 12 || value == null) return out;
  if (Array.isArray(value)) {
    for (const v of value) collectMediaPaths(v, out, depth + 1);
    return out;
  }
  if (typeof value === "object") {
    const o = value as Record<string, unknown>;
    if (typeof o["path"] === "string" && typeof o["url"] === "string") out.add(o["path"] as string);
    if (typeof o["imagePath"] === "string") out.add(o["imagePath"] as string);
    if (o["type"] === "image" && typeof (o["attrs"] as Record<string, unknown> | undefined)?.["src"] === "string") {
      const p = storagePathFromUrl((o["attrs"] as Record<string, string>)["src"]!);
      if (p) out.add(p);
    }
    for (const v of Object.values(o)) collectMediaPaths(v, out, depth + 1);
  }
  return out;
}

export const ACCEPTED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/avif", "image/gif"];
export const ACCEPTED_VIDEO_TYPES = ["video/mp4", "video/webm"];
