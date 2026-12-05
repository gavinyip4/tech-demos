import { eq } from "drizzle-orm"
import * as XLSX from "xlsx"
import { HttpError } from "../actions"
import type { Db } from "../db/client"
import { accounts, settings, type AccountStats, type Light, type Stage, type Tier } from "../db/schema"
import { parseSpec } from "../domain/account-intel"
import { normalizeTradeUnit } from "./units"
import { applyBundle } from "./apply"
import { digits, namesMatch, normName } from "./names"
import type { AccountIn, Bundle, IssueIn, MarketIn, PointIn, TradeIn } from "./types"

type Row = Record<string, string>

const MARKETS: Record<string, MarketIn> = {
  GH: { code: "GH", nameZh: "加纳", nameEn: "Ghana", region: "西非", isoNumeric: "288", language: "en", status: "active", priority: 20 },
  KE: { code: "KE", nameZh: "肯尼亚", nameEn: "Kenya", region: "东非", isoNumeric: "404", language: "en", status: "active", priority: 21 },
}

/** 全球客户总表（客户总表 + 交易明细），不是「开发信导入」精简名单。 */
export function isGlobalCrmWorkbook(file: string): boolean {
  const wb = XLSX.readFile(file, { bookSheets: true })
  return wb.SheetNames.includes("客户总表")
}

export function buildGlobalCrmBundles(file: string): Bundle[] {
  const wb = XLSX.readFile(file, { cellDates: true })
  if (!wb.Sheets["客户总表"]) throw new HttpError("名单里没有「客户总表」工作表", 400)
  const customers = sheetRows(wb.Sheets["客户总表"]).filter((row) => row["公司名称"] || row["客户ID"])
  const tradesGh = wb.Sheets["加纳交易明细"] ? sheetRows(wb.Sheets["加纳交易明细"]) : []
  const tradesKe = wb.Sheets["肯尼亚交易明细"] ? sheetRows(wb.Sheets["肯尼亚交易明细"]) : []
  const skipped: IssueIn[] = []
  const groups = new Map<string, Row[]>()
  for (const row of customers) {
    const code = marketCode(row["市场代码"] || "", row["国家/地区"] || "", row["客户ID"] || "")
    if (!code) {
      skipped.push({
        severity: "high",
        kind: "market",
        detail: `${row["公司名称"] || row["客户ID"] || "一行"}：市场不在加纳/肯尼亚，没有入库`,
      })
      continue
    }
    const list = groups.get(code) ?? []
    list.push(row)
    groups.set(code, list)
  }
  return [...groups.entries()].map(([code, list]) =>
    toBundle(MARKETS[code], list, code === "GH" ? tradesGh : tradesKe, code === "GH" ? skipped : []),
  )
}

export function importGlobalCrm(db: Db, file: string) {
  const bundles = buildGlobalCrmBundles(file)
  const applied = bundles.map((bundle) =>
    applyBundle(db, bundle, { adapter: "global-crm-2026-12", sourceDir: file, dataOrigin: "real" }),
  )
  for (const bundle of bundles) {
    for (const account of bundle.accounts) {
      const row = db
        .select()
        .from(accounts)
        .where(eq(accounts.importKey, account.importKey))
        .all()
        .find((item) => item.marketCode === bundle.market.code)
      if (row && !row.ownerId) db.update(accounts).set({ ownerId: "owner-gavin" }).where(eq(accounts.id, row.id)).run()
    }
  }
  db.insert(settings)
    .values({ key: "externalSendEnabled", value: false })
    .onConflictDoUpdate({ target: settings.key, set: { value: false } })
    .run()
  return {
    externalSendEnabled: false,
    markets: bundles.map((bundle, index) => ({
      code: bundle.market.code,
      nameZh: bundle.market.nameZh,
      accounts: bundle.accounts.length,
      points: bundle.points.length,
      trades: bundle.trades.length,
      generic: bundle.points.filter((point) => point.isGeneric).length,
      verified: bundle.points.filter((point) => point.confidence === "verified").length,
      backupHeld: bundle.points.filter((point) => point.doNotContact).length,
      runId: applied[index]?.runId,
    })),
  }
}

