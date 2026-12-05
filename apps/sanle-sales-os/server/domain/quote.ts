/** 装柜数字来自知识库 CN/11（工厂口径 2026-11-05）。这里没有售价。 */

import { parseSpec } from "./account-intel"
import { m2ToUsdPerKg, type UsdKgResult } from "./usd-per-kg"

export type Density = "mid" | "high"
export type ContainerType = "20GP" | "40HQ"

export type LoadCell = { sheets: number; kgPerSheet: number | null; note?: string }

const MID_20: Record<string, LoadCell> = {
  "3.5": { sheets: 1524, kgPerSheet: 15.5 },
  "4": { sheets: 1338, kgPerSheet: 17.6 },
  "4.5": { sheets: 1164, kgPerSheet: 20 },
  "5": { sheets: 1098, kgPerSheet: 22 },
  "6": { sheets: 892, kgPerSheet: 26.3 },
  "8": { sheets: 672, kgPerSheet: 35.1 },
  "9": { sheets: 582, kgPerSheet: 39.5 },
  "10": { sheets: 534, kgPerSheet: 43.9 },
  "12": { sheets: 446, kgPerSheet: 52.7 },
  "15": { sheets: 358, kgPerSheet: 65.8 },
  "16": { sheets: 320, kgPerSheet: 73 },
  "18": { sheets: 284, kgPerSheet: 80 },
  "20": { sheets: 252, kgPerSheet: 89 },
}

const HIGH_20: Record<string, LoadCell> = {
  "4": { sheets: 1324, kgPerSheet: 20 },
  "4.5": { sheets: 1108, kgPerSheet: 22.6 },
  "5": { sheets: 1062, kgPerSheet: 24.6 },
  "6": { sheets: 862, kgPerSheet: 30.6 },
  "8": { sheets: 652, kgPerSheet: 40.7 },
  "9": { sheets: 560, kgPerSheet: 45.8 },
  "10": { sheets: 516, kgPerSheet: 50.9 },
  "12": { sheets: 432, kgPerSheet: 61.1 },
  "15": { sheets: 342, kgPerSheet: 74 },
  "18": { sheets: 284, kgPerSheet: 88 },
  "20": { sheets: 252, kgPerSheet: 98 },
  "24": { sheets: 208, kgPerSheet: 125 },
  "25": { sheets: 202, kgPerSheet: 130 },
  "30": { sheets: 176, kgPerSheet: 147 },
}

const MID_40: Record<string, LoadCell> = {
  "4": { sheets: 1377, kgPerSheet: 17.6 },
  "5": { sheets: 1143, kgPerSheet: 22 },
  "6": { sheets: 918, kgPerSheet: 26.3 },
  "8": { sheets: 693, kgPerSheet: 35.1 },
  "9": { sheets: 594, kgPerSheet: 39.5 },
  "10": { sheets: 549, kgPerSheet: 43.9 },
  "12": { sheets: 459, kgPerSheet: 52.7 },
  "15": { sheets: 369, kgPerSheet: 65.8 },
  "18": { sheets: 306, kgPerSheet: 80 },
  "20": { sheets: 270, kgPerSheet: 89 },
}

const HIGH_40: Record<string, LoadCell> = {
  "4": { sheets: 1400, kgPerSheet: 20, note: "9 托理论 1422 片、28.4t，按 28t 限重改为 1400 片" },
  "5": { sheets: 1138, kgPerSheet: 24.6, note: "理论 1143 片超 28t，按限重改为 1138 片" },
  "6": { sheets: 915, kgPerSheet: 30.6, note: "理论 918 片超 28t，按限重改为 915 片" },
  "8": { sheets: 687, kgPerSheet: 40.7, note: "理论 693 片超 28t，按限重改为 687 片" },
  "9": { sheets: 585, kgPerSheet: 45.8 },
  "10": { sheets: 549, kgPerSheet: 50.9 },
  "12": { sheets: 458, kgPerSheet: 61.1, note: "理论 459 片超 28t，按限重改为 458 片" },
  "15": { sheets: 369, kgPerSheet: 74 },
  "18": { sheets: 306, kgPerSheet: 88 },
  "20": { sheets: 270, kgPerSheet: 98 },
  "24": { sheets: 224, kgPerSheet: 125, note: "理论 225 片超 28t，按限重改为 224 片" },
  "25": { sheets: 215, kgPerSheet: 130, note: "理论 216 片超 28t，按限重改为 215 片" },
  "30": { sheets: 189, kgPerSheet: 147 },
}

