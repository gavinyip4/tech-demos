/** 规则归纳，不是自由发挥。数字只来自已导入的提单字段；推不出来的写缺口。 */

import { qtyKind, toUsdPerKg, type UsdKgResult } from "./usd-per-kg"

export type Shipment = {
  date: string | null
  exporter: string | null
  origin: string | null
  description: string | null
  category: string | null
  qty: number | null
  unit: string | null
  amountUsd: number | null
  unitPriceUsd: number | null
  weightPriceUsd?: number | null
  tradeTerm: string | null
  thicknessMm: number | null
  lengthMm: number | null
  widthMm: number | null
  isTarget: boolean
  anomaly: string | null
  dischargePort: string | null
}

export type ConfidenceTag = "可引" | "参考" | "存疑"

function inRange(value: number | null | undefined, min: number, max: number): number | null {
  if (value == null || !Number.isFinite(value) || value < min || value > max) return null
  return value
}

export function normalizeShipment(row: Shipment): Shipment {
  const parsed = parseSpec(row.description ?? "")
  return {
    ...row,
    thicknessMm: inRange(row.thicknessMm, 3, 30) ?? parsed.thicknessMm,
    lengthMm: inRange(row.lengthMm, 600, 3660) ?? parsed.lengthMm,
    widthMm: inRange(row.widthMm, 600, 3660) ?? parsed.widthMm,
  }
}

function normalizeSpecText(description: string): string {
  return description
    .replace(/,/g, " ")
    .replace(/Ã—|Ã\x97|×/gi, "x")
    .replace(/\*/g, "x")
}

/** 100–299 多半是厘米（122→1220）；1–3.6 小数多半是米。 */
function boardSide(n: number): number | null {
  if (!Number.isFinite(n) || n <= 0) return null
  if (n >= 600 && n <= 3660) return Math.round(n)
  if (n >= 100 && n < 600) return Math.round(n * 10)
  if (n >= 1 && n <= 3.6) return Math.round(n * 1000)
  return null
}

function thicknessOf(n: number): number | null {
  if (n >= 3 && n <= 30) return n
  return null
}

function sizePair(a: number, b: number): { lengthMm: number; widthMm: number } | null {
  const mmA = boardSide(a)
  const mmB = boardSide(b)
  if (mmA == null || mmB == null) return null
  return { lengthMm: Math.max(mmA, mmB), widthMm: Math.min(mmA, mmB) }
}

/** 品名里的厚×宽×长。缺一边就不补。秘鲁/加纳常见 122X244X8MM、2.44x1.22x3.5、1220*2440*12MM。 */
export function parseSpec(description: string): { thicknessMm: number | null; lengthMm: number | null; widthMm: number | null } {
  const text = normalizeSpecText(description)

  const cn = text.match(/厚\s*(\d+(?:\.\d+)?)\s*mm?\s*x\s*宽\s*(\d+(?:\.\d+)?)\s*mm?\s*x\s*长\s*(\d+(?:\.\d+)?)\s*mm?/i)
  if (cn) {
    const t = thicknessOf(Number(cn[1]))
    const pair = sizePair(Number(cn[3]), Number(cn[2]))
    if (t != null && pair) return { thicknessMm: t, ...pair }
  }

  const thickFirst = text.match(/(\d+(?:\.\d+)?)\s*mm\s*x\s*(\d+(?:\.\d+)?)\s*mm?\s*x\s*(\d+(?:\.\d+)?)\s*mm\b/i)
  if (thickFirst) {
    const t = thicknessOf(Number(thickFirst[1]))
    const pair = sizePair(Number(thickFirst[3]), Number(thickFirst[2]))
    if (t != null && pair) return { thicknessMm: t, ...pair }
  }

  const lwt = text.match(/(\d+(?:\.\d+)?)\s*x\s*(\d+(?:\.\d+)?)\s*x\s*(\d+(?:\.\d+)?)\s*mm\b/i)
  if (lwt) {
    const t = thicknessOf(Number(lwt[3]))
    const pair = sizePair(Number(lwt[1]), Number(lwt[2]))
    if (t != null && pair) return { thicknessMm: t, ...pair }
  }

  const triple = text.match(/(\d+(?:\.\d+)?)\s*(?:mm)?\s*x\s*(?:宽|长)?\s*(\d{3,4})\s*(?:mm)?\s*x\s*(?:宽|长)?\s*(\d{3,4})\s*(?:mm)?/i)
  if (triple) {
    const t = thicknessOf(Number(triple[1]))
    const pair = sizePair(Number(triple[2]), Number(triple[3]))
    if (t != null && pair) return { thicknessMm: t, ...pair }
  }

  const thick = text.match(/(\d+(?:\.\d+)?)\s*mm\b/i)
  const thicknessMm = thick ? thicknessOf(Number(thick[1])) : null
  const size = text.match(/(\d+(?:\.\d+)?)\s*x\s*(\d+(?:\.\d+)?)(?:\s*mm\b)?/i)
  if (size) {
    const pair = sizePair(Number(size[1]), Number(size[2]))
    if (pair) return { thicknessMm, ...pair }
  }
  return { thicknessMm, lengthMm: null, widthMm: null }
}

