import { and, eq } from "drizzle-orm"
import type { Db } from "../db/client"
import {
  accounts,
  auditLog,
  contactPoints,
  contacts,
  dataQualityIssues,
  deals,
  enrollments,
  inboundMessages,
  interactions,
  opportunities,
  orders,
  quotes,
  researchItems,
  tasks,
  tradeRecords,
  type Confidence,
} from "../db/schema"
import { normName } from "./names"

const CONF_RANK: Record<Confidence, number> = { verified: 3, probable: 2, unverified: 1 }

export type DedupeGroup = {
  marketCode: string
  nameNorm: string
  name: string
  count: number
  ids: string[]
  keys: string[]
}

export type DedupeResult = {
  dryRun: boolean
  before: number
  after: number
  groups: number
  merged: number
  removed: number
  samples: { marketCode: string; name: string; keptKey: string; droppedKeys: string[] }[]
}

/** Prefer RUC / customer-id keys over bare name: keys; keep richer CRM state. */
export function accountKeepScore(row: typeof accounts.$inferSelect, pointCount = 0, tradeCount = 0): number {
  let score = 0
  if (row.legalId) score += 40
  if (row.importKey.startsWith("ruc:")) score += 30
  else if (/^(GH|KE)-/i.test(row.importKey)) score += 25
  else if (row.importKey.startsWith("name:")) score += 5
  else score += 10
  if (row.stage && row.stage !== "待开发") score += 8
  if (row.ownerId) score += 4
  if (row.stockCheck !== "pending") score += 3
  if (row.website) score += 2
  if (row.summary) score += Math.min(4, Math.floor(row.summary.length / 200))
  score += Math.min(10, pointCount)
  score += Math.min(8, Math.floor(tradeCount / 10))
  // Older row wins ties → stable survivor across re-runs
  score += Math.max(0, 2 - Date.parse(row.createdAt) / 1e15)
  return score
}

export function listDuplicateGroups(db: Db, origin: "real" | "sample" | "all" = "real"): DedupeGroup[] {
  const rows = db
    .select()
    .from(accounts)
    .all()
    .filter((row) => (origin === "all" ? true : row.dataOrigin === origin))
  const buckets = new Map<string, typeof rows>()
  for (const row of rows) {
    const key = `${row.marketCode}::${row.nameNorm || normName(row.name)}`
    const list = buckets.get(key) ?? []
    list.push(row)
    buckets.set(key, list)
  }
  const groups: DedupeGroup[] = []
  for (const list of buckets.values()) {
    if (list.length < 2) continue
    groups.push({
      marketCode: list[0].marketCode,
      nameNorm: list[0].nameNorm || normName(list[0].name),
      name: list[0].name,
      count: list.length,
      ids: list.map((r) => r.id),
      keys: list.map((r) => r.importKey),
    })
  }
  return groups.sort((a, b) => b.count - a.count || a.marketCode.localeCompare(b.marketCode))
}

export function dedupeAccounts(
  db: Db,
  options: { dryRun?: boolean; origin?: "real" | "sample" | "all" } = {},
): DedupeResult {
  const dryRun = options.dryRun === true
  const origin = options.origin ?? "real"
  const before = db
    .select()
    .from(accounts)
    .all()
    .filter((row) => (origin === "all" ? true : row.dataOrigin === origin)).length
  const groups = listDuplicateGroups(db, origin)
  const samples: DedupeResult["samples"] = []
  let removed = 0

  if (dryRun) {
    for (const group of groups.slice(0, 12)) {
      const rows = group.ids.map((id) => db.select().from(accounts).where(eq(accounts.id, id)).get()!).filter(Boolean)
      const ranked = rankAccounts(db, rows)
      samples.push({
        marketCode: group.marketCode,
        name: ranked[0]?.name ?? group.name,
        keptKey: ranked[0]?.importKey ?? "",
        droppedKeys: ranked.slice(1).map((r) => r.importKey),
      })
    }
    return {
      dryRun: true,
      before,
      after: before - groups.reduce((sum, g) => sum + (g.count - 1), 0),
      groups: groups.length,
      merged: groups.length,
      removed: groups.reduce((sum, g) => sum + (g.count - 1), 0),
      samples,
    }
  }

  db.transaction((tx) => {
    for (const group of groups) {
      const rows = group.ids
        .map((id) => tx.select().from(accounts).where(eq(accounts.id, id)).get())
        .filter((row): row is NonNullable<typeof row> => !!row)
      if (rows.length < 2) continue
      const ranked = rankAccounts(tx as unknown as Db, rows)
      const keep = ranked[0]
      const drop = ranked.slice(1)
      for (const loser of drop) mergeAccountInto(tx as unknown as Db, keep.id, loser.id)
      polishKeeper(tx as unknown as Db, keep.id, drop)
      samples.push({
        marketCode: keep.marketCode,
        name: keep.name,
        keptKey: tx.select().from(accounts).where(eq(accounts.id, keep.id)).get()?.importKey ?? keep.importKey,
        droppedKeys: drop.map((r) => r.importKey),
      })
      removed += drop.length
      tx.insert(auditLog)
        .values({
          actor: "系统",
          entityType: "account",
          entityId: keep.id,
          action: "dedupe",
          before: { dropped: drop.map((r) => ({ id: r.id, importKey: r.importKey })) },
          after: { kept: keep.id, nameNorm: keep.nameNorm },
          note: `合并同名客户 ${keep.name}（${keep.marketCode}）`,
        })
        .run()
    }
  })

  const after = db
    .select()
    .from(accounts)
    .all()
    .filter((row) => (origin === "all" ? true : row.dataOrigin === origin)).length

  return {
    dryRun: false,
    before,
    after,
    groups: groups.length,
    merged: groups.length,
    removed,
    samples: samples.slice(0, 12),
  }
}