const LONG_MID_40: Record<string, LoadCell> = {
  "5": { sheets: 990, kgPerSheet: null },
  "6": { sheets: 846, kgPerSheet: null },
  "8": { sheets: 630, kgPerSheet: null },
  "9": { sheets: 558, kgPerSheet: null },
  "10": { sheets: 504, kgPerSheet: null },
  "12": { sheets: 414, kgPerSheet: null },
}

const LONG_HIGH_40: Record<string, LoadCell> = {
  "5": { sheets: 909, kgPerSheet: null, note: "高密度 3000mm 为约 27.5t 反算，托内片数待工厂确认" },
  "6": { sheets: 758, kgPerSheet: null, note: "高密度 3000mm 为约 27.5t 反算，托内片数待工厂确认" },
  "8": { sheets: 573, kgPerSheet: null, note: "高密度 3000mm 为约 27.5t 反算，托内片数待工厂确认" },
  "9": { sheets: 509, kgPerSheet: null, note: "高密度 3000mm 为约 27.5t 反算，托内片数待工厂确认" },
  "10": { sheets: 458, kgPerSheet: null, note: "高密度 3000mm 为约 27.5t 反算，托内片数待工厂确认" },
  "12": { sheets: 382, kgPerSheet: null, note: "高密度 3000mm 为约 27.5t 反算，托内片数待工厂确认" },
}

export const PALLETS: Record<ContainerType, { flat: number; vertical: number; label: string }> = {
  "20GP": { flat: 6, vertical: 2, label: "6 平托 + 2 竖托" },
  "40HQ": { flat: 9, vertical: 0, label: "9 平托（不加竖托）" },
}

export const WEIGHT_LIMIT_KG = 28000

export function thickKey(n: number): string {
  const x = Math.round(n * 10) / 10
  return Number.isInteger(x) ? String(x) : String(x)
}

export function sizeKey(lengthMm: number, widthMm: number): string {
  const a = Math.round(lengthMm)
  const b = Math.round(widthMm)
  return `${Math.min(a, b)}x${Math.max(a, b)}`
}

export type LoadLookup =
  | { status: "ok"; cell: LoadCell; size: string; pallets: (typeof PALLETS)["20GP"] }
  | { status: "wrong_container"; reason: string }
  | { status: "missing"; reason: string }

export function lookupLoading(
  lengthMm: number,
  widthMm: number,
  thicknessMm: number,
  density: Density,
  container: ContainerType,
): LoadLookup {
  const size = sizeKey(lengthMm, widthMm)
  const key = thickKey(thicknessMm)
  const pallets = PALLETS[container]
  if (size === "1220x3000" && container === "20GP") {
    return { status: "wrong_container", reason: "知识库口径：3000mm 长板按 40 尺报价，不走 20 尺" }
  }
  const table =
    size === "1220x2440"
      ? density === "mid"
        ? container === "20GP"
          ? MID_20
          : MID_40
        : container === "20GP"
          ? HIGH_20
          : HIGH_40
      : size === "1220x3000"
        ? density === "mid"
          ? LONG_MID_40
          : LONG_HIGH_40
        : null
  if (!table) {
    return { status: "missing", reason: `知识库未收录 ${size} mm 的装柜片数，需向工厂确认（不估算）` }
  }
  const cell = table[key]
  if (!cell) {
    return { status: "missing", reason: `知识库未收录 ${thicknessMm}mm ${density === "mid" ? "中密度" : "高密度"} ${container} 的装柜片数` }
  }
  return { status: "ok", cell, size, pallets }
}

export type QuoteInput = {
  thicknessMm: number | null
  lengthMm: number | null
  widthMm: number | null
  density: Density
  containerType: ContainerType
  containers: number | null
  requestedSheets: number | null
  exwRmbPerSheet: number | null
  fxRate: number | null
  palletFlatRmb: number | null
  palletVertRmb: number | null
  singleContainerSurchargeRmb: number | null
  hqSurchargeRmb: number | null
  freightUsdPerContainer: number | null
  insuranceUsd: number | null
  otherRmb: number | null
  sellUsdPerM2: number | null
  marginFloorPct: number | null
  incoterm: string
  fobConfirmed: boolean
}

