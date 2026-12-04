import type { Db } from "../db/client"
import { auditLog } from "../db/schema"

export type AuditEntry = {
  entityType: string
  entityId: string
  action: string
  before?: unknown
  after?: unknown
  note?: string
  actor?: string
}

export function audit(db: Db, e: AuditEntry) {
  db.insert(auditLog)
    .values({
      entityType: e.entityType,
      entityId: e.entityId,
      action: e.action,
      before: e.before ?? null,
      after: e.after ?? null,
      note: e.note ?? null,
      actor: e.actor ?? "Gavin",
    })
    .run()
}

/** 只保留发生变化的字段，审计日志保持可读 */
export function diffFields<T extends Record<string, unknown>>(before: T, after: Partial<T>) {
  const b: Record<string, unknown> = {}
  const a: Record<string, unknown> = {}
  for (const k of Object.keys(after)) {
    if (JSON.stringify(before[k]) !== JSON.stringify(after[k])) {
      b[k] = before[k]
      a[k] = after[k]
    }
  }
  return { before: b, after: a, changed: Object.keys(a).length > 0 }
}
