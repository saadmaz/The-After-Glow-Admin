import { configure, projectId } from "./google";
import { runAdminAction } from "./handler";
import { runSchedules } from "../functions/src/scheduled/publishing";
import { requireAdmin } from "../functions/src/lib/context";
import { setBucket } from "./shims/storage";
import { ACCEPTED_IMAGE_TYPES, ACCEPTED_VIDEO_TYPES } from "../shared/media";
import { MEDIA_FOLDERS, MEDIA_MAX_BYTES } from "../shared/schemas";

type Env = Record<string, unknown> & { ASSETS: { fetch: (r: Request) => Promise<Response> }; MEDIA: any };

const JWKS_URL = "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";
let jwks: { keys: (JsonWebKey & { kid: string })[]; exp: number } | null = null;

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
const err = (status: number, code: string, message: string, details?: unknown) => json({ error: { code, message, details } }, status);
const b64urlToBytes = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(s.length / 4) * 4, "=")), (c) => c.charCodeAt(0));

/** Verifies a Firebase ID token (RS256, Google's rotating keys) and returns its claims. */
async function verifyIdToken(token: string): Promise<Record<string, any>> {
  const [h, p, s] = token.split(".");
  if (!h || !p || !s) throw new Error("malformed");
  const header = JSON.parse(new TextDecoder().decode(b64urlToBytes(h)));
  if (header.alg !== "RS256") throw new Error("alg");
  if (!jwks || jwks.exp < Date.now()) {
    const res = await fetch(JWKS_URL);
    if (!res.ok) throw new Error("jwks");
    jwks = { keys: ((await res.json()) as any).keys, exp: Date.now() + 3_600_000 };
  }
  const jwk = jwks.keys.find((k) => k.kid === header.kid);
  if (!jwk) throw new Error("kid");
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64urlToBytes(s), new TextEncoder().encode(`${h}.${p}`));
  if (!ok) throw new Error("signature");
  const claims = JSON.parse(new TextDecoder().decode(b64urlToBytes(p)));
  const now = Math.floor(Date.now() / 1000);
  if (claims.aud !== projectId() || claims.iss !== `https://securetoken.google.com/${projectId()}` || !claims.sub || claims.exp < now || claims.iat > now + 300) throw new Error("claims");
  return claims;
}

const VIDEO_MAX_BYTES = 50 * 1024 * 1024;
const SAFE_PATH = /^[a-z0-9][a-z0-9._/-]*$/i;

/** Stores an uploaded image/video in R2. The SPA then registers it in the media library via `media.register`. */
async function uploadMedia(request: Request, env: Env, url: URL, auth: { uid: string; token: Record<string, any> }) {
  await requireAdmin({ auth } as never, "media.write");
  if (!env.MEDIA) throw Object.assign(new Error("Media storage isn't configured."), { code: "failed-precondition", httpErrorCode: { status: 400 } });
  const path = url.searchParams.get("path") ?? "";
  const type = (request.headers.get("content-type") ?? "").split(";")[0]!.trim();
  const isVideo = ACCEPTED_VIDEO_TYPES.includes(type);
  const bad = (m: string) => Object.assign(new Error(m), { code: "invalid-argument", httpErrorCode: { status: 400 } });
  if (!SAFE_PATH.test(path) || path.includes("..") || path.length > 300 || !MEDIA_FOLDERS.some((f) => path.startsWith(`${f}/`))) throw bad("Invalid upload path.");
  if (!ACCEPTED_IMAGE_TYPES.includes(type) && !isVideo) throw bad("That file type isn't allowed.");
  const body = await request.arrayBuffer();
  if (body.byteLength === 0) throw bad("The file is empty.");
  if (body.byteLength > (isVideo ? VIDEO_MAX_BYTES : MEDIA_MAX_BYTES * 3)) throw bad("That file is too large.");
  await env.MEDIA.put(path, body, { httpMetadata: { contentType: type, cacheControl: "public, max-age=31536000, immutable" } });
  const base = String(env["MEDIA_PUBLIC_BASE"] || url.origin).replace(/\/$/, "");
  return { url: `${base}/media/${path}`, size: body.byteLength };
}

/** Public, long-cached media delivery straight from R2 (supports Range for video). */
async function serveMedia(request: Request, env: Env, key: string): Promise<Response> {
  if (!env.MEDIA || !SAFE_PATH.test(key) || key.includes("..") || (request.method !== "GET" && request.method !== "HEAD")) return new Response("Not found", { status: 404 });
  const ranged = request.headers.has("range");
  const obj = await env.MEDIA.get(key, ranged ? { range: request.headers } : undefined);
  if (!obj) return new Response("Not found", { status: 404 });
  const h = new Headers();
  obj.writeHttpMetadata(h);
  h.set("etag", obj.httpEtag);
  h.set("accept-ranges", "bytes");
  h.set("access-control-allow-origin", "*");
  h.set("x-content-type-options", "nosniff");
  const status = ranged && obj.range ? 206 : 200;
  if (status === 206 && "offset" in obj.range) h.set("content-range", `bytes ${obj.range.offset}-${(obj.range.offset ?? 0) + (obj.range.length ?? obj.size) - 1}/${obj.size}`);
  return new Response(request.method === "HEAD" ? null : obj.body, { status, headers: h });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    setBucket(env.MEDIA);
    if (url.pathname.startsWith("/media/")) return serveMedia(request, env, decodeURIComponent(url.pathname.slice(7)));
    if (url.pathname !== "/api/admin" && url.pathname !== "/api/upload") return err(404, "not-found", "Not found.");
    if (request.method !== "POST") return err(405, "invalid-argument", "Use POST.");
    try {
      configure(env);
      const bearer = /^Bearer (.+)$/.exec(request.headers.get("authorization") ?? "")?.[1];
      if (!bearer) return err(401, "unauthenticated", "Please sign in again.");
      let claims: Record<string, any>;
      try {
        claims = await verifyIdToken(bearer);
      } catch {
        return err(401, "unauthenticated", "Please sign in again.");
      }
      const auth = { uid: String(claims["sub"]), token: claims };
      if (url.pathname === "/api/upload") return json({ result: await uploadMedia(request, env, url, auth) });
      const body = await request.json().catch(() => null);
      const result = await runAdminAction(body, auth);
      return json({ result });
    } catch (e) {
      if (e && typeof e === "object" && "httpErrorCode" in e) {
        const h = e as { code: string; message: string; details?: unknown; httpErrorCode: { status: number } };
        return err(h.httpErrorCode.status, h.code, h.message, h.details);
      }
      console.error("admin api error", e instanceof Error ? e.message : String(e));
      return err(500, "internal", "Something went wrong. Please try again.");
    }
  },

  /** Cron trigger (every 15 minutes): publishes scheduled content and expires campaigns. */
  async scheduled(_event: unknown, env: Env) {
    configure(env);
    console.log("schedules", await runSchedules());
  },
};
