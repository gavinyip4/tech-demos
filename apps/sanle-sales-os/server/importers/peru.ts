import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { eq } from "drizzle-orm"
import { HttpError } from "../actions"
import type { Db } from "../db/client"
import { accounts } from "../db/schema"
import { baseResearch, nameInText, saveResearch } from "../research-store"
import type { AccountStats, Confidence, Light, Tier } from "../db/schema"
import { parseSpec } from "../domain/account-intel"
import { normalizeTradeUnit } from "./units"
import { applyBundle } from "./apply"
import { loadSheet } from "./excel"
import { digits, namesMatch, normName, parseCsv } from "./names"
import { importPeruScorecard, isPeruScorecardWorkbook } from "./peru-scorecard"
import type { AccountIn, Bundle, IssueIn, PointIn, SourceIn } from "./types"

type Dd = {
  name: string
  basis: string
  usd: number
  kg: number
  records: number
  days: number
  last_date: string | null
  china_records: number
  score: number | null
  rating: string
  components: Record<string, number> | null
  origins: string
  warning: string
  entity_type: string
  light: string
  ruc: string
  website: string
  address: string
  entry_point: string
  dd_conclusion: string
  rank: number | string
  contact_type?: string
}

const file = (dir: string, part: string) => {
  const hit = readdirSync(dir).find((f) => f.includes(part))
  return hit ? join(dir, hit) : null
}

function tierOf(rating: string, rank: number | string): Tier {
  if (rank === "X" || rating.startsWith("X")) return "X"
  if (rating.startsWith("S") || rating.startsWith("A")) return "A"
  if (rating.startsWith("B")) return "B"
  return "C"
}

function legacyTier(label: string): Tier | null {
  if (/优先/.test(label)) return "A"
  if (/跟进/.test(label)) return "B"
  if (/观察/.test(label)) return "C"
  if (/竞争|剔除/.test(label)) return "X"
  return null
}

function lightOf(value: string): Light | null {
  return value === "绿" || value === "黄" || value === "红" ? value : null
}

