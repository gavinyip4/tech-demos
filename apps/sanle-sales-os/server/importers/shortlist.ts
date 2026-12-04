import { eq } from "drizzle-orm"
import * as XLSX from "xlsx"
import { HttpError } from "../actions"
import type { Db } from "../db/client"
import { accounts, settings } from "../db/schema"
import type { Confidence } from "../db/schema"
import { applyBundle } from "./apply"
import type { AccountIn, Bundle, IssueIn, MarketIn, PointIn } from "./types"

type Row = Record<string, string>

const MARKETS: Record<string, MarketIn> = {
  GH: { code: "GH", nameZh: "加纳", nameEn: "Ghana", region: "西非", isoNumeric: "288", language: "en", status: "active", priority: 20 },
  KE: { code: "KE", nameZh: "肯尼亚", nameEn: "Kenya", region: "东非", isoNumeric: "404", language: "en", status: "active", priority: 21 },
}

/** 公共邮箱只说明公司入口，不是已核实的个人买家。具名工作邮箱最高到「较可能」。 */
export function shortlistConfidence(recipientType: string): { confidence: Confidence; isGeneric: boolean } {
  const generic = /公共/.test(recipientType)
  if (!recipientType.trim()) return { confidence: "unverified", isGeneric: true }
  return { confidence: "probable", isGeneric: generic }
}

export function buildShortlistBundles(file: string): Bundle[] {
  const wb = XLSX.readFile(file, { cellDates: true })
  const sheet = wb.Sheets["开发信导入"] ?? wb.Sheets[wb.SheetNames[0]]
  if (!sheet) throw new HttpError("名单里没有工作表", 400)
  const rows = XLSX.utils.sheet_to_json<Row>(sheet, { defval: "", raw: false }).filter((row) => row.customerId || row.company)
  const groups = new Map<string, Row[]>()
  const skipped: IssueIn[] = []
  for (const row of rows) {
    const code = marketCode(row.country ?? "", row.customerId ?? "")
    if (!code) {
      skipped.push({ severity: "high", kind: "market", detail: `${row.company || row.customerId || "一行"}：国家不在加纳/肯尼亚，没有入库` })
      continue
    }
    const list = groups.get(code) ?? []
    list.push(row)
    groups.set(code, list)
  }
  return [...groups.entries()].map(([code, list]) => toBundle(MARKETS[code], list, code === "GH" ? skipped : []))
}

export function importShortlist(db: Db, file: string) {
  const bundles = buildShortlistBundles(file)
  const applied = bundles.map((bundle) => applyBundle(db, bundle, { adapter: "shortlist-2026-12", sourceDir: file, dataOrigin: "real" }))
  for (const bundle of bundles) {
    for (const account of bundle.accounts) {
      const row = db.select().from(accounts).where(eq(accounts.importKey, account.importKey)).all().find((item) => item.marketCode === bundle.market.code)
      if (row && !row.ownerId) db.update(accounts).set({ ownerId: "owner-gavin" }).where(eq(accounts.id, row.id)).run()
    }
  }
  db.insert(settings).values({ key: "externalSendEnabled", value: false }).onConflictDoUpdate({ target: settings.key, set: { value: false } }).run()
  return {
    externalSendEnabled: false,
    markets: bundles.map((bundle, index) => ({
      code: bundle.market.code,
      nameZh: bundle.market.nameZh,
      accounts: bundle.accounts.length,
      points: bundle.points.length,
      generic: bundle.points.filter((point) => point.isGeneric).length,
      verified: bundle.points.filter((point) => point.confidence === "verified").length,
      backupHeld: bundle.points.filter((point) => point.doNotContact).length,
      runId: applied[index]?.runId,
    })),
  }
}

