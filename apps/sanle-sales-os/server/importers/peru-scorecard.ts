import * as XLSX from "xlsx"
import { HttpError } from "../actions"
import type { Db } from "../db/client"
import type { AccountStats, Light, Tier } from "../db/schema"
import { applyBundle } from "./apply"
import { digits, normName } from "./names"
import type { AccountIn, Bundle, IssueIn, PointIn } from "./types"

type Row = Record<string, string>

/** 用户「模板重排版」看板：评分总表可单独入库，不含完整提单明细。 */
export function isPeruScorecardWorkbook(file: string): boolean {
  const wb = XLSX.readFile(file, { bookSheets: true })
  return wb.SheetNames.some((name) => /开发评分总表|评分总表/.test(name))
}

export async function buildPeruScorecardBundle(file: string): Promise<Bundle> {
  const wb = XLSX.readFile(file, { cellDates: true })
  const sheetName = wb.SheetNames.find((name) => /开发评分总表|评分总表/.test(name))
  if (!sheetName) throw new HttpError("名单里没有「开发评分总表」工作表", 400)
  const matrix = XLSX.utils.sheet_to_json<(string | number | Date)[]>(wb.Sheets[sheetName], {
    header: 1,
    defval: "",
    raw: false,
  })
  const headerIdx = matrix.findIndex((row) => row.some((cell) => /进口商名称/.test(cellStr(cell))))
  if (headerIdx < 0) throw new HttpError("评分总表找不到表头行", 400)
  const keys = matrix[headerIdx].map((cell) => flatKey(cellStr(cell)))
  const rows: Row[] = []
  for (const raw of matrix.slice(headerIdx + 1)) {
    const cells = raw.map(cellStr)
    if (cells.every((c) => !c)) continue
    const row: Row = {}
    keys.forEach((key, i) => {
      if (key) row[key] = cells[i] ?? ""
    })
    if (pick(row, "进口商名称")) rows.push(row)
  }

  const accounts: AccountIn[] = []
  const points: PointIn[] = []
  const issues: IssueIn[] = [
    {
      severity: "info",
      kind: "scorecard_only",
      detail: "本文件是模板重排版评分总表，不含核验名单明细与 dd_results。客户与公开联系方式可入库；提单明细需另传秘鲁完整包。",
    },
  ]

  for (const row of rows) {
    const name = pick(row, "进口商名称")
    const siteCell = pick(row, "官方网址", "RUC")
    const ruc = extractRuc(siteCell) || extractRuc(Object.values(row).join(" "))
    const website = firstUrl(siteCell)
    const tier = tierOf(pick(row, "开发优先级评级", "优先级"))
    const score = num(pick(row, "开发评分"))
    const usd = num(pick(row, "目标平板样本金额")) ?? 0
    const kg = num(pick(row, "统计期申报重量", "申报重量")) ?? 0
    const records = Math.round(num(pick(row, "去重明细行数", "去重明细")) ?? 0)
    const origins = (pick(row, "目标平板来源国", "来源国") || "")
      .split(/[；;]/)
      .map((part) => part.replace(/\(.*?\)/g, "").trim())
      .filter(Boolean)
    const chinaRecords = origins.filter((o) => /中国/.test(o)).length
    const stats: AccountStats = {
      records,
      targetRecords: records,
      usd,
      kg,
      lastDate: null,
      firstDate: null,
      chinaRecords,
      origins,
      activeDays: 0,
    }
    const importKey = ruc ? `ruc:${ruc}` : `name:${normName(name)}`
    const summary = [pick(row, "进口商公开核验", "公开核验"), pick(row, "竞争对手分析")].filter(Boolean).join("\n").slice(0, 1200)
    const entryPoint = pick(row, "销售切入点", "攻坚策略") || "先确认采购负责人"
    const warning = [pick(row, "三乐是否已出口", "存量标注"), pick(row, "去重与数据质量核验")].filter(Boolean).join("；").slice(0, 500)
    const tags = ["评分总表"]
    if (/竞争|集团|剔除/.test(pick(row, "开发优先级评级", "优先级"))) tags.push("竞争")
    if (/MFB|地板/.test(Object.values(row).join(" "))) tags.push("MFB")
    accounts.push({
      importKey,
      name,
      legalId: ruc || null,
      legalIdType: ruc ? "RUC" : null,
      entityType: pick(row, "主体类型") || "公司",
      productRoute: "纤维水泥板",
      website,
      address: pick(row, "公开地址") || null,
      tier,
      ratingRaw: pick(row, "开发优先级评级", "优先级") || null,
      score,
      light: "黄" as Light,
      summary,
      entryPoint,
      warning,
      tags,
      stats,
    })

    const mailCell = pick(row, "公开邮箱", "联络指引")
    const phoneCell = pick(row, "公开联系电话", "电话")
    const buyer = pick(row, "采购决策人")
    for (const email of emailsOf(mailCell)) {
      points.push({
        accountKey: importKey,
        roleTitle: buyer ? `${buyer} · 公开邮箱` : "公开邮箱",
        note: "来自评分总表公开栏；不是投递验证，也不等于已核实采购决策人。",
        kind: "email",
        value: email,
        confidence: "unverified",
        evidence: "模板重排版·公开邮箱栏",
        isGeneric: /info@|ventas@|contacto@|sales@/i.test(email),
        sourceUrl: website,
        sourceName: "秘鲁买家开发名单·评分总表",
        doNotContact: false,
        checkedAt: null,
      })
    }
    if (mailCell && !emailsOf(mailCell).length && /官网|询价|渠道|登记|待查/.test(mailCell)) {
      issues.push({
        severity: "info",
        kind: "no_public_email",
        accountKey: importKey,
        detail: `${name}：公开邮箱栏是渠道说明，不是可发信地址`,
      })
    }
    for (const phone of phonesOf(phoneCell)) {
      points.push({
        accountKey: importKey,
        roleTitle: "公开电话",
        note: "来自评分总表公开栏；需再核验。",
        kind: "phone",
        value: phone,
        confidence: "unverified",
        evidence: "模板重排版·公开电话栏",
        isGeneric: true,
        sourceUrl: website,
        sourceName: "秘鲁买家开发名单·评分总表",
        doNotContact: false,
        checkedAt: null,
      })
    }
  }

  if (accounts.length === 0) {
    issues.push({ severity: "high", kind: "empty", detail: "评分总表没有读到进口商行" })
  }

  return {
    market: { code: "PE", nameZh: "秘鲁", nameEn: "Peru", region: "拉美", isoNumeric: "604", language: "es", status: "active", priority: 2 },
    accounts,
    points,
    trades: [],
    sources: [],
    issues,
  }
}