function toBundle(market: MarketIn, rows: Row[], tradeRows: Row[], extraIssues: IssueIn[]): Bundle {
  const accountsOut: AccountIn[] = []
  const points: PointIn[] = []
  const issues: IssueIn[] = [
    ...extraIssues,
    {
      severity: "info",
      kind: "global_crm",
      detail: "来自全球客户进出口与决策人挖掘总表。公共邮箱不是已核实采购人；系统不外发。",
    },
  ]
  for (const row of rows) {
    const importKey = (row["客户ID"] || "").trim() || `name:${normName(row["公司名称"] || "")}`
    const name = (row["公司名称"] || importKey).trim()
    const tier = tierOf(row["客户等级"] || "")
    const light = lightOf(row["背调灯号"] || "")
    const stage = stageOf(row["跟进阶段"] || "")
    const website = firstUrl(row["官网/税号"] || "") || firstUrl(row["Source URL"] || "")
    const legal = legalFrom(row["官网/税号"] || "")
    const records = Math.round(num(row["进口票数"]) ?? 0)
    const kg = num(row["进口重量KG"]) ?? 0
    const usd = num(row["进口CIF金额USD"]) ?? 0
    const origins = (row["来源国与票数"] || "")
      .split(/[,，]/)
      .map((part) => part.replace(/\(.*?\)/g, "").trim())
      .filter(Boolean)
    const chinaRecords = origins.filter((o) => /中国/.test(o)).length
    const stats: AccountStats = {
      records,
      targetRecords: records,
      usd,
      kg,
      lastDate: dateOnly(row["最近采购日期"]) || null,
      firstDate: null,
      chinaRecords,
      origins,
      activeDays: 0,
    }
    const tags = ["全球客户总表"]
    if (/^true$/i.test(row["首批20"] || "")) tags.push("首批20")
    if (/^true$/i.test(row["三乐存量客户"] || "") || (num(row["三乐历史销售额USD"]) ?? 0) > 0) tags.push("存量")
    if (tier === "C" && /^D/i.test(row["客户等级"] || "")) tags.push("原D级")
    if (stage && stage !== "待开发") tags.push(`阶段:${stage}`)
    const summaryBase = scrub([row["公司与风险背调"], row["出口商/品牌/规格与竞品证据"]].filter(Boolean).join("\n")).slice(0, 1400)
    accountsOut.push({
      importKey,
      name,
      legalId: legal.id,
      legalIdType: legal.type,
      entityType: row["客户类型/主体"] || "公司",
      productRoute: "纤维水泥板",
      website,
      address: row["地址"] || null,
      tier,
      ratingRaw: row["客户等级"] || null,
      score: num(row["综合评分"]),
      light,
      summary: stage && stage !== "待开发" ? `${summaryBase}\n跟进阶段：${stage}`.trim() : summaryBase,
      entryPoint: scrub(row["开发切入点"] || "先确认采购负责人").slice(0, 500),
      warning: scrub([row["备注"], row["下一动作"], "必须人工批准后才可复制发出。系统不外发。"].filter(Boolean).join(" ")).slice(0, 500),
      tags,
      stats,
    })

    const named = (row["具名联系人原文"] || "").trim()
    for (const email of emailsOf(row["邮箱"] || "")) {
      points.push({
        accountKey: importKey,
        roleTitle: named ? `${named.slice(0, 80)} · 邮箱` : "公开邮箱",
        note: "全球客户总表。公共邮箱不是已核实个人买家。审批 HUMAN_REQUIRED。外发关闭。",
        kind: "email",
        value: email,
        confidence: "probable",
        evidence: `客户总表邮箱栏。来源：${row["Source Name"] || "全球客户总表"}。`,
        isGeneric: /info@|sales@|contact@|ventas@|marketing@/i.test(email),
        sourceUrl: firstUrl(row["Source URL"] || "") || website,
        sourceName: row["Source Name"] || "全球客户总表",
        doNotContact: false,
        checkedAt: dateOnly(row["数据截止"]),
      })
    }
    for (const phone of phonesOf(row["电话/WhatsApp"] || "")) {
      const wa = /whats?app/i.test(row["电话/WhatsApp"] || "")
      points.push({
        accountKey: importKey,
        roleTitle: named ? `${named.slice(0, 80)} · 电话` : "公开电话",
        note: "全球客户总表公开电话；需再核验。",
        kind: wa ? "whatsapp" : "phone",
        value: phone,
        confidence: "unverified",
        evidence: "客户总表电话/WhatsApp栏",
        isGeneric: true,
        sourceUrl: website,
        sourceName: "全球客户总表",
        doNotContact: false,
        checkedAt: dateOnly(row["数据截止"]),
      })
    }
  }

  const trades: TradeIn[] = []
  for (const row of tradeRows) {
    const importer = (row["进口商"] || "").trim()
    if (!importer) continue
    const accountKey = accountsOut.find((a) => namesMatch(a.name, importer))?.importKey ?? null
    const description = (row["产品描述"] || "").slice(0, 400)
    const spec = parseSpec(description)
    const weightKg = num(row["重量"]) ?? null
    const amountUsd = num(row["金额(USD)"]) ?? num(row["金额USD"]) ?? null
    trades.push({
      importKey: `crm:${market.code}:${row["源行号"] || trades.length + 1}:${normName(importer).slice(0, 24)}`,
      accountKey,
      importerName: importer,
      date: dateOnly(row["日期"]),
      exporter: row["出口商"] || null,
      origin: row["原产国"] || null,
      description,
      hs: row["HS编码"] || null,
      qty: num(row["数量"]),
      unit: normalizeTradeUnit(row["数量单位"]),
      qtyM2: null,
      weightKg,
      amountUsd,
      unitPriceUsd: num(row["数量单价"]),
      weightPriceUsd: num(row["重量单价"]),
      tradeTerm: row["贸易方式"] || null,
      thicknessMm: spec.thicknessMm,
      lengthMm: spec.lengthMm,
      widthMm: spec.widthMm,
      loadPort: blankUnknown(row["起运港"]),
      dischargePort: blankUnknown(row["卸货港"]),
      category: null,
      isTarget: true,
      isDuplicate: false,
      anomaly: null,
      rawRow: num(row["源行号"]),
    })
  }
  const unmatched = new Set(trades.filter((t) => !t.accountKey).map((t) => t.importerName))
  for (const name of unmatched) {
    issues.push({ severity: "low", kind: "trade_unmatched", detail: `交易明细「${name}」没有对上客户总表` })
  }

  return { market, accounts: accountsOut, points, trades, sources: [], issues }
}

