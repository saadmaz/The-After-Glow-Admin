/** Text helpers shared by the SPA and Cloud Functions. */

export function slugify(input: string): string {
  return input
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

export const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Sri Lankan phone numbers → digits with country code, e.g. "077 123 4567" → "94771234567". */
export function normalizePhone(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  if (digits.startsWith("94")) return digits;
  if (digits.startsWith("0")) return `94${digits.slice(1)}`;
  if (digits.length === 9) return `94${digits}`;
  return digits;
}

const MAX_TOKENS = 120;

/**
 * Tokens for Firestore `array-contains` search. Words are indexed with prefixes (≥2 chars) so
 * "radi" finds "Radiant". Phone numbers are indexed in several common forms.
 */
export function searchTokens(input: {
  words?: (string | null | undefined)[];
  exact?: (string | null | undefined)[];
  phones?: (string | null | undefined)[];
}): string[] {
  const out = new Set<string>();
  for (const w of input.words ?? []) {
    if (!w) continue;
    for (const word of w.toLowerCase().split(/[^a-z0-9@.]+/)) {
      if (word.length < 2) continue;
      for (let i = 2; i <= Math.min(word.length, 15); i++) out.add(word.slice(0, i));
    }
  }
  for (const e of input.exact ?? []) if (e) out.add(e.toLowerCase().trim());
  for (const p of input.phones ?? []) {
    if (!p) continue;
    const n = normalizePhone(p);
    out.add(n);
    if (n.startsWith("94")) out.add(`0${n.slice(2)}`);
    out.add(n.slice(-9));
  }
  return [...out].slice(0, MAX_TOKENS);
}

/** Normalise a user's search box input into the token we query with. */
export function searchQueryToken(q: string): string | null {
  const t = q.trim().toLowerCase();
  if (!t) return null;
  if (/^[+\d\s-]{7,}$/.test(t)) return normalizePhone(t);
  return t.split(/\s+/)[0]!.slice(0, 15);
}

export function formatLKR(n: number | null | undefined): string {
  if (n == null) return "—";
  return `LKR ${n.toLocaleString("en-US")}`;
}

/**
 * Tidies a typed expiry into the stored "MM / YYYY" form: "3/2027", "03-2027" and "03 / 2027" all become
 * "03 / 2027". Anything else is returned trimmed but unchanged, so validation can flag it.
 */
export function normalizeExpiry(input: string): string {
  const t = input.trim();
  const m = /^(\d{1,2})\s*[/.-]\s*(\d{4})$/.exec(t);
  if (!m) return t;
  const month = Number(m[1]);
  return month >= 1 && month <= 12 ? `${String(month).padStart(2, "0")} / ${m[2]}` : t;
}

export function estimateReadingMinutes(wordCount: number): number {
  return Math.max(1, Math.round(wordCount / 220));
}

/** The business runs on Sri Lanka time. */
export const BUSINESS_TIME_ZONE = "Asia/Colombo";

/** `yyyy-mm-dd` for the business day containing `d` (used as the dashboard stats document ID). */
export function businessDay(d: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: BUSINESS_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

/** Firestore map keys (stats breakdowns) can't contain these characters. */
export const statsMapKey = (k: string) => k.replace(/[.~*/[\]]/g, "_");