export function isChina(origin: string | null | undefined): boolean {
  const value = (origin ?? "").trim()
  return value === "中国" || /^china$/i.test(value) || value === "CN"
}

function usableRows(rows: Shipment[]): Shipment[] {
  return rows.filter((row) => row.isTarget && !(row.anomaly ?? "").includes("完全重复"))
}

export type PriceLine = {
  date: string | null
  exporter: string | null
  origin: string
  description: string
  thicknessMm: number | null
  lengthMm: number | null
  widthMm: number | null
  qty: number | null
  unit: string | null
  amountUsd: number | null
  unitPriceUsd: number | null
  tradeTerm: string | null
  gaps: string[]
  showPrice: boolean
  perKg: UsdKgResult
}

export function chinaPrices(rows: Shipment[]): { lines: PriceLine[]; withPrice: number; zeroAmount: number; noUnitPrice: number; note: string } {
  const china = usableRows(rows).filter((row) => isChina(row.origin))
  const lines = china
    .slice()
    .sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""))
    .map((row) => {
      const gaps: string[] = []
      const amount = row.amountUsd
      const unitPrice = row.unitPriceUsd
      const kind = qtyKind(row.unit)
      const amountOk = (amount ?? 0) > 0
      const unitOk = typeof unitPrice === "number" && unitPrice > 0
      const weightOk = kind === "kg" && typeof row.weightPriceUsd === "number" && row.weightPriceUsd > 0
      const showPrice = amountOk && (unitOk || weightOk)
      const perKg = toUsdPerKg({
        unit: row.unit,
        unitPriceUsd: showPrice ? unitPrice : null,
        weightPriceUsd: showPrice ? row.weightPriceUsd : null,
        thicknessMm: row.thicknessMm,
        lengthMm: row.lengthMm,
        widthMm: row.widthMm,
      })
      if (amount == null) gaps.push("这一票没有金额")
      else if (amount <= 0) gaps.push("金额为 0，不能当参考价")
      if (!showPrice && !(typeof unitPrice === "number" && unitPrice > 0)) gaps.push("没有数量单价，系统不自己用金额除数量")
      if (showPrice && perKg.basis === "unavailable") gaps.push(perKg.note)
      if (!row.thicknessMm && kind !== "kg") gaps.push("货描里读不出厚度")
      if (!row.tradeTerm) gaps.push("提单没写 FOB/CIF，不猜测条款")
      return {
        date: row.date,
        exporter: row.exporter,
        origin: row.origin ?? "中国",
        description: row.description ?? "",
        thicknessMm: row.thicknessMm,
        lengthMm: row.lengthMm,
        widthMm: row.widthMm,
        qty: row.qty,
        unit: row.unit,
        amountUsd: amount != null && amount > 0 ? amount : null,
        unitPriceUsd: showPrice ? perKg.originalPrice : null,
        tradeTerm: row.tradeTerm,
        gaps,
        showPrice,
        perKg,
      }
    })
  const withPrice = lines.filter((line) => line.showPrice).length
  const zeroAmount = china.filter((row) => (row.amountUsd ?? 0) <= 0).length
  const noUnitPrice = china.filter((row) => row.unitPriceUsd == null || row.unitPriceUsd <= 0).length
  const note = china.length
    ? `中国原产 ${china.length} 票。其中 ${withPrice} 票能展示数量单价，${zeroAmount} 票金额为 0，${noUnitPrice} 票没有数量单价。`
    : "导入记录里没有中国原产的目标平板，不能拿来对价。"
  return { lines, withPrice, zeroAmount, noUnitPrice, note }
}

function medianGapDays(dates: string[]): number | null {
  const unique = [...new Set(dates)].sort()
  if (unique.length < 2) return null
  const gaps: number[] = []
  for (let i = 1; i < unique.length; i++) {
    const days = Math.round((Date.parse(unique[i]) - Date.parse(unique[i - 1])) / 86400000)
    if (Number.isFinite(days) && days >= 0) gaps.push(days)
  }
  if (!gaps.length) return null
  gaps.sort((a, b) => a - b)
  return gaps[Math.floor(gaps.length / 2)]
}

