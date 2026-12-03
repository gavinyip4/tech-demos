/** 规则归纳，不是自由发挥。数字只来自已导入的提单字段；推不出来的写缺口。 */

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

export function parseSpec(description: string): { thicknessMm: number | null; lengthMm: number | null; widthMm: number | null } {
  const text = description.replace(/,/g, " ")
  const thick = text.match(/(\d+(?:\.\d+)?)\s*mm\b/i)
  let thicknessMm: number | null = null
  if (thick) {
    const n = Number(thick[1])
    if (n >= 3 && n <= 30) thicknessMm = n
  }
  const size = text.match(/(\d{3,4})\s*[x×*]\s*(\d{3,4})/i)
  let lengthMm: number | null = null
  let widthMm: number | null = null
  if (size) {
    const a = Number(size[1])
    const b = Number(size[2])
    if (a >= 600 && a <= 3660 && b >= 600 && b <= 3660) {
      lengthMm = Math.max(a, b)
      widthMm = Math.min(a, b)
    }
  }
  return { thicknessMm, lengthMm, widthMm }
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
      if (amount == null) gaps.push("这一票没有金额")
      else if (amount <= 0) gaps.push("金额为 0，不能当参考价")
      if (unitPrice == null || unitPrice <= 0) gaps.push("没有数量单价，系统不自己用金额除数量")
      if (row.unit && !/^m2|㎡|平方米$/i.test(row.unit.replace(/\s/g, ""))) gaps.push(`数量单位是 ${row.unit}，不是平方米，不能直接当成美元/㎡`)
      if (!row.thicknessMm) gaps.push("货描里读不出厚度")
      if (!row.tradeTerm) gaps.push("提单没写 FOB/CIF，不猜测条款")
      const showPrice = (amount ?? 0) > 0 && (unitPrice ?? 0) > 0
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
        unitPriceUsd: showPrice ? unitPrice : null,
        tradeTerm: row.tradeTerm,
        gaps,
        showPrice,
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
}

export function buildHooks(input: { productRoute: string; shipments: Shipment[]; today: string }): Hook[] {
  const rows = usableRows(input.shipments)
  const hooks: Hook[] = []
  const named = rows.filter((row) => row.exporter && row.exporter.toUpperCase() !== "UNKNOWN")
  const exporters = count(named.map((row) => row.exporter as string))
  if (exporters[0] && named.length >= 3 && exporters[0].count / named.length >= 0.7) {
    hooks.push({
      code: "second-source",
      title: "第二供应源",
      pain: "样本里的出口商很集中。这只说明货从一家出去，不说明对方不满。",
      evidence: `${named.length} 票有出口商名字，其中 ${exporters[0].count} 票是 ${exporters[0].name}。`,
      confidence: "可引",
      sanle: "可以谈做备选工厂。交期天数【待业务确认】，信里不写天数。",
      question: "If one mill is late, who do you call?",
      emailLine: "A backup mill only matters when the first one is late. I will not guess your current terms.",
    })
  }
  const thicknesses = [...new Set(rows.map((row) => row.thicknessMm).filter((n): n is number => n != null))].sort((a, b) => a - b)
  if (thicknesses.length) {
    const hits = rows.filter((row) => row.thicknessMm != null).length
    hooks.push({
      code: "size",
      title: "规格对照",
      pain: "货描里能读出厚度，但还不知道哪一个是常补的。",
      evidence: `${hits} 票货描读出厚度：${thicknesses.map((n) => `${n} mm`).join("、")}。读不出的票没有补数字。`,
      confidence: "可引",
      sanle: "三乐有对应厚度的规格书。这一步只对规格，不报价。",
      question: "Which thickness do you replenish most?",
      emailLine: `The thicknesses I can match are ${thicknesses.map((n) => `${n} mm`).join(" and ")}.`,
    })
  }
  const dates = rows.map((row) => row.date).filter((d): d is string => !!d).sort()
  const last = dates[dates.length - 1]
  if (last && dates.length >= 2) {
    const days = Math.round((Date.parse(input.today) - Date.parse(last)) / 86400000)
    if (days >= 180) {
      hooks.push({
        code: "gap",
        title: "补货间隔",
        pain: "上一票距今较久。间隔来自提单日期，不是对方说的交期。",
        evidence: `上一票 ${last}，距 ${input.today} 有 ${days} 天。`,
        confidence: "参考",
        sanle: "知识库里 6/8 mm 有库存口径，对客前仍是【待业务确认】，信里不写天数。",
        question: "Are you replenishing this quarter?",
        emailLine: "Checking whether flat boards are still on your buy list.",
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
      question: "Which pack size moves most in your stores?",
      emailLine: "For store replenishment, the pack has to match what you already sell.",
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
      question: "Is this for a wet area, or a dry wall?",
      emailLine: "If this is a wet-area board, gypsum is the wrong comparison.",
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
      question: "Is the board for facade, or for an indoor wall?",
      emailLine: "I will not assume this is a facade job.",
    })
  }
  return hooks.slice(0, 3)
}

/** 信里只用可引或参考的钩子。存疑留在卡片上。 */
export function emailHook(hooks: Hook[]): Hook | null {
  return hooks.find((hook) => hook.confidence !== "存疑") ?? null
}

function count(values: string[]): { name: string; count: number }[] {
  const map = new Map<string, number>()
  for (const value of values) map.set(value, (map.get(value) ?? 0) + 1)
  return [...map.entries()].map(([name, n]) => ({ name, count: n })).sort((a, b) => b.count - a.count)
}