export async function importPeruScorecard(db: Db, file: string) {
  const bundle = await buildPeruScorecardBundle(file)
  const applied = applyBundle(db, bundle, { adapter: "peru-scorecard-2026-12", sourceDir: file, dataOrigin: "real" })
  return {
    ...applied,
    issues: bundle.issues.length,
    points: bundle.points.length,
    trades: 0,
    accounts: bundle.accounts.length,
  }
}

function cellStr(value: unknown): string {
  if (value == null) return ""
  if (value instanceof Date) return value.toISOString().slice(0, 10)
  return String(value).trim()
}

function flatKey(value: string): string {
  return value.replace(/\s+/g, "")
}

function pick(row: Row, ...needles: string[]): string {
  for (const [key, value] of Object.entries(row)) {
    if (needles.some((n) => key.includes(n.replace(/\s+/g, ""))) && value) return value
  }
  return ""
}

function tierOf(label: string): Tier {
  if (/竞争|剔除|集团客户|X级/.test(label)) return "X"
  if (/A级|优先/.test(label)) return "A"
  if (/B级|跟进/.test(label)) return "B"
  if (/C级|观察/.test(label)) return "C"
  return "C"
}

function num(value: string): number | null {
  if (!value) return null
  const cleaned = value.replace(/[$,\s]/g, "")
  if (!cleaned) return null
  const n = Number(cleaned)
  return Number.isFinite(n) ? n : null
}

function firstUrl(value: string): string | null {
  const hit = value.split(/\s+/).find((part) => /^https?:\/\//i.test(part))
  return hit ?? null
}

function extractRuc(text: string): string {
  const m = text.match(/RUC[:\s]*([0-9]{8,12})/i) || text.match(/\b(20\d{9})\b/)
  return m ? digits(m[1]) : ""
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