export type Brief = {
  facts: { label: string; value: string }[]
  narrative: string
  gaps: string[]
}

export function researchBrief(input: { name: string; shipments: Shipment[]; today: string }): Brief {
  const rows = usableRows(input.shipments)
  const gaps: string[] = []
  if (!rows.length) {
    return {
      facts: [],
      narrative: "待核实：没有可用的目标提单，不能写这家买什么、向谁买、隔多久买。",
      gaps: ["没有目标平板记录"],
    }
  }
  const categories = count(rows.map((row) => row.category).filter(Boolean) as string[])
  const exporters = count(rows.map((row) => (row.exporter && row.exporter.toUpperCase() !== "UNKNOWN" ? row.exporter : "UNKNOWN")))
  const thicknesses = [...new Set(rows.map((row) => row.thicknessMm).filter((n): n is number => n != null))].sort((a, b) => a - b)
  const dates = rows.map((row) => row.date).filter((d): d is string => !!d).sort()
  const last = [...rows].sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""))[0]
  const gapDays = medianGapDays(dates)
  const china = rows.filter((row) => isChina(row.origin)).length
  const zero = rows.filter((row) => (row.amountUsd ?? 0) <= 0).length
  const unknown = exporters.find((item) => item.name === "UNKNOWN")
  if (zero) gaps.push(`${zero} 票金额为 0，不计入采购规模，也不展示成价格`)
  if (unknown) gaps.push(`${unknown.count} 票出口商是 UNKNOWN，不能写成竞品名字`)
  if (!thicknesses.length) gaps.push("货描读不出厚度，规格栏留空")
  if (gapDays == null) gaps.push("日期不足两票，不算采购间隔")
  const topEx = exporters[0]
  const facts = [
    { label: "买什么", value: categories.slice(0, 3).map((item) => `${item.name} ${item.count} 票`).join("，") || "货描没有产品大类" },
    { label: "厚度", value: thicknesses.length ? thicknesses.map((n) => `${n} mm`).join("、") : "读不出来" },
    { label: "向谁买", value: exporters.slice(0, 3).map((item) => `${item.name} ${item.count} 票`).join("，") },
    { label: "频率", value: gapDays == null ? "票数不够" : `${rows.length} 票，间隔中位 ${gapDays} 天` },
    { label: "最近一票", value: last ? `${last.date ?? "无日期"} · ${last.origin ?? "原产国空"} · ${last.exporter || "出口商空"} · ${last.dischargePort || "港口空"}` : "无" },
    { label: "中国货源", value: `${china} / ${rows.length} 票` },
  ]
  const narrative = [
    "待核实：",
    `${input.name} 的样本里有 ${rows.length} 条目标记录`,
    categories[0] ? `，主要是${categories[0].name}` : "",
    thicknesses.length ? `，能读出的厚度是 ${thicknesses.map((n) => `${n} mm`).join("、")}` : "",
    topEx ? `。出现最多的出口商是 ${topEx.name}（${topEx.count} 票）` : "",
    last?.date ? `。最近一票 ${last.date}` : "",
    "。以上是提单字段的归纳，不是背调结论，也不是报价。",
  ].join("")
  return { facts, narrative, gaps }
}

export type Hook = {
  code: string
  title: string
  pain: string
  evidence: string
  confidence: ConfidenceTag
  sanle: string
  question: string
  emailLine: string
  subject: string
  followUp: string
  closer?: string
}

const HOOK_RANK: Record<string, number> = {
  "second-source": 100,
  wet: 90,
  retail: 80,
  gap: 40,
  flooring: 110,
  size: 30,
  facade: 20,
}

function sizePhrase(thicknesses: number[]): string | null {
  const bits = thicknesses.slice(0, 3).map((n) => `${n} mm`)
  if (!bits.length) return null
  if (bits.length === 1) return bits[0]
  if (bits.length === 2) return `${bits[0]} and ${bits[1]}`
  return `${bits.slice(0, -1).join(", ")} and ${bits[bits.length - 1]}`
}

