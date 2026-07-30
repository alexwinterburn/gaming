import type { Prisma, UserRole } from "@prisma/client";
import { prisma, type Db } from "./db";

export type AuditInput = {
  actorId?: string | null;
  actorRole?: UserRole | null;
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
  before?: unknown;
  after?: unknown;
  reason?: string | null;
  ip?: string | null;
  userAgent?: string | null;
};

/**
 * Writes an append-only audit record.
 *
 * Pass the transaction client when the audited change and its log entry must
 * commit together — for anything touching money, they must.
 */
export async function audit(input: AuditInput, db: Db = prisma): Promise<void> {
  await db.auditLog.create({
    data: {
      actorId: input.actorId ?? null,
      actorRole: input.actorRole ?? null,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId,
      summary: input.summary,
      before: input.before === undefined ? undefined : (sanitise(input.before) as Prisma.InputJsonValue),
      after: input.after === undefined ? undefined : (sanitise(input.after) as Prisma.InputJsonValue),
      reason: input.reason ?? null,
      ip: input.ip ?? null,
      userAgent: input.userAgent ?? null,
    },
  });
}

const REDACTED = "[redacted]";
const SENSITIVE = /^(password|passwordhash|token|accesstoken|refreshtoken|secret|apikey|ssn|taxid|iban|accountnumber|cardnumber|cvv)/i;

/**
 * Audit payloads are diffs of real records, so they can pick up credentials by
 * accident. Strip anything that looks sensitive, and make BigInt serialisable.
 */
function sanitise(value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (typeof value === "bigint") return Number(value);
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(sanitise);
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SENSITIVE.test(k.replace(/_/g, "")) ? REDACTED : sanitise(v);
    }
    return out;
  }
  return value;
}

/** Convenience diff builder so callers log only what actually changed. */
export function diff<T extends Record<string, unknown>>(
  before: T,
  after: Partial<T>,
): { before: Partial<T>; after: Partial<T> } {
  const b: Partial<T> = {};
  const a: Partial<T> = {};
  for (const key of Object.keys(after) as (keyof T)[]) {
    if (before[key] !== after[key]) {
      b[key] = before[key];
      a[key] = after[key] as T[keyof T];
    }
  }
  return { before: b, after: a };
}
