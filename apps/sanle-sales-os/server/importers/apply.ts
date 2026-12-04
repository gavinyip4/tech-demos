import { eq } from "drizzle-orm"
import type { Db } from "../db/client"
import {
  accounts,
  contactPoints,
  contacts,
  dataQualityIssues,
  importRuns,
  markets,
  sources,
  tradeRecords,
  type Confidence,
  type ContactKind,
} from "../db/schema"
import { findExistingAccount, preferImportKey } from "./dedupe"
import { normName } from "./names"
import type { Bundle } from "./types"

const CONF_RANK: Record<Confidence, number> = { verified: 3, probable: 2, unverified: 1 }

export function valueNorm(kind: ContactKind, value: string): string {
  if (kind === "email") return value.trim().toLowerCase()
  if (kind === "web") return value.trim().replace(/\/+$/, "")
  return value.replace(/\D/g, "")
}

export function applyBundle(db: Db, bundle: Bundle, meta: { adapter: string; sourceDir: string; dataOrigin: "real" | "sample" }) {
  const started = new Date().toISOString()
  const run = db
    .insert(importRuns)
    .values({
      marketCode: bundle.market.code,
      adapter: meta.adapter,
      sourceDir: meta.dataOrigin === "real" ? "(local, not stored)" : meta.sourceDir,
      status: "running",
      dataOrigin: meta.dataOrigin,
    })
    .returning()
    .get()

  const accountIds = new Map<string, string>()

  db.transaction((tx) => {
    tx.insert(markets)
      .values({
        code: bundle.market.code,
        nameZh: bundle.market.nameZh,
        nameEn: bundle.market.nameEn,
        region: bundle.market.region,
        isoNumeric: bundle.market.isoNumeric ?? null,
        language: bundle.market.language,
        status: bundle.market.status,
        priority: bundle.market.priority,
      })
      .onConflictDoUpdate({
        target: markets.code,
        set: {
          nameZh: bundle.market.nameZh,
          nameEn: bundle.market.nameEn,
          region: bundle.market.region,
          isoNumeric: bundle.market.isoNumeric ?? null,
          status: bundle.market.status,
          language: bundle.market.language,
        },
      })
      .run()

    for (const a of bundle.accounts) {
      const existing = findExistingAccount(tx as unknown as Db, {
        marketCode: bundle.market.code,
        importKey: a.importKey,
        name: a.name,
        legalId: a.legalId,
      })
      if (!existing) {
        const row = tx
          .insert(accounts)
          .values({
            marketCode: bundle.market.code,
            name: a.name,
            nameNorm: normName(a.name),
            legalId: a.legalId ?? null,
            legalIdType: a.legalIdType ?? null,
            entityType: a.entityType,
            productRoute: a.productRoute,
            website: a.website ?? null,
            address: a.address ?? null,
            city: a.city ?? null,
            tier: a.tier,
            ratingRaw: a.ratingRaw ?? null,
            tierLegacy: a.tierLegacy ?? null,
            score: a.score ?? null,
            scoreComponents: a.scoreComponents ?? null,
            light: a.light ?? null,
            summary: a.summary,
            entryPoint: a.entryPoint,
            warning: a.warning,
            tags: a.tags,
            stats: a.stats ?? null,
            dataOrigin: meta.dataOrigin,
            importKey: a.importKey,
            importRunId: run.id,
          })
          .returning()
          .get()
        accountIds.set(a.importKey, row.id)
      } else {
        const nextKey = preferImportKey(a.importKey, existing.importKey) ? a.importKey : existing.importKey
        const keyClash = tx
          .select()
          .from(accounts)
          .where(eq(accounts.importKey, nextKey))
          .all()
          .find((row) => row.marketCode === bundle.market.code && row.id !== existing.id)
        tx.update(accounts)
          .set({
            name: a.name,
            nameNorm: normName(a.name) || existing.nameNorm,
            legalId: a.legalId ?? existing.legalId,
            legalIdType: a.legalIdType ?? existing.legalIdType,
            entityType: a.entityType,
            productRoute: a.productRoute,
            website: a.website ?? existing.website,
            address: a.address ?? existing.address,
            city: a.city ?? existing.city,
            tier: a.tier,
            ratingRaw: a.ratingRaw ?? null,
            tierLegacy: a.tierLegacy ?? existing.tierLegacy,
            score: a.score ?? null,
            scoreComponents: a.scoreComponents ?? null,
            light: a.light ?? null,
            summary: a.summary,
            entryPoint: a.entryPoint,
            warning: a.warning,
            tags: [...new Set([...(existing.tags ?? []), ...a.tags])],
            stats: a.stats ?? existing.stats,
            importKey: keyClash ? existing.importKey : nextKey,
            importRunId: run.id,
            updatedAt: new Date().toISOString(),
          })
          .where(eq(accounts.id, existing.id))
          .run()
        accountIds.set(a.importKey, existing.id)
      }
    }

    tx.delete(tradeRecords).where(eq(tradeRecords.marketCode, bundle.market.code)).run()
    for (const t of bundle.trades) {
      tx.insert(tradeRecords)
        .values({
          marketCode: bundle.market.code,
          accountId: t.accountKey ? accountIds.get(t.accountKey) ?? null : null,
          importerName: t.importerName,
          date: t.date ?? null,
          exporter: t.exporter ?? null,
          origin: t.origin ?? null,
          description: t.description ?? null,
          hs: t.hs ?? null,
          qty: t.qty ?? null,
          unit: t.unit ?? null,
          qtyM2: t.qtyM2 ?? null,
          weightKg: t.weightKg ?? null,
          amountUsd: t.amountUsd ?? null,
          unitPriceUsd: t.unitPriceUsd ?? null,
          weightPriceUsd: t.weightPriceUsd ?? null,
          tradeTerm: t.tradeTerm ?? null,
          thicknessMm: t.thicknessMm ?? null,
          lengthMm: t.lengthMm ?? null,
          widthMm: t.widthMm ?? null,
          loadPort: t.loadPort ?? null,
          dischargePort: t.dischargePort ?? null,
          category: t.category ?? null,
          isTarget: t.isTarget,
          isDuplicate: t.isDuplicate,
          anomaly: t.anomaly ?? null,
          rawRow: t.rawRow ?? null,
          dataOrigin: meta.dataOrigin,
          importKey: t.importKey,
        })
        .run()
    }

    tx.delete(sources).where(eq(sources.marketCode, bundle.market.code)).run()
    for (const s of bundle.sources) {
      if (!s.url) continue
      tx.insert(sources)
        .values({
          marketCode: bundle.market.code,
          url: s.url.slice(0, 500),
          name: s.name,
          level: s.level,
          supports: s.supports,
          limits: s.limits,
          checkedAt: s.checkedAt ?? null,
        })
        .run()
    }

    const contactIds = new Map<string, string>()
    for (const p of bundle.points) {
      const accountId = accountIds.get(p.accountKey)
      if (!accountId) continue
      const norm = valueNorm(p.kind, p.value)
      if (!norm || (p.kind !== "web" && p.kind !== "email" && norm.length < 7)) continue
      if (p.kind === "email" && !p.value.includes("@")) continue
      let contactId = contactIds.get(accountId + p.roleTitle)
      if (!contactId) {
        const existingContact = tx
          .select()
          .from(contacts)
          .where(eq(contacts.accountId, accountId))
          .all()
          .find((c) => c.importKey === `import:${p.roleTitle}`)
        if (existingContact) contactId = existingContact.id
        else {
          const created = tx
            .insert(contacts)
            .values({
              accountId,
              name: null,
              roleTitle: p.roleTitle,
              kind: "company",
              note: `[import] ${p.note}`.slice(0, 500),
              importKey: `import:${p.roleTitle}`,
            })
            .returning()
            .get()
          contactId = created.id
        }
        contactIds.set(accountId + p.roleTitle, contactId)
      }
      const existingPoint = tx
        .select()
        .from(contactPoints)
        .where(eq(contactPoints.accountId, accountId))
        .all()
        .find((c) => c.kind === p.kind && c.valueNorm === norm)
      if (!existingPoint) {
        tx.insert(contactPoints)
          .values({
            accountId,
            contactId,
            kind: p.kind,
            value: p.value.trim(),
            valueNorm: norm,
            confidence: p.confidence,
            evidence: p.evidence,
            isGeneric: p.isGeneric,
            sourceUrl: p.sourceUrl ?? null,
            sourceName: p.sourceName ?? null,
            note: `[import] ${p.note}`.slice(0, 400),
            doNotContact: p.doNotContact,
            checkedAt: p.checkedAt ?? null,
          })
          .run()
      } else if (existingPoint.note.startsWith("[import]")) {
        const rank = CONF_RANK[p.confidence]
        const prev = CONF_RANK[existingPoint.confidence]
        tx.update(contactPoints)
          .set({
            confidence: rank >= prev ? p.confidence : existingPoint.confidence,
            evidence: p.evidence || existingPoint.evidence,
            doNotContact: existingPoint.doNotContact || p.doNotContact,
            sourceUrl: p.sourceUrl ?? existingPoint.sourceUrl,
            sourceName: p.sourceName ?? existingPoint.sourceName,
            isGeneric: p.isGeneric,
            checkedAt: p.checkedAt ?? existingPoint.checkedAt,
          })
          .where(eq(contactPoints.id, existingPoint.id))
          .run()
      }
    }

    const derived = deriveIssues(bundle)
    tx.delete(dataQualityIssues).where(eq(dataQualityIssues.marketCode, bundle.market.code)).run()
    for (const issue of [...bundle.issues, ...derived]) {
      tx.insert(dataQualityIssues)
        .values({
          importRunId: run.id,
          marketCode: bundle.market.code,
          accountId: issue.accountKey ? accountIds.get(issue.accountKey) ?? null : null,
          severity: issue.severity,
          kind: issue.kind,
          detail: scrub(issue.detail),
        })
        .run()
    }

    tx.update(importRuns)
      .set({
        status: "done",
        finishedAt: new Date().toISOString(),
        counts: {
          accounts: bundle.accounts.length,
          points: bundle.points.length,
          trades: bundle.trades.length,
          sources: bundle.sources.length,
          issues: bundle.issues.length + derived.length,
        },
      })
      .where(eq(importRuns.id, run.id))
      .run()
  })

  return { runId: run.id, started, accounts: accountIds.size, counts: { accounts: bundle.accounts.length, points: bundle.points.length, trades: bundle.trades.length } }
}