export function buildHooks(input: { productRoute: string; shipments: Shipment[]; today: string }): Hook[] {
  const rows = usableRows(input.shipments)
  const hooks: Hook[] = []
  const floor = floorEvidence(input.productRoute, rows)
  const thicknesses = [...new Set(rows.map((row) => row.thicknessMm).filter((n): n is number => n != null))].sort((a, b) => a - b)
  const size = sizePhrase(thicknesses)
  const named = rows.filter((row) => row.exporter && row.exporter.toUpperCase() !== "UNKNOWN")
  const exporters = count(named.map((row) => row.exporter as string))
  if (exporters[0] && named.length >= 3 && exporters[0].count / named.length >= 0.7) {
    hooks.push({
      code: "second-source",
      title: "第二供应源",
      pain: "货集中在一家工厂。可以谈备选，不要假装知道对方为什么没换。",
      evidence: `${named.length} 票有出口商名字，其中 ${exporters[0].count} 票是 ${exporters[0].name}。`,
      confidence: "可引",
      sanle: "做备选工厂，不要求换掉现有供应商。交期天数【待业务确认】，信里不写天数。",
      question: size ? "Which of those thicknesses do you reorder most?" : "Which thickness do you reorder most?",
      emailLine: size
        ? `${size} flat sheets are what I can cover as a second factory. If your current factory is late on those, that is the only reason to add us. I am not asking you to drop them.`
        : "If one factory covers your flat boards, a second factory helps when that factory is late. I am not asking you to drop them.",
      subject: size ? `A second factory for ${size} boards` : "A second factory for your flat boards",
      followUp: "a second factory for your flat boards",
    })
  }
  if (thicknesses.length) {
    const hits = rows.filter((row) => row.thicknessMm != null).length
    hooks.push({
      code: "size",
      title: "规格对照",
      pain: "货描里能读出厚度，但还不知道哪一个是常补的。",
      evidence: `${hits} 票货描读出厚度：${thicknesses.map((n) => `${n} mm`).join("、")}。读不出的票没有补数字。`,
      confidence: "可引",
      sanle: "三乐有对应厚度的规格书。这一步只对规格，不报价。",
      question: "Which thickness do you reorder most?",
      emailLine: `${size} non-asbestos flat sheets are what I would match. I only need the one you reorder, not a catalogue.`,
      subject: `${size} fibre cement boards`,
      followUp: "the thickness you reorder",
    })
  }
  const dates = rows.map((row) => row.date).filter((d): d is string => !!d).sort()
  const last = dates[dates.length - 1]
  if (last && dates.length >= 2 && !floor.hit) {
    const days = Math.round((Date.parse(input.today) - Date.parse(last)) / 86400000)
    if (days >= 180) {
      hooks.push({
        code: "gap",
        title: "补货间隔",
        pain: "上一票距今较久。间隔来自提单日期，不是对方说的交期。",
        evidence: `上一票 ${last}，距 ${input.today} 有 ${days} 天。`,
        confidence: "参考",
        sanle: "知识库里 6/8 mm 有库存口径，对客前仍是【待业务确认】，信里不写天数。",
        question: "Are you refilling stock this quarter?",
        emailLine: "Flat-board buying goes quiet, then someone needs a container quickly. I would rather know now if you are refilling.",
        subject: "Refilling fibre cement this quarter?",
        followUp: "whether you are refilling this quarter",
      })
    }
  }
  const small = rows.filter((row) => row.qty != null && row.qty > 0 && row.qty < 1000)
  if (/零售/.test(input.productRoute) && small.length >= 2) {
    hooks.push({
      code: "retail",
      title: "零售包装",
      pain: "路线是零售，而且有多票小数量。包装是否要跟门店现货一致，还要问。",
      evidence: `路线含「零售」，${small.length} 票数量低于 1000 ${small[0]?.unit ?? ""}。`.trim(),
      confidence: "参考",
      sanle: "包装和厚度要跟现货一致。具体包装方式【待业务确认】。",
      question: "Which thickness and pack do the stores reorder?",
      emailLine: size
        ? `${size} only works on a shop floor if the pack matches the board already on the shelf. A different thickness comes straight back.`
        : "A store reorder fails when the pack does not match the board already on the shelf.",
      subject: "Same pack your stores already sell",
      followUp: "the pack your stores already sell",
    })
  }
  if (floor.hit) {
    hooks.push({
      code: "flooring",
      title: "无机地板",
      pain: "货描或路线指向地面。无机地板是相对 SPC 和瓷砖的另一种选择。知识库没有 SPC 缺陷对照，信里不写 SPC 的缺陷。",
      evidence: floor.inText ? `货描里有地面材料：${floor.bits.join("、")}。` : "只有产品路线写了地面，货描没有写。",
      confidence: floor.inText ? "参考" : "存疑",
      sanle: "知识库 CN/09：锁扣悬浮安装，防水，A 级防火。相对瓷砖只取冰冷、易碎。耐磨转数和规格数字不写进信。",
      question: "Is the floor you sell SPC, ceramic tile, or a wet-room floor?",
      emailLine: "If the floor you buy is SPC or ceramic tile, inorganic flooring is the other option we make. It is a click-lock floor for rooms that stay wet. Ceramic is cold, and it chips.",
      subject: "Inorganic flooring, beside SPC and tile",
      followUp: "inorganic flooring beside SPC and tile",
      closer: "Sanle also makes inorganic flooring. I will send one page on that floor, not a catalogue.",
    })
  }
  const wetHit = rows.some((row) => /湿区|bathroom|h[uú]medo|wet area/i.test(`${row.description} ${row.category}`)) || /湿区/.test(input.productRoute)
  if (wetHit) {
    const inText = rows.some((row) => /湿区|bathroom|h[uú]medo|wet area/i.test(`${row.description} ${row.category}`))
    hooks.push({
      code: "wet",
      title: "湿区",
      pain: "湿区是纤维水泥相对石膏板的用途，不是从金额推出来的。",
      evidence: inText ? "货描或品类里出现湿区/浴室用语。" : "只有产品路线写了湿区，货描没有写。",
      confidence: inText ? "参考" : "存疑",
      sanle: "知识库：相对石膏板，纤维水泥板可用于湿区，并有 A1 防火、无石棉已列认证。不扩写未取得的认证。",
      question: "Is the job a wet room, an exterior wall, or a dry partition?",
      emailLine: "Plasterboard lets go once the wall stays wet. Fibre cement is the board we use in that room, and on an exposed wall.",
      subject: "Where plasterboard is the wrong board",
      followUp: "boards for wet rooms, where plasterboard fails",
    })
  }
  if (/外墙|facade|幕墙/i.test(input.productRoute) && !hooks.some((hook) => hook.code === "wet")) {
    hooks.push({
      code: "facade",
      title: "外墙防火",
      pain: "路线是外墙。防火是三乐已有卖点，是否是这家的痛点还没证据。",
      evidence: `产品路线：${input.productRoute}。货描没有单独写防火。`,
      confidence: "存疑",
      sanle: "外墙可讲耐候和已取得的 A1。信里先不写防火结论。",
      question: "Is this cladding, or an indoor wall?",
      emailLine: "Cladding and an indoor partition are different boards. I need to know which one you buy before I send a sheet.",
      subject: "Cladding board, or an indoor sheet?",
      followUp: "whether you buy cladding or an indoor sheet",
    })
  }
  return hooks
    .sort((a, b) => Number(a.confidence === "存疑") - Number(b.confidence === "存疑") || (HOOK_RANK[b.code] ?? 0) - (HOOK_RANK[a.code] ?? 0))
    .slice(0, 3)
}

