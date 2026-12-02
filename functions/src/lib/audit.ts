import { FieldValue, type Transaction } from "firebase-admin/firestore";
import { col } from "./firebase";
import type { AdminContext } from "./context";

export type AuditEntry = {
  action: string;
  targetType: string;
  targetId: string;
  summary: string;
  changes?: Record<string, { from: unknown; to: unknown }> | null;
};

function record(ctx: AdminContext, e: AuditEntry) {
  return {
    actorId: ctx.uid,
    actorEmail: ctx.email,
    actorRole: ctx.role,
    action: e.action,
    targetType: e.targetType,
    targetId: e.targetId,
    summary: e.summary.slice(0, 500),
    changes: e.changes ?? null,
    createdAt: FieldValue.serverTimestamp(),
  };
}

/** Audit logs are append-only: written here, never updated, and never writable from clients. */
export async function audit(ctx: AdminContext, e: AuditEntry) {
  await col.audit().add(record(ctx, e));
}

export function auditTx(tx: Transaction, ctx: AdminContext, e: AuditEntry) {
  tx.set(col.audit().doc(), record(ctx, e));
}

/** Shallow diff of selected fields for the audit "changes" summary. Never pass customer PII here. */
export function diff(before: Record<string, unknown> | undefined, after: Record<string, unknown>, fields: string[]) {
  const out: Record<string, { from: unknown; to: unknown }> = {};
  for (const f of fields) {
    const a = before?.[f] ?? null;
    const b = after[f] ?? null;
    if (JSON.stringify(a) !== JSON.stringify(b)) out[f] = { from: a, to: b };
  }
  return Object.keys(out).length ? out : null;
}
