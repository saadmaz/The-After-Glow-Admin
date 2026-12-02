import { createHash } from "node:crypto";
import { logger } from "firebase-functions";
import { Timestamp } from "firebase-admin/firestore";
import type { CallableRequest } from "firebase-functions/v2/https";
import { db } from "./firebase";
import { HttpsError } from "firebase-functions/v2/https";

/**
 * Salt for hashing caller IPs. Set RATE_LIMIT_SALT in functions/.env.<project> (not committed) or as a
 * secret. Raw IPs are never stored.
 */
const SALT = process.env["RATE_LIMIT_SALT"] ?? `afterglow:${process.env["GCLOUD_PROJECT"] ?? "local"}`;

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

/**
 * Privacy-preserving caller key. Uses the LAST X-Forwarded-For entry (appended by Google's front end,
 * so clients can't forge it), falling back to the socket address.
 */
export function clientKey(req: CallableRequest<unknown>): string {
  const raw = req.rawRequest as unknown as { headers?: Record<string, string | string[] | undefined>; ip?: string } | undefined;
  const xff = raw?.headers?.["x-forwarded-for"];
  const list = (Array.isArray(xff) ? xff.join(",") : xff ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const ip = list[list.length - 1] ?? raw?.ip ?? "unknown";
  return sha(`${SALT}:${ip}`).slice(0, 32);
}

/**
 * Sliding-window limiter on `rateLimits/{sha256(bucket)}`. Returns true when the call is allowed (and
 * records it). Fails CLOSED if Firestore errors, like the legacy limiter. Configure a Firestore TTL
 * policy on `rateLimits.expiresAt` so old buckets are deleted automatically.
 */
export async function rateLimit(bucket: string, windowSeconds: number, maxHits: number): Promise<boolean> {
  const ref = db.collection("rateLimits").doc(sha(bucket));
  try {
    return await db.runTransaction(async (tx) => {
      const now = Date.now();
      const snap = await tx.get(ref);
      const hits = ((snap.get("hits") as number[] | undefined) ?? []).filter((t) => t > now - windowSeconds * 1000);
      if (hits.length >= maxHits) return false;
      hits.push(now);
      tx.set(ref, { hits, expiresAt: Timestamp.fromMillis(now + windowSeconds * 1000) });
      return true;
    });
  } catch (e) {
    logger.error("rate limiter failed", e);
    return false;
  }
}

export async function enforceRateLimit(bucket: string, windowSeconds: number, maxHits: number) {
  if (!(await rateLimit(bucket, windowSeconds, maxHits)))
    throw new HttpsError("resource-exhausted", "Too many attempts. Please wait a few minutes and try again.");
}