/** 信里只用可引或参考里最锋利的一条。存疑留在卡片上。 */
export function emailHook(hooks: Hook[]): Hook | null {
  return hooks
    .filter((hook) => hook.confidence !== "存疑")
    .sort((a, b) => (HOOK_RANK[b.code] ?? 0) - (HOOK_RANK[a.code] ?? 0))[0] ?? null
}

function floorEvidence(route: string, rows: Shipment[]): { hit: boolean; inText: boolean; bits: string[] } {
  const bits = new Set<string>()
  const text = rows.map((row) => `${row.description ?? ""} ${row.category ?? ""}`).join(" ")
  if (/spc/i.test(text)) bits.add("SPC")
  if (/瓷砖|ceramic tile|baldosa/i.test(text)) bits.add("瓷砖")
  if (/无机地板|inorganic floor/i.test(`${route} ${text}`)) bits.add("无机地板")
  if (/wet floor|piso h[uú]medo|潮湿地面/i.test(text)) bits.add("潮湿地面")
  const inText = bits.size > 0 && (/spc|瓷砖|ceramic tile|baldosa|无机地板|inorganic floor|wet floor|piso h[uú]medo|潮湿地面/i.test(text))
  const hit = inText || /无机地板|inorganic floor|spc|瓷砖/i.test(route)
  return { hit, inText, bits: [...bits] }
}

function count(values: string[]): { name: string; count: number }[] {
  const map = new Map<string, number>()
  for (const value of values) map.set(value, (map.get(value) ?? 0) + 1)
  return [...map.entries()].map(([name, n]) => ({ name, count: n })).sort((a, b) => b.count - a.count)
}