function sheetRows(sheet: XLSX.WorkSheet): Row[] {
  return XLSX.utils.sheet_to_json<Row>(sheet, { defval: "", raw: false }).map((row) => {
    const out: Row = {}
    for (const [key, value] of Object.entries(row)) out[String(key).trim()] = String(value ?? "").trim()
    return out
  })
}

function marketCode(code: string, country: string, customerId: string): string | null {
  const c = code.trim().toUpperCase()
  if (c === "GH" || customerId.startsWith("GH-") || /加纳|ghana/i.test(country)) return "GH"
  if (c === "KE" || customerId.startsWith("KE-") || /肯尼亚|kenya/i.test(country)) return "KE"
  return null
}

function tierOf(grade: string): Tier {
  if (/^A|S级/.test(grade)) return "A"
  if (/^B/.test(grade)) return "B"
  if (/竞争|剔除|X/.test(grade)) return "X"
  return "C"
}

function lightOf(value: string): Light | null {
  const v = value.trim().toLowerCase()
  if (v === "green" || value === "绿") return "绿"
  if (v === "yellow" || value === "黄") return "黄"
  if (v === "red" || value === "红") return "红"
  return "黄"
}

function stageOf(value: string): Stage | null {
  const allowed: Stage[] = ["待开发", "已触达", "需求确认", "报价中", "样品测试", "已成交", "暂缓", "存量复盘"]
  return allowed.includes(value as Stage) ? (value as Stage) : null
}

function num(value: string): number | null {
  if (!value || value === "null") return null
  const cleaned = value.replace(/[$,\s]/g, "")
  if (!cleaned) return null
  const n = Number(cleaned)
  return Number.isFinite(n) ? n : null
}

function dateOnly(value: string): string | null {
  if (!value) return null
  const m = value.match(/20\d{2}-\d{2}-\d{2}/)
  return m ? m[0] : null
}

function firstUrl(value: string): string | null {
  const hit = value.split(/\s+/).find((part) => /^https?:\/\//i.test(part))
  return hit ?? null
}

function legalFrom(cell: string): { id: string | null; type: string | null } {
  const tax = cell.match(/税号\/?证号[：:]\s*([A-Z0-9]+)/i) || cell.match(/\b(C\d{8,})\b/)
  if (tax) return { id: tax[1], type: "TAX" }
  const ruc = cell.match(/RUC[:\s]*([0-9]{8,12})/i)
  if (ruc) return { id: digits(ruc[1]), type: "RUC" }
  return { id: null, type: null }
}

function emailsOf(text: string): string[] {
  return [...text.matchAll(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi)].map((m) => m[0])
}

function phonesOf(text: string): string[] {
  const out: string[] = []
  for (const m of text.matchAll(/(?:\+\d{1,3}[\s-]?)?(?:\(?\d{1,4}\)?[\s.-]*)?\d(?:[\d\s().-]{5,})\d/g)) {
    const d = m[0].replace(/\D/g, "")
    if (d.length >= 7 && d.length <= 15) out.push(m[0].replace(/\s+/g, " ").trim())
  }
  return out
}

function blankUnknown(value: string): string | null {
  if (!value || value.toUpperCase() === "UNKNOWN") return null
  return value
}

function scrub(text: string): string {
  return text.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "（邮箱已隐藏）")
}
