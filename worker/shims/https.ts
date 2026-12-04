/** Stand-in for firebase-functions/v2/https: only the error type the action code throws. */
const STATUS: Record<string, number> = {
  "invalid-argument": 400, "failed-precondition": 400, "out-of-range": 400, unauthenticated: 401, "permission-denied": 403,
  "not-found": 404, "already-exists": 409, aborted: 409, "resource-exhausted": 429, internal: 500, unavailable: 503,
};
export class HttpsError extends Error {
  readonly httpErrorCode: { status: number; canonicalName: string };
  constructor(readonly code: string, message: string, readonly details?: unknown) {
    super(message);
    this.httpErrorCode = { status: STATUS[code] ?? 500, canonicalName: code.toUpperCase().replace(/-/g, "_") };
  }
}
export const onCall = () => undefined;
