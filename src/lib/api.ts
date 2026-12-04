import { useMutation, useQueryClient, type QueryKey } from "@tanstack/react-query";
import { toast } from "sonner";
import { auth } from "./firebase";

type ApiError = Error & { code: string };

/**
 * Calls a trusted admin action (functions/src/admin/registry.ts) on the Worker at /api/admin, which verifies
 * the caller's Firebase ID token. Errors carry the same `functions/<code>` codes the old callable used.
 */
export async function callAdmin<T = unknown>(action: string, data: unknown): Promise<T> {
  const user = auth.currentUser;
  if (!user) throw Object.assign(new Error("Please sign in again."), { code: "functions/unauthenticated" });
  let res: Response;
  try {
    res = await fetch("/api/admin", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${await user.getIdToken()}` },
      body: JSON.stringify({ action, data }),
    });
  } catch {
    throw Object.assign(new Error("Network error."), { code: "functions/unavailable" });
  }
  const body = (await res.json().catch(() => null)) as { result?: T; error?: { code: string; message: string } } | null;
  if (!res.ok || !body || body.error) {
    const code = body?.error?.code ?? "internal";
    throw Object.assign(new Error(body?.error?.message ?? "Something went wrong."), { code: `functions/${code}` }) as ApiError;
  }
  return body.result as T;
}

const FRIENDLY: Record<string, string> = {
  "functions/unauthenticated": "Your session has expired. Please sign in again.",
  "functions/permission-denied": "You don't have permission to do that.",
  "functions/unavailable": "The server couldn't be reached. Check your connection and try again.",
  "functions/deadline-exceeded": "That took too long. Please try again.",
  "functions/internal": "Something went wrong on the server. Please try again.",
  "permission-denied": "You don't have permission to view this.",
  "unavailable": "You're offline or the database is unreachable.",
  "failed-precondition": "This view needs a database index that hasn't been deployed yet.",
  "auth/invalid-credential": "Incorrect email or password.",
  "auth/too-many-requests": "Too many attempts. Wait a few minutes and try again.",
  "auth/user-disabled": "This account has been disabled.",
  "auth/network-request-failed": "Network error. Check your connection.",
  "storage/unauthorized": "You don't have permission to upload files.",
  "storage/canceled": "Upload cancelled.",
};

/** Converts Firebase errors into messages an admin can act on — never raw stack traces. */
export function errorMessage(e: unknown): string {
  const err = e as { code?: string; message?: string };
  const code = err?.code ?? "";
  // Callable HttpsErrors thrown deliberately by our functions carry a human message.
  const deliberate = ["functions/invalid-argument", "functions/not-found", "functions/failed-precondition", "functions/already-exists", "functions/permission-denied"];
  if (deliberate.includes(code) && err.message) return err.message;
  return FRIENDLY[code] ?? "Something went wrong. Please try again.";
}

/**
 * Mutation wrapper for admin actions: shows success/error toasts and invalidates cached queries so
 * lists refresh after a change.
 */
export function useAdminAction<TIn, TOut = unknown>(
  action: string,
  opts: { success?: string | ((out: TOut) => string) | false; invalidate?: QueryKey[] } = {},
) {
  const qc = useQueryClient();
  return useMutation<TOut, unknown, TIn>({
    mutationFn: (data) => callAdmin<TOut>(action, data),
    onSuccess: async (out) => {
      await Promise.all((opts.invalidate ?? []).map((k) => qc.invalidateQueries({ queryKey: k })));
      if (opts.success !== false) toast.success(typeof opts.success === "function" ? opts.success(out) : (opts.success ?? "Saved"));
    },
    onError: (e) => {
      toast.error(errorMessage(e));
    },
  });
}

export function downloadText(filename: string, content: string, type = "text/csv;charset=utf-8") {
  // BOM so Excel opens UTF-8 (Sinhala/Tamil names) correctly.
  const blob = new Blob(["﻿", content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