function toBundle(market: MarketIn, rows: Row[], extraIssues: IssueIn[]): Bundle {
  const byAccount = new Map<string, Row[]>()
  for (const row of rows) {
    const key = row.customerId || row.company
    const list = byAccount.get(key) ?? []
    list.push(row)
    byAccount.set(key, list)
  }
  const accountsOut: AccountIn[] = []
  const points: PointIn[] = []
  const issues: IssueIn[] = [...extraIssues]
  for (const [key, people] of byAccount) {
    const ordered = [...people].sort((a, b) => orderOf(a) - orderOf(b))
    const primary = ordered[0]
    const seen = new Set<string>()
    for (const row of ordered) {
      const email = (row.to ?? "").trim()
      if (!email.includes("@")) {
        issues.push({ severity: "high", kind: "missing_email", accountKey: key, detail: `${primary.company}：这一行没有邮箱，没有做成联系点` })
        continue
      }
      const norm = email.toLowerCase()
      if (seen.has(norm)) {
        issues.push({ severity: "info", kind: "same_inbox", accountKey: key, detail: `${primary.company}：替补和首选是同一个邮箱，只保留顺序靠前的一条（地址已隐藏）` })
        continue
      }
      seen.add(norm)
      const judged = shortlistConfidence(row.recipient_type ?? "")
      const order = orderOf(row)
      if ((row.approval_gate ?? "").trim() && row.approval_gate !== "HUMAN_REQUIRED") {
        issues.push({ severity: "medium", kind: "approval", accountKey: key, detail: `${primary.company}：名单审批不是 HUMAN_REQUIRED，入库后仍要人工批准` })
      }
      if ((row.external_send_enabled ?? "").trim().toUpperCase() === "TRUE") {
        issues.push({ severity: "high", kind: "external_send", accountKey: key, detail: `${primary.company}：名单写了允许外发，系统仍保持关闭` })
      }
      points.push({
        accountKey: key,
        roleTitle: `${row.contact_name || "未具名"} · ${row.contact_title || "职务待确认"}`.slice(0, 160),
        note: [row.caution, `顺序 ${order}`, "审批 HUMAN_REQUIRED", "外发关闭", row.recipient_type].filter(Boolean).join("。").slice(0, 500),
        kind: "email",
        value: email,
        confidence: judged.confidence,
        evidence: `${row.recipient_type || "名单未写收件人类型"}。来源：${row["Source Name"] || "精简名单"}。日期 ${row.verified_on || "未写"}。不是投递验证，公共邮箱也不是个人买家。`,
        isGeneric: judged.isGeneric,
        sourceUrl: firstUrl(row["Source URL"] ?? ""),
        sourceName: row["Source Name"] || "审核通过精简名单",
        doNotContact: order > 1,
        checkedAt: row.verified_on || null,
      })
    }
    const generic = points.some((point) => point.accountKey === key && point.isGeneric)
    accountsOut.push({
      importKey: key,
      name: primary.company || key,
      entityType: "公司",
      productRoute: "纤维水泥板",
      website: firstUrl(primary["Source URL"] ?? ""),
      tier: "A",
      ratingRaw: primary.record_status || "READY_FOR_DRAFT",
      light: "黄",
      summary: scrub([primary.role_angle, primary.existing_ai_hook ? `待核实钩子（不进草稿、不作为报价）：${primary.existing_ai_hook}` : ""].filter(Boolean).join("\n")),
      entryPoint: primary.role_angle || "先确认采购负责人",
      warning: scrub([primary.caution, generic ? "公共邮箱不是已核实的个人买家。" : "", "必须人工批准后才可复制发出。系统不外发。"].filter(Boolean).join(" ")),
      tags: ["精简名单", "人工审批", "不外发"],
    })
  }
  return { market, accounts: accountsOut, points, trades: [], sources: [], issues }
}

function marketCode(country: string, customerId: string): string | null {
  if (customerId.startsWith("GH-") || /加纳|ghana/i.test(country)) return "GH"
  if (customerId.startsWith("KE-") || /肯尼亚|kenya/i.test(country)) return "KE"
  return null
}

function orderOf(row: Row): number {
  const n = Number(row.contact_order)
  return Number.isFinite(n) && n > 0 ? n : 1
}

function firstUrl(value: string): string | null {
  const hit = value.split(/\s+/).find((part) => /^https?:\/\//i.test(part))
  return hit ?? null
}

function scrub(text: string): string {
  return text.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "（邮箱已隐藏）")
}
