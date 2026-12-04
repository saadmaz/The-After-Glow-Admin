import { configure, projectId } from "./google";
import { runAdminAction } from "./handler";
import { runSchedules } from "../functions/src/scheduled/publishing";

type Env = Record<string, unknown> & { ASSETS: { fetch: (r: Request) => Promise<Response> } };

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

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname !== "/api/admin") return err(404, "not-found", "Not found.");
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
      const body = await request.json().catch(() => null);
      const result = await runAdminAction(body, { uid: String(claims["sub"]), token: claims });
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
