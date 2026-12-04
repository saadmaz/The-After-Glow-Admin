/**
 * Minimal Google REST plumbing for the Cloudflare Worker: service-account auth plus the Firestore and
 * Identity Toolkit base URLs. Works on the free Firebase (Spark) plan: nothing here needs Cloud Functions.
 * Set FIRESTORE_EMULATOR_HOST / AUTH_EMULATOR_HOST to talk to the local emulators (tests).
 */
type ServiceAccount = { client_email: string; private_key: string; project_id?: string };
type Config = { projectId: string; sa: ServiceAccount | null; fsEmulator: string | null; authEmulator: string | null };

let config: Config | null = null;
let cached: { token: string; exp: number } | null = null;

export class GoogleError extends Error {
  constructor(readonly status: number, readonly body: any, url: string) {
    super(`Google API ${status} for ${url}: ${typeof body === "string" ? body : JSON.stringify(body)?.slice(0, 300)}`);
  }
  get aborted() {
    return this.status === 409 || this.body?.error?.status === "ABORTED";
  }
}

export function configure(env: Record<string, unknown>) {
  if (config) return;
  const raw = String(env["FIREBASE_SERVICE_ACCOUNT"] ?? "").trim();
  let sa: ServiceAccount | null = null;
  if (raw) sa = JSON.parse(raw.startsWith("{") ? raw : atob(raw));
  const projectId = String(env["FIREBASE_PROJECT_ID"] ?? sa?.project_id ?? "");
  if (!projectId) throw new Error("FIREBASE_PROJECT_ID is not configured");
  const fsEmulator = (env["FIRESTORE_EMULATOR_HOST"] as string) || null;
  const authEmulator = (env["AUTH_EMULATOR_HOST"] as string) || null;
  if (!sa && !fsEmulator) throw new Error("FIREBASE_SERVICE_ACCOUNT is not configured");
  config = { projectId, sa, fsEmulator, authEmulator };
}

export const projectId = () => config!.projectId;
export const firestoreRoot = () => `projects/${config!.projectId}/databases/(default)/documents`;
export const firestoreBase = () => (config!.fsEmulator ? `http://${config!.fsEmulator}/v1/${firestoreRoot()}` : `https://firestore.googleapis.com/v1/${firestoreRoot()}`);
export const identityBase = () =>
  config!.authEmulator
    ? `http://${config!.authEmulator}/identitytoolkit.googleapis.com/v1/projects/${config!.projectId}`
    : `https://identitytoolkit.googleapis.com/v1/projects/${config!.projectId}`;

const b64url = (b: ArrayBuffer | string) => {
  const bytes = typeof b === "string" ? new TextEncoder().encode(b) : new Uint8Array(b);
  let s = "";
  for (const x of bytes) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

async function accessToken(): Promise<string> {
  const c = config!;
  if (!c.sa) return "owner";
  const now = Math.floor(Date.now() / 1000);
  if (cached && cached.exp - 60 > now) return cached.token;
  const pem = c.sa.private_key.replace(/-----[A-Z ]+-----/g, "").replace(/\s+/g, "");
  const der = Uint8Array.from(atob(pem), (ch) => ch.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const head = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claim = b64url(
    JSON.stringify({ iss: c.sa.client_email, scope: "https://www.googleapis.com/auth/cloud-platform", aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 }),
  );
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(`${head}.${claim}`));
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${head}.${claim}.${b64url(sig)}` }),
  });
  if (!res.ok) throw new GoogleError(res.status, await res.text(), "oauth2 token");
  const json = (await res.json()) as { access_token: string; expires_in: number };
  cached = { token: json.access_token, exp: now + json.expires_in };
  return json.access_token;
}

export async function gfetch<T = any>(url: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(url, {
    method: init.method ?? (init.body === undefined ? "GET" : "POST"),
    headers: { authorization: `Bearer ${await accessToken()}`, "content-type": "application/json" },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const text = await res.text();
  let body: any = text;
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    /* keep text */
  }
  if (!res.ok) throw new GoogleError(res.status, body, url);
  return body as T;
}
