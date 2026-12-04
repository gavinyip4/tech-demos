import type { Shipment } from "./account-intel"

export type ShareMove = {
  name: string
  recentCount: number
  priorCount: number
  recentShare: number | null
  priorShare: number | null
}

/** 只比较已导入、能点名的出口商。不算价格。 */
export function competitorShift(shipments: Shipment[], today: string): { moves: ShareMove[]; note: string } {
  const rows = shipments.filter((row) => row.isTarget && row.exporter && row.exporter.toUpperCase() !== "UNKNOWN" && !(row.anomaly ?? "").includes("完全重复") && row.date)
  const year = Number(today.slice(0, 4))
  const recent = rows.filter((row) => Number(row.date!.slice(0, 4)) >= year - 1)
  const prior = rows.filter((row) => Number(row.date!.slice(0, 4)) < year - 1)
  const names = [...new Set(rows.map((row) => row.exporter as string))]
  if (rows.length < 2 || names.length === 0) {
    return { moves: [], note: "能点名的出口商不足，不算份额变化。" }
  }
  const moves = names.map((name) => {
    const recentCount = recent.filter((row) => row.exporter === name).length
    const priorCount = prior.filter((row) => row.exporter === name).length
    return {
      name,
      recentCount,
      priorCount,
      recentShare: recent.length ? recentCount / recent.length : null,
      priorShare: prior.length ? priorCount / prior.length : null,
    }
  }).sort((a, b) => b.recentCount + b.priorCount - (a.recentCount + a.priorCount))
  const note = names.length === 1
    ? `能点名的出口商只有 ${names[0]}。没有第二家，看不出谁在抢走份额。`
    : prior.length === 0
      ? "更早的年份没有能点名的票，只能看近两年的结构，不能说谁上升。"
      : "近两年和更早年份的票数对比。这是这家样本里的结构，不是全国份额。"
  return { moves, note }
}

export type ResearchSeed = {
  importKey: string
  kind: "social" | "market" | "policy" | "company"
  title: string
  summary: string
  impact: "利" | "弊" | "中性" | null
  confidence: "可引" | "参考" | "存疑"
  sourceLabel: string
  sourceUrl: string | null
  observedAt: string
  status: "found" | "missing"
}

/** 国别备注来自知识库已写的区域口径。不是客户报价，也不是实时监控。 */
export function countryNotes(marketCode: string, today: string): ResearchSeed[] {
  const latam = marketCode === "PE" || marketCode === "DEMO"
  if (!latam) {
    return [{
      importKey: `market:${marketCode}:missing`,
      kind: "market",
      title: "国别进口备注",
      summary: "这个市场还没有写进知识库口径。未找到可引用的进口或销售笔记。",
      impact: null,
      confidence: "存疑",
      sourceLabel: "知识库尚未收录该国",
      sourceUrl: null,
      observedAt: today,
      status: "missing",
    }]
  }
  const where = marketCode === "PE" ? "秘鲁属于知识库里的拉美口径" : "演示市场沿用知识库的拉美口径，不是真实国别数据"
  return [
    {
      importKey: `market:${marketCode}:price-band`,
      kind: "market",
      title: "区域盘子，不是这家的价格",
      summary: `${where}。CN/10 把拉美写成金额占比小、区域单价全表最低的一档，并建议后置。不能把这个区域数字当成客户采购价。`,
      impact: "弊",
      confidence: "参考",
      sourceLabel: "知识库 CN/10，2026-11-02",
      sourceUrl: null,
      observedAt: "2026-11-02",
      status: "found",
    },
    {
      importKey: `market:${marketCode}:demand`,
      kind: "policy",
      title: "基建和标准板",
      summary: "CN/05 把拉美需求写成基建加中低端标准板。没有核到该国建筑规范原文。",
      impact: "利",
      confidence: "存疑",
      sourceLabel: "知识库 CN/05，2026-11-02",
      sourceUrl: null,
      observedAt: "2026-11-02",
      status: "found",
    },
    {
      importKey: `market:${marketCode}:code`,
      kind: "policy",
      title: "湿区和防火规范",
      summary: "未找到该国湿区或防火强制条文。不能把中国 A1 写成当地准入。",
      impact: null,
      confidence: "存疑",
      sourceLabel: "本次没有公开条文",
      sourceUrl: null,
      observedAt: today,
      status: "missing",
    },
  ]
}

export function missingSocial(today: string): ResearchSeed[] {
  return [
    ["linkedin", "LinkedIn"],
    ["facebook", "Facebook"],
    ["instagram", "Instagram"],
  ].map(([key, title]) => ({
    importKey: `social:${key}`,
    kind: "social" as const,
    title,
    summary: "未找到。应用没有登录社媒，也不会假装在持续监控。",
    impact: null,
    confidence: "存疑" as const,
    sourceLabel: "未检索到公开主页",
    sourceUrl: null,
    observedAt: today,
    status: "missing" as const,
  }))
}