function rankAccounts(db: Db, rows: (typeof accounts.$inferSelect)[]) {
  const points = db.select().from(contactPoints).all()
  const trades = db.select().from(tradeRecords).all()
  return [...rows].sort((a, b) => {
    const sa = accountKeepScore(
      a,
      points.filter((p) => p.accountId === a.id).length,
      trades.filter((t) => t.accountId === a.id).length,
    )
    const sb = accountKeepScore(
      b,
      points.filter((p) => p.accountId === b.id).length,
      trades.filter((t) => t.accountId === b.id).length,
    )
    if (sb !== sa) return sb - sa
    return a.createdAt.localeCompare(b.createdAt)
  })
}

function polishKeeper(db: Db, keepId: string, dropped: (typeof accounts.$inferSelect)[]) {
  const keep = db.select().from(accounts).where(eq(accounts.id, keepId)).get()
  if (!keep) return
  let legalId = keep.legalId
  let legalIdType = keep.legalIdType
  let importKey = keep.importKey
  let website = keep.website
  let address = keep.address
  let city = keep.city
  let ownerId = keep.ownerId
  let notes = keep.notes
  let stage = keep.stage
  let stockCheck = keep.stockCheck
  const tags = new Set(keep.tags ?? [])
  for (const row of dropped) {
    if (!legalId && row.legalId) {
      legalId = row.legalId
      legalIdType = row.legalIdType
    }
    if (preferImportKey(row.importKey, importKey)) importKey = row.importKey
    website = website || row.website
    address = address || row.address
    city = city || row.city
    ownerId = ownerId || row.ownerId
    if ((!notes || notes.length < (row.notes?.length ?? 0)) && row.notes) notes = row.notes
    if (stage === "待开发" && row.stage !== "待开发") stage = row.stage
    if (stockCheck === "pending" && row.stockCheck !== "pending") stockCheck = row.stockCheck
    for (const tag of row.tags ?? []) tags.add(tag)
  }
  // Avoid unique collisions if somehow another survivor already holds the preferred key
  const clash = db
    .select()
    .from(accounts)
    .where(and(eq(accounts.marketCode, keep.marketCode), eq(accounts.importKey, importKey)))
    .all()
    .find((row) => row.id !== keepId)
  if (clash) importKey = keep.importKey
  db.update(accounts)
    .set({
      legalId,
      legalIdType,
      importKey,
      website,
      address,
      city,
      ownerId,
      notes,
      stage,
      stockCheck,
      tags: [...tags],
      nameNorm: keep.nameNorm || normName(keep.name),
      updatedAt: new Date().toISOString(),
    })
    .where(eq(accounts.id, keepId))
    .run()
}

export function preferImportKey(candidate: string, current: string): boolean {
  const rank = (key: string) => {
    if (key.startsWith("ruc:")) return 40
    if (/^(GH|KE)-/i.test(key)) return 35
    if (key.startsWith("name:")) return 10
    return 20
  }
  return rank(candidate) > rank(current)
}