function deriveIssues(bundle: Bundle) {
  const byAccount = new Map<string, typeof bundle.points>()
  for (const p of bundle.points) {
    const list = byAccount.get(p.accountKey) ?? []
    list.push(p)
    byAccount.set(p.accountKey, list)
  }
  const issues: Bundle["issues"] = []
  const seen = new Map<string, string[]>()
  for (const a of bundle.accounts) {
    const points = (byAccount.get(a.importKey) ?? []).filter((p) => p.kind !== "web")
    const usable = points.filter((p) => !p.doNotContact)
    if (a.tier === "X") {
      issues.push({ severity: "info", kind: "isolated", accountKey: a.importKey, detail: `${a.name}：已隔离（竞品、物流或非目标货描），不进入外联队列` })
      continue
    }
    if (usable.length === 0) {
      issues.push({ severity: "high", kind: "missing_contact", accountKey: a.importKey, detail: `${a.name}：没有可用的邮箱、电话或 WhatsApp` })
    } else if (usable.every((p) => p.confidence === "unverified")) {
      issues.push({ severity: "medium", kind: "unverified_only", accountKey: a.importKey, detail: `${a.name}：联系点都还没核实，审批默认拦住` })
    }
    for (const p of points) {
      const key = `${p.kind}:${valueNorm(p.kind, p.value)}`
      const names = seen.get(key) ?? []
      names.push(a.name)
      seen.set(key, names)
    }
  }
  for (const [key, names] of seen) {
    const unique = [...new Set(names)]
    if (unique.length > 1 && !key.endsWith(":")) {
      issues.push({ severity: "medium", kind: "shared_point", detail: `同一个${key.startsWith("email") ? "邮箱" : "号码"}出现在 ${unique.length} 家：${unique.join("、")}（值已隐藏）` })
    }
  }
  return issues
}

function scrub(text: string): string {
  return text
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "（邮箱已隐藏）")
    .replace(/\+\d[\d\s()-]{6,}\d/g, "（号码已隐藏）")
}
