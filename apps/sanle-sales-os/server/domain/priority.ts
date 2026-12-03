import type { AccountStats, Confidence, Light, Tier } from "../db/schema"

export type PriorityInput = {
  tier: Tier
  score: number | null
  light: Light | null
  stage: string
  stockCheck: "pending" | "clear" | "existing"
  stats: AccountStats | null
  points: { kind: string; confidence: Confidence; usable: boolean; isGeneric: boolean }[]
  activeEnrollment: boolean
  year?: number
}

export type Priority = {
  score: number
  parts: { score: number; contact: number; recency: number; light: number }
  reasons: string[]
  nextAction: "排除" | "已有节奏" | "先做内部查重" | "补联系人" | "核实联系点" | "发 S1 邮件" | "跟进中"
  contactability: "none" | Confidence
}

const TIER_DEFAULT: Record<Tier, number> = { A: 78, B: 58, C: 40, X: 0 }
const CONF_VALUE: Record<Confidence, number> = { verified: 100, probable: 70, unverified: 35 }

export function priorityOf(i: PriorityInput): Priority {
  const year = i.year ?? new Date().getFullYear()
  const reasons: string[] = []
  const usable = i.points.filter((p) => p.usable && (p.kind === "email" || p.kind === "whatsapp" || p.kind === "phone"))
  const best = usable.sort((a, b) => CONF_VALUE[b.confidence] - CONF_VALUE[a.confidence])[0]
  const contactability = best?.confidence ?? "none"

  const scorePart = i.score ?? TIER_DEFAULT[i.tier]
  const contactPart = best ? CONF_VALUE[best.confidence] - (best.isGeneric ? 10 : 0) : 0
  const lastYear = i.stats?.lastDate ? Number(i.stats.lastDate.slice(0, 4)) : null
  const recencyPart = lastYear === null ? 0 : lastYear >= year ? 100 : lastYear === year - 1 ? 70 : lastYear === year - 2 ? 40 : 10
  const lightPart = i.light === "绿" ? 100 : i.light === "黄" ? 60 : i.light === "红" ? 20 : 40

  const total = Math.round(scorePart * 0.5 + contactPart * 0.25 + recencyPart * 0.15 + lightPart * 0.1)
  const parts = { score: scorePart, contact: contactPart, recency: recencyPart, light: lightPart }

  if (i.tier === "X") {
    return { score: 0, parts, reasons: ["竞品/物流/非目标货描，已隔离"], nextAction: "排除", contactability }
  }

  if (scorePart >= 65) reasons.push(`开发评分 ${scorePart}`)
  if (recencyPart >= 100) reasons.push(`${year} 年仍有采购记录`)
  if (i.stats && i.stats.chinaRecords > 0) reasons.push(`有 ${i.stats.chinaRecords} 条中国货源记录`)
  if (best?.confidence === "verified") reasons.push("有已核实联系入口")
  if (!best) reasons.push("暂无可用联系点")
  if (i.stockCheck === "pending") reasons.push("内部查重未做")
  if (i.light === "红") reasons.push("风险灯：红")

  let nextAction: Priority["nextAction"]
  if (i.stage === "已成交" || i.stage === "存量复盘" || i.stockCheck === "existing") nextAction = "跟进中"
  else if (i.activeEnrollment) nextAction = "已有节奏"
  else if (!best) nextAction = "补联系人"
  else if (i.stockCheck === "pending") nextAction = "先做内部查重"
  else if (best.confidence === "unverified") nextAction = "核实联系点"
  else nextAction = "发 S1 邮件"

  return { score: total, parts, reasons, nextAction, contactability }
}