function num(value: string): number | null {
  if (!value || value === "null") return null
  const cleaned = value.replace(/[$,\s]/g, "")
  if (!cleaned) return null
  const n = Number(cleaned)
  return Number.isFinite(n) ? n : null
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

function classify(cell: string, evidence: string, nature: string, kind: "email" | "phone"): { confidence: Confidence; generic: boolean; block: boolean } {
  const blob = `${cell} ${evidence} ${nature}`
  const block = /剔除|不采信/.test(cell) || /www\./i.test(cell)
  const risky = /待核|第三方|历史|未验证|截断|格式异常/.test(cell)
  if (kind === "email" && /高可信|具名工作邮箱/.test(evidence)) {
    return { confidence: "probable", generic: false, block }
  }
  if (!risky && !block && /无采购直邮/.test(evidence) && /公共|公司|官网/.test(nature)) {
    return { confidence: "verified", generic: true, block: false }
  }
  if (!risky && !block && kind === "phone" && /官网|总机|公司/.test(blob)) {
    return { confidence: "verified", generic: true, block: false }
  }
  return { confidence: "unverified", generic: /info@|ventas@|marketing@|公共|客服/.test(blob), block }
}

export async function buildPeruBundle(dir: string): Promise<Bundle> {
  const ddPath = file(dir, "dd_results.json")
  const listPath = file(dir, "潜在进口商核验名单")
  const crossPath = file(dir, "联系方式交叉核验")
  const csvPath = file(dir, "cleaned_records.csv")
  const crmPath = file(dir, "crm_check.json")
  if (!ddPath || !listPath) {
    throw new HttpError("上传目录里缺少 dd_results.json 或核验名单 xlsx。请一次选齐秘鲁包，或上传包含这些文件的 zip。", 400)
  }

  const dd = JSON.parse(readFileSync(ddPath, "utf8")) as Dd[]
  const roster = await loadSheet(listPath, (n) => n.includes("全部进口商"))
  const tradesheet = await loadSheet(listPath, (n) => n.includes("明细"))
  const external = await loadSheet(listPath, (n) => n.includes("外部来源"))
  const cross = crossPath ? await loadSheet(crossPath, (n) => n.includes("联系人")) : []
  const conflicts = crossPath ? await loadSheet(crossPath, (n) => n.includes("冲突")) : []
  const sourceSheet = crossPath ? await loadSheet(crossPath, (n) => n.includes("来源")) : []

  const routeByRuc = new Map<string, { route: string; legacy: string; name: string }>()
  for (const row of roster) {
    const name = row["进口商"]
    if (!name) continue
    routeByRuc.set(digits(row["RUC"]), { route: row["产品方向"] || "", legacy: row["开发分层"] || "", name })
  }

  const accounts: AccountIn[] = dd.map((row) => {
    const ruc = digits(row.ruc)
    const extra = routeByRuc.get(ruc)
    const tier = tierOf(row.rating || "", row.rank)
    const tags = [
      String(row.rank) === "MFB" || row.basis === "all" && /MFB|地板/.test(extra?.route || "") ? "MFB" : "",
      /物流/.test(row.contact_type || "") ? "物流" : "",
      /竞品/.test(row.contact_type || "") ? "竞品" : "",
      /非目标/.test(row.entity_type || "") ? "非目标" : "",
    ].filter(Boolean)
    const stats: AccountStats = {
      records: row.records || 0,
      targetRecords: row.basis === "target" ? row.records || 0 : 0,
      usd: row.usd || 0,
      kg: row.kg || 0,
      lastDate: row.last_date || null,
      firstDate: null,
      chinaRecords: row.china_records || 0,
      origins: (row.origins || "").split(/[、,，]/).map((s) => s.trim()).filter(Boolean),
      activeDays: row.days || 0,
    }
    return {
      importKey: ruc ? `ruc:${ruc}` : `name:${normName(row.name)}`,
      name: row.name,
      legalId: ruc || null,
      legalIdType: ruc ? "RUC" : null,
      entityType: row.entity_type || "",
      productRoute: extra?.route || "",
      website: row.website || null,
      address: row.address || null,
      tier,
      ratingRaw: row.rating || null,
      tierLegacy: extra?.legacy || null,
      score: row.score ?? null,
      scoreComponents: row.components,
      light: lightOf(row.light),
      summary: row.dd_conclusion || "",
      entryPoint: row.entry_point || "",
      warning: row.warning || "",
      tags,
      stats,
    }
  })

  const issues: IssueIn[] = []
  const matchedRuc = new Set(accounts.map((a) => a.legalId).filter(Boolean) as string[])
  for (const row of roster) {
    const ruc = digits(row["RUC"])
    if (!row["进口商"]) continue
    if (ruc && matchedRuc.has(ruc)) {
      const account = accounts.find((a) => a.legalId === ruc)
      const legacy = legacyTier(row["开发分层"] || "")
      if (account && legacy && legacy !== account.tier) {
        issues.push({
          severity: "medium",
          kind: "tier_conflict",
          accountKey: account.importKey,
          detail: `${account.name}：v5 评分为 ${account.ratingRaw}（分层 ${account.tier}），旧表写「${row["开发分层"]}」`,
        })
      }
    } else if (!accounts.some((a) => namesMatch(a.name, row["进口商"]))) {
      issues.push({ severity: "medium", kind: "roster_only", detail: `${row["进口商"]} 在旧分层表里，但不在 v5 评分 json` })
    }
  }

  const points: PointIn[] = []
  let badEmail = 0
  for (const row of cross) {
    const name = row["公司 / 主体"] || row["公司/主体"] || ""
    const ruc = digits(row["RUC"])
    const account = accounts.find((a) => (ruc && a.legalId === ruc) || namesMatch(a.name, name))
    if (!account) {
      if (name) issues.push({ severity: "low", kind: "cross_unmatched", detail: `交叉核验里的「${name}」没有对上评分名单` })
      continue
    }
    const evidence = row["直邮证据等级"] || ""
    const nature = row["人员与渠道性质"] || ""
    const note = `${row["建议动作"] || ""} ${row["实名线索处置"] || ""}`.trim()
    const checked = row["核验日期"] || null
    const sourceUrl = (row["Source URL"] || "").split(/\s+/)[0] || null
    const sourceName = row["Source Name"] || null
    const add = (kind: PointIn["kind"], value: string, cell: string) => {
      const judged = classify(cell, evidence, nature, kind === "email" ? "email" : "phone")
      if (kind === "email" && /www\./i.test(value)) badEmail++
      points.push({
        accountKey: account.importKey,
        roleTitle: nature || "公开入口",
        note,
        kind,
        value,
        confidence: judged.confidence,
        evidence: evidence || nature,
        isGeneric: judged.generic || kind !== "email",
        sourceUrl,
        sourceName,
        doNotContact: judged.block,
        checkedAt: checked,
      })
    }
    const mailCell = row["邮箱"] || ""
    const phoneCell = row["电话"] || ""
    const waCell = row["WhatsApp"] || ""
    if (!/未检得已验证邮箱|无已核邮箱/.test(mailCell)) for (const mail of emailsOf(mailCell)) add("email", mail, mailCell)
    if (!/未检得已验证电话|无已核号码|未检得可靠电话/.test(phoneCell)) for (const phone of phonesOf(phoneCell)) add("phone", phone, phoneCell)
    if (!/未检得|未标|无官网|不采用|不探测/.test(waCell)) for (const phone of phonesOf(waCell)) add("whatsapp", phone, waCell)
  }
  if (badEmail) issues.push({ severity: "high", kind: "bad_email", detail: `${badEmail} 个邮箱格式异常（含 www. 一类），已标为不可直接联系，值不入库展示` })

  for (const row of conflicts) {
    const company = row["公司"]
    const kind = row["类型"] || "冲突"
    if (!company) continue
    issues.push({
      severity: /关键/.test(kind) ? "high" : "medium",
      kind: "contact_conflict",
      detail: `${company}：${row["冲突字段"] || "联系方式"}需按交叉核验处置（${row["处置"] || kind}）。具体号码不写入问题描述。`,
    })
  }

  const sources: SourceIn[] = []
  const pushSource = (s: SourceIn) => {
    if (!s.url.startsWith("http")) return
    if (sources.some((x) => x.url === s.url)) return
    sources.push(s)
  }
  for (const row of external) {
    pushSource({
      url: row["来源URL"] || "",
      name: row["来源名称"] || "",
      level: "B",
      supports: row["公开核验摘要"] || "",
      limits: row["使用限制"] || "",
      checkedAt: row["核验日期"] || null,
    })
  }
  for (const row of sourceSheet) {
    const level = (row["来源层级"] || "C").slice(0, 1)
    pushSource({
      url: (row["Source URL"] || "").split(/\s+/)[0],
      name: row["Source Name"] || "",
      level: /[ABC]/.test(level) ? level : "C",
      supports: row["支持什么"] || "",
      limits: row["不支持什么 / 局限"] || row["不支持什么/局限"] || "",
      checkedAt: row["核验日期"] || null,
    })
  }

  const trades = tradesheet
    .filter((row) => row["进口商"])
    .map((row) => {
      const importer = row["进口商"]
      const account = accounts.find((a) => namesMatch(a.name, importer))
      const anomaly = row["异常提示"] || ""
      return {
        importKey: `row:${row["原始行号"] || importer}`,
        accountKey: account?.importKey ?? null,
        importerName: importer,
        date: row["日期"] || null,
        exporter: row["出口商"] || null,
        origin: row["原产国"] || null,
        description: (row["产品描述"] || "").slice(0, 400),
        hs: row["HS编码"] || null,
        qty: num(row["数量"]),
        unit: normalizeTradeUnit(row["数量单位"]),
        qtyM2: num(row["统一数量M2"]),
        weightKg: num(row["重量KG"]),
        amountUsd: num(row["金额USD"]),
        loadPort: row["起运港"] || null,
        dischargePort: row["卸货港"] || null,
        category: row["产品大类"] || null,
        isTarget: row["目标平板记录"] === "是",
        isDuplicate: row["纳入去重统计"] === "否" || anomaly.includes("完全重复"),
        anomaly: anomaly || null,
        rawRow: num(row["原始行号"]),
        unitPriceUsd: null as number | null,
        weightPriceUsd: null as number | null,
        tradeTerm: null as string | null,
        thicknessMm: null as number | null,
        lengthMm: null as number | null,
        widthMm: null as number | null,
      }
    })

  if (csvPath) {
    const grid = parseCsv(readFileSync(csvPath, "utf8"))
    const header = (grid[0] ?? []).map((cell) => cell.replace(/^\uFEFF/, "").trim())
    const body = grid.slice(1)
    if (body.length === trades.length) {
      for (let i = 0; i < trades.length; i++) {
        const rec = Object.fromEntries(header.map((key, col) => [key, body[i][col] ?? ""]))
        const spec = parseSpec(`${rec["产品描述"] || ""} ${trades[i].description || ""}`)
        trades[i].unitPriceUsd = num(rec["数量单价"] || "")
        trades[i].weightPriceUsd = num(rec["重量单价"] || "")
        trades[i].tradeTerm = rec["贸易方式"] || null
        trades[i].thicknessMm = spec.thicknessMm
        trades[i].lengthMm = spec.lengthMm
        trades[i].widthMm = spec.widthMm
      }
    } else {
      issues.push({ severity: "high", kind: "price_join", detail: `cleaned_records.csv ${body.length} 行，明细 ${trades.length} 行，对不上，数量单价没有写入` })
    }
  }

  const unmatched = new Set(trades.filter((t) => !t.accountKey).map((t) => t.importerName))
  for (const name of unmatched) issues.push({ severity: "medium", kind: "trade_unmatched", detail: `明细进口商「${name}」没有对上 31 家评分名单` })

  const dup = trades.filter((t) => t.isDuplicate).length
  const zeroAmt = trades.filter((t) => t.amountUsd === 0).length
  const zeroW = trades.filter((t) => t.weightKg === 0 || t.weightKg == null).length
  const unknownEx = trades.filter((t) => !t.exporter || t.exporter.toUpperCase() === "UNKNOWN").length
  const odd = trades.filter((t) => (t.anomaly || "").includes("数量/重量")).length
  issues.push(
    { severity: "info", kind: "dedupe", detail: `明细 ${trades.length} 行，其中完全重复冗余 ${dup} 行。汇总金额只计首次。` },
    { severity: zeroAmt ? "medium" : "info", kind: "zero_amount", detail: `${zeroAmt} 行金额为 0。这些行不展示成参考价，系统也不用金额除数量去补单价。` },
    { severity: "medium", kind: "zero_weight", detail: `${zeroW} 行重量为 0 或缺失，不能拿来算单价` },
    { severity: "info", kind: "unknown_exporter", detail: `${unknownEx} 行出口商是 UNKNOWN，不能当成竞品名字` },
    { severity: odd ? "medium" : "info", kind: "qty_weight", detail: `${odd} 行被标成数量/重量关系异常，不参与价格` },
    { severity: "info", kind: "procurement", detail: "v5 背调：已核实名采购决策人 0 家。管理层和公共邮箱都不等于采购直邮。" },
    { severity: "info", kind: "partial_year", detail: "2026 年是进行中年度，不能年化，也不能和完整年度直接比规模。" },
  )

  if (csvPath) {
    const csvRows = parseCsv(readFileSync(csvPath, "utf8")).length - 1
    if (csvRows !== trades.length) {
      issues.push({ severity: "high", kind: "csv_mismatch", detail: `cleaned_records.csv ${csvRows} 行，核验名单明细 ${trades.length} 行，两个源不一致` })
    } else {
      issues.push({ severity: "info", kind: "csv_match", detail: `cleaned_records.csv 与核验名单明细都是 ${csvRows} 行` })
    }
  }
  if (crmPath) {
    const crm = JSON.parse(readFileSync(crmPath, "utf8")) as { status: string }[]
    if (crm.every((row) => row.status !== "ok")) {
      issues.push({ severity: "high", kind: "crm", detail: "内部 CRM 查重脚本不可用。全部客户的存量核查保持「待查」，审批前必须人工勾选。" })
    }
  }
  if (file(dir, "PROMART")) issues.push({ severity: "info", kind: "promart", detail: "已看到 PROMART 深挖工作簿。联系方式以交叉核验为准，不采用其中已被纠正的电话。" })

  return {
    market: { code: "PE", nameZh: "秘鲁", nameEn: "Peru", region: "拉美", isoNumeric: "604", language: "es", status: "active", priority: 2 },
    accounts,
    points,
    trades,
    sources,
    issues,
  }
}

export async function importPeru(db: Db, dir: string) {
  const ddPath = file(dir, "dd_results.json")
  const listPath = file(dir, "潜在进口商核验名单")
  if (!ddPath || !listPath) {
    const scorecard = readdirSync(dir)
      .filter((name) => name.toLowerCase().endsWith(".xlsx"))
      .map((name) => join(dir, name))
      .find((path) => {
        try {
          return isPeruScorecardWorkbook(path)
        } catch {
          return false
        }
      })
    if (scorecard) return importPeruScorecard(db, scorecard)
  }
  const bundle = await buildPeruBundle(dir)
  const applied = applyBundle(db, bundle, { adapter: "peru-2026-12", sourceDir: dir, dataOrigin: "real" })
  noteExpodeco(db, dir)
  return { ...applied, issues: bundle.issues.length, points: bundle.points.length, trades: bundle.trades.length, accounts: bundle.accounts.length }
}

function noteExpodeco(db: Db, dir: string) {
  const names = readdirSync(dir)
  const txtName = names.find((name) => /expodeco/i.test(name) && name.endsWith(".txt"))
  const pdfName = names.find((name) => /expodeco/i.test(name) && name.endsWith(".pdf"))
  const text = txtName ? readFileSync(join(dir, txtName), "utf8") : ""
  const today = new Date().toISOString().slice(0, 10)
  const year = txtName?.match(/20\d{2}/)?.[0]
  for (const account of db.select().from(accounts).where(eq(accounts.marketCode, "PE")).all()) {
    const hit = text ? nameInText(text, account.name) : false
    saveResearch(db, account, [
      ...baseResearch("PE", today),
      {
        importKey: "company:expodeco",
        kind: "company",
        title: "Expodeco",
        summary: hit
          ? `公司名出现在 ${txtName}。这只说明名字在名录文本里，不是参展证明。`
          : txtName
            ? `未找到。${txtName} 里没有这个公司名。${pdfName ? `${pdfName} 没有解析成文本。` : ""}`
            : "未找到。上传目录里没有可检索的 Expodeco 文本。",
        impact: hit ? "中性" : null,
        confidence: hit ? "参考" : "存疑",
        sourceLabel: txtName ? `${txtName}（文件名年份，不是核验日）` : "没有 Expodeco 文本",
        sourceUrl: null,
        observedAt: year ? `${year}-08-20` : today,
        status: hit ? "found" : "missing",
      },
    ])
  }
}