function mergeAccountInto(db: Db, keepId: string, loseId: string) {
  if (keepId === loseId) return
  const keepPoints = db.select().from(contactPoints).where(eq(contactPoints.accountId, keepId)).all()
  const losePoints = db.select().from(contactPoints).where(eq(contactPoints.accountId, loseId)).all()
  for (const point of losePoints) {
    const dup = keepPoints.find((p) => p.kind === point.kind && p.valueNorm === point.valueNorm)
    if (dup) {
      const better = CONF_RANK[point.confidence] > CONF_RANK[dup.confidence]
      if (better) {
        db.update(contactPoints)
          .set({
            confidence: point.confidence,
            evidence: point.evidence || dup.evidence,
            sourceUrl: point.sourceUrl ?? dup.sourceUrl,
            sourceName: point.sourceName ?? dup.sourceName,
            doNotContact: dup.doNotContact || point.doNotContact,
            checkedAt: point.checkedAt ?? dup.checkedAt,
          })
          .where(eq(contactPoints.id, dup.id))
          .run()
      }
      // Clear optional FKs before delete so merge still works if foreign_keys=ON.
      db.update(tasks).set({ contactPointId: null }).where(eq(tasks.contactPointId, point.id)).run()
      db.delete(contactPoints).where(eq(contactPoints.id, point.id)).run()
    } else {
      db.update(contactPoints).set({ accountId: keepId }).where(eq(contactPoints.id, point.id)).run()
      keepPoints.push({ ...point, accountId: keepId })
    }
  }

  const keepContacts = db.select().from(contacts).where(eq(contacts.accountId, keepId)).all()
  const loseContacts = db.select().from(contacts).where(eq(contacts.accountId, loseId)).all()
  for (const contact of loseContacts) {
    const dup = keepContacts.find((c) => c.importKey === contact.importKey)
    if (dup) {
      db.update(contactPoints)
        .set({ contactId: dup.id })
        .where(and(eq(contactPoints.accountId, keepId), eq(contactPoints.contactId, contact.id)))
        .run()
      db.update(enrollments).set({ contactId: dup.id }).where(eq(enrollments.contactId, contact.id)).run()
      db.update(interactions).set({ contactId: dup.id }).where(eq(interactions.contactId, contact.id)).run()
      db.delete(contacts).where(eq(contacts.id, contact.id)).run()
    } else {
      db.update(contacts).set({ accountId: keepId }).where(eq(contacts.id, contact.id)).run()
      keepContacts.push({ ...contact, accountId: keepId })
    }
  }

  reassignNullable(db, researchItems, keepId, loseId, "research_import")
  // Trade import keys are market-scoped; skip losers that would collide on unique (market, import_key).
  const keepTradeKeys = new Set(
    db
      .select()
      .from(tradeRecords)
      .where(eq(tradeRecords.accountId, keepId))
      .all()
      .map((row) => row.importKey),
  )
  for (const trade of db.select().from(tradeRecords).where(eq(tradeRecords.accountId, loseId)).all()) {
    if (keepTradeKeys.has(trade.importKey)) db.delete(tradeRecords).where(eq(tradeRecords.id, trade.id)).run()
    else db.update(tradeRecords).set({ accountId: keepId }).where(eq(tradeRecords.id, trade.id)).run()
  }
  db.update(enrollments).set({ accountId: keepId }).where(eq(enrollments.accountId, loseId)).run()
  db.update(tasks).set({ accountId: keepId }).where(eq(tasks.accountId, loseId)).run()
  db.update(interactions).set({ accountId: keepId }).where(eq(interactions.accountId, loseId)).run()
  db.update(deals).set({ accountId: keepId }).where(eq(deals.accountId, loseId)).run()
  db.update(quotes).set({ accountId: keepId }).where(eq(quotes.accountId, loseId)).run()
  db.update(orders).set({ accountId: keepId }).where(eq(orders.accountId, loseId)).run()
  db.update(opportunities).set({ accountId: keepId }).where(eq(opportunities.accountId, loseId)).run()
  db.update(inboundMessages).set({ accountId: keepId }).where(eq(inboundMessages.accountId, loseId)).run()
  db.update(dataQualityIssues).set({ accountId: keepId }).where(eq(dataQualityIssues.accountId, loseId)).run()

  db.delete(accounts).where(eq(accounts.id, loseId)).run()
}

function reassignNullable(
  db: Db,
  table: typeof researchItems,
  keepId: string,
  loseId: string,
  _uniqueHint: string,
) {
  const keepRows = db.select().from(table).where(eq(table.accountId, keepId)).all()
  const loseRows = db.select().from(table).where(eq(table.accountId, loseId)).all()
  for (const row of loseRows) {
    const dup = keepRows.find((r) => r.importKey === row.importKey)
    if (dup) db.delete(table).where(eq(table.id, row.id)).run()
    else db.update(table).set({ accountId: keepId }).where(eq(table.id, row.id)).run()
  }
}

/** Used by apply.ts when an incoming row should attach to an existing company. */
export function findExistingAccount(
  db: Db,
  input: { marketCode: string; importKey: string; name: string; legalId?: string | null },
) {
  const marketRows = db.select().from(accounts).where(eq(accounts.marketCode, input.marketCode)).all()
  const byKey = marketRows.find((row) => row.importKey === input.importKey)
  if (byKey) return byKey
  if (input.legalId) {
    const byLegal = marketRows.find((row) => row.legalId && row.legalId === input.legalId)
    if (byLegal) return byLegal
  }
  const targetNorm = normName(input.name)
  if (!targetNorm) return null
  return marketRows.find((row) => (row.nameNorm || normName(row.name)) === targetNorm) ?? null
}