export type QuoteHint = { level: "info" | "warn" | "error"; text: string }

export type CompetitorPoint = { competitor: string; priceUsdPerM2: number; spec: string; source: string; incoterm?: string }

const num = (n: number | null | undefined) => (typeof n === "number" && Number.isFinite(n) ? n : null)

export function buildQuote(input: QuoteInput, competitors: CompetitorPoint[] = []) {
  const assumptions: string[] = []
  const hints: QuoteHint[] = []
  const containers = num(input.containers)
  const length = num(input.lengthMm)
  const width = num(input.widthMm)
  const thickness = num(input.thicknessMm)

  assumptions.push("装柜片数与限重来自知识库 CN/11，不是估算。托盘费 150/300 元在知识库中仍待确认是售价还是押金。")
  assumptions.push("毛利底线、汇率、各项费用只有在你填写之后才参与计算。系统没有内置售价。")
  assumptions.push("美元/公斤和美元/㎡一起留着，不互相替换。报价按平方米录入，有厚度时用厚度 × 密度 1500 kg/m³ 折公斤（业务统一值）。没有厚度就标不能折算。海关按片且没写长宽时用知识库标准板 1220×2440 mm（2.9768 ㎡）；写了长和宽就按长×宽。")

  let loading: LoadLookup | null = null
  if (length && width && thickness) {
    loading = lookupLoading(length, width, thickness, input.density, input.containerType)
    if (loading.status === "ok" && loading.cell.note) assumptions.push(loading.cell.note)
    if (loading.status !== "ok") hints.push({ level: "error", text: loading.reason })
  } else {
    hints.push({ level: "warn", text: "厚度或尺寸未填全，还不能查装柜表" })
  }

  const sheetsPer = loading?.status === "ok" ? loading.cell.sheets : null
  const kgEach = loading?.status === "ok" ? loading.cell.kgPerSheet : null
  const pallets = PALLETS[input.containerType]
  const totalSheets = sheetsPer != null && containers != null ? sheetsPer * containers : null
  const requested = num(input.requestedSheets)
  const area = length && width ? (length / 1000) * (width / 1000) : null

  if (requested != null && sheetsPer != null && containers != null && requested > sheetsPer * containers) {
    hints.push({
      level: "error",
      text: `要货 ${requested} 片，超过 ${containers}×${input.containerType} 可装 ${sheetsPer * containers} 片`,
    })
  }
  if (kgEach != null && sheetsPer != null) {
    const tons = (sheetsPer * kgEach) / 1000
    if (tons > 28) hints.push({ level: "error", text: `单柜净重约 ${tons.toFixed(1)}t，超过 28t 限重` })
  } else if (loading?.status === "ok") {
    assumptions.push("该规格知识库未给单重，无法校核 28t")
  }
  if (containers === 1) {
    hints.push({ level: "info", text: "知识库口径（待工厂确认）：2 个柜起为最低价，1 个柜另加费用。未填写的附加费不会自动加进成本。" })
  }
  if (/DDP/i.test(input.incoterm)) hints.push({ level: "warn", text: "DDP：知识库建议新手慎接，先用货代试单" })
  if (/CIF|CFR|DDP/i.test(input.incoterm) && num(input.freightUsdPerContainer) == null) {
    hints.push({ level: "warn", text: `${input.incoterm} 通常含海运费，运费空着，美元成本不完整` })
  }
  if (/CIF|DDP/i.test(input.incoterm) && num(input.insuranceUsd) == null) {
    hints.push({ level: "warn", text: `${input.incoterm} 通常含保险，保险费空着` })
  }

  const exw = num(input.exwRmbPerSheet)
  const fx = num(input.fxRate)
  let cost: {
    sheetRmb: number
    palletRmb: number
    surchargeRmb: number
    otherRmb: number
    totalRmb: number
    freightUsd: number
    insuranceUsd: number
    totalUsd: number | null
    usdPerSheet: number | null
    usdPerM2: number | null
  } | null = null

  if (exw == null) {
    hints.push({ level: "info", text: "出厂单价未填。成本留空——这里不会编造价格。" })
  } else if (totalSheets == null || containers == null) {
    hints.push({ level: "warn", text: "还缺柜数或装柜片数，暂时乘不出总成本" })
  } else {
    const flat = num(input.palletFlatRmb) ?? 0
    const vert = num(input.palletVertRmb) ?? 0
    if (num(input.palletFlatRmb) == null && num(input.palletVertRmb) == null) {
      assumptions.push("托盘费未填，本算式按 0。知识库登记过平托 150 / 竖托 300 元，但是否收取仍待确认。")
    }
    const palletRmb = containers * (pallets.flat * flat + pallets.vertical * vert)
    const oneOff = containers === 1 ? (num(input.singleContainerSurchargeRmb) ?? 0) : 0
    const hq = input.containerType === "40HQ" ? (num(input.hqSurchargeRmb) ?? 0) : 0
    if (input.containerType === "40HQ" && num(input.hqSurchargeRmb) == null) {
      assumptions.push("40HQ 附加费未填，按 0。知识库有 RMB 800/柜 的待确认口径。")
    }
    const surchargeRmb = containers * (oneOff + hq)
    const other = num(input.otherRmb) ?? 0
    const sheetRmb = exw * totalSheets
    const totalRmb = sheetRmb + palletRmb + surchargeRmb + other
    const freight = (num(input.freightUsdPerContainer) ?? 0) * containers
    const insurance = num(input.insuranceUsd) ?? 0
    const totalUsd = fx ? totalRmb / fx + freight + insurance : null
    if (!fx) assumptions.push("未填汇率，只给出人民币成本")
    const usdPerSheet = totalUsd != null ? totalUsd / totalSheets : null
    const usdPerM2 = totalUsd != null && area ? totalUsd / (area * totalSheets) : null
    cost = { sheetRmb, palletRmb, surchargeRmb, otherRmb: other, totalRmb, freightUsd: freight, insuranceUsd: insurance, totalUsd, usdPerSheet, usdPerM2 }
  }

  const sell = num(input.sellUsdPerM2)
  let margin: { pct: number; belowFloor: boolean } | null = null
  if (sell != null && !input.fobConfirmed) {
    hints.push({ level: "error", text: "真实 FOB 未确认。售价只能内部试算，不能发给客户。" })
  }
  if (sell != null && cost?.usdPerM2 != null && sell > 0) {
    const pct = ((sell - cost.usdPerM2) / sell) * 100
    const floor = num(input.marginFloorPct)
    const below = floor != null && pct < floor
    margin = { pct, belowFloor: below }
    if (floor == null) assumptions.push("未设毛利底线，不做底线判断")
    if (below) hints.push({ level: "warn", text: `毛利 ${pct.toFixed(1)}% 低于你设的底线 ${input.marginFloorPct}%` })
    if (pct < 0) hints.push({ level: "error", text: "售价低于成本" })
  }

  const related = competitors.filter((c) => thickness != null && c.spec.includes(String(thickness)))
  const competitorKg = related
    .map((point) => {
      const spec = parseSpec(point.spec)
      return m2ToUsdPerKg(point.priceUsdPerM2, spec.thicknessMm)
    })
    .filter((row): row is UsdKgResult & { usdPerKg: number } => row.usdPerKg != null)
  const competitor =
    related.length === 0
      ? null
      : {
          min: Math.min(...related.map((c) => c.priceUsdPerM2)),
          max: Math.max(...related.map((c) => c.priceUsdPerM2)),
          points: related,
          label: "用户录入的区间，不是系统测算，也不是报价",
          perKg:
            competitorKg.length === 0
              ? null
              : {
                  min: Math.min(...competitorKg.map((row) => row.usdPerKg)),
                  max: Math.max(...competitorKg.map((row) => row.usdPerKg)),
                  basisLabel: "按知识库折算" as const,
                  note: competitorKg[0].note,
                },
        }

  const perKg = {
    sell: m2ToUsdPerKg(sell, thickness),
    cost: m2ToUsdPerKg(cost?.usdPerM2 ?? null, thickness),
  }

  return {
    assumptions,
    hints,
    loading: loading?.status === "ok" ? { ...loading.cell, size: loading.size, pallets, weightLimitKg: WEIGHT_LIMIT_KG } : null,
    loadingStatus: loading?.status ?? "missing",
    sheetsPerContainer: sheetsPer,
    totalSheets,
    areaM2PerSheet: area,
    netTons: kgEach != null && sheetsPer != null ? (sheetsPer * kgEach) / 1000 : null,
    cost,
    margin,
    competitor,
    perKg,
  }
}
