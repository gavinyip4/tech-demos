/**
 * 市场价 / 报价折成美元/公斤。
 *
 * 数字只来自已写明的口径，不估算：
 * - 密度 1500 kg/m³：sanle-business-rules §3（Gavin 2026-12 统一值）。
 *   不用 CN/12 逐规格实测密度（6 mm 三乐缺测，禁止补），也不用 CN/11 装柜单重反推。
 * - 标准板 1220×2440 mm = 2.9768 ㎡/片：知识库 CN/01 快速换算原文。
 * - 另两档只接受知识库写过的毫米数：1200×2400（CN/01）、1220×3000（CN/01、CN/09、CN/11）。
 *   面积 = 长(m) × 宽(m)，没有另造尺寸。
 *
 * 公式（密度 1500 时）：美元/公斤 = 美元/㎡ ÷（厚度 mm × 1.5）。
 * 海关数量单位已是公斤：直接用申报单价，不乘密度、不看尺寸。
 * 按片申报且货描没有长宽：用标准板。货描写了知识库以外的尺寸：不折算。
 */

export const DENSITY_KG_PER_M3 = 1500

export const STANDARD_BOARD = {
  lengthMm: 1220,
  widthMm: 2440,
  areaM2: 2.9768,
  label: "1220×2440",
} as const

const KB_BOARDS = [
  STANDARD_BOARD,
  { lengthMm: 1200, widthMm: 2400, areaM2: 2.88, label: "1200×2400" },
  { lengthMm: 1220, widthMm: 3000, areaM2: 3.66, label: "1220×3000" },
] as const

export type QtyKind = "kg" | "m2" | "sheet" | "unknown"
export type PriceBasis = "kg-declared" | "converted" | "unavailable"

export type UsdKgInput = {
  unit: string | null
  unitPriceUsd: number | null
  weightPriceUsd?: number | null
  thicknessMm: number | null
  lengthMm: number | null
  widthMm: number | null
}

export type UsdKgResult = {
  usdPerKg: number | null
  basis: PriceBasis
  basisLabel: string
  originalUnit: string | null
  originalPrice: number | null
  note: string
}

const KG = new Set(["kg", "kgs", "kilogram", "kilograms", "kgm", "公斤", "千克"])
const M2 = new Set(["m2", "m²", "㎡", "sqm", "sq.m", "square", "squaremeter", "squaremeters", "平方米"])
const SHEET = new Set(["sheet", "sheets", "pc", "pcs", "piece", "pieces", "px", "plate", "plates", "片", "张"])

export function qtyKind(unit: string | null | undefined): QtyKind {
  const raw = (unit ?? "").trim().toLowerCase().replace(/\s+/g, "")
  if (!raw) return "unknown"
  if (KG.has(raw)) return "kg"
  if (M2.has(raw)) return "m2"
  if (SHEET.has(raw)) return "sheet"
  return "unknown"
}

function positive(n: number | null | undefined): number | null {
  if (typeof n !== "number" || !Number.isFinite(n) || n <= 0) return null
  return n
}

function matchBoard(lengthMm: number | null, widthMm: number | null) {
  if (lengthMm == null || widthMm == null) return null
  const a = Math.round(lengthMm)
  const b = Math.round(widthMm)
  return (
    KB_BOARDS.find(
      (board) => (board.lengthMm === a && board.widthMm === b) || (board.lengthMm === b && board.widthMm === a),
    ) ?? null
  )
}

function unavailable(input: UsdKgInput, price: number | null, note: string): UsdKgResult {
  return {
    usdPerKg: null,
    basis: "unavailable",
    basisLabel: "不能折算",
    originalUnit: input.unit,
    originalPrice: price,
    note,
  }
}

export function toUsdPerKg(input: UsdKgInput): UsdKgResult {
  const kind = qtyKind(input.unit)
  const price = positive(input.unitPriceUsd)
  const weightPrice = positive(input.weightPriceUsd)

  if (kind === "kg") {
    if (price != null) {
      return {
        usdPerKg: price,
        basis: "kg-declared",
        basisLabel: "海关按公斤申报",
        originalUnit: input.unit,
        originalPrice: price,
        note: "数量单位已是公斤，直接用申报的数量单价，不乘密度",
      }
    }
    if (weightPrice != null) {
      return {
        usdPerKg: weightPrice,
        basis: "kg-declared",
        basisLabel: "海关按公斤申报",
        originalUnit: input.unit,
        originalPrice: weightPrice,
        note: "数量单位已是公斤，数量单价空着，改用申报的重量单价",
      }
    }
    return unavailable(input, null, "数量单位是公斤，但没有申报单价")
  }

  if (price == null) return unavailable(input, null, "没有数量单价，不用金额除数量")

  const thickness = positive(input.thicknessMm)
  if (kind === "m2") {
    if (thickness == null) return unavailable(input, price, "按平方米申报，货描没有厚度，不能用 1500 kg/m³ 折成美元/公斤")
    const kgPerM2 = (thickness / 1000) * DENSITY_KG_PER_M3
    return {
      usdPerKg: price / kgPerM2,
      basis: "converted",
      basisLabel: "按知识库折算",
      originalUnit: input.unit,
      originalPrice: price,
      note: `平方米单价 ÷（${thickness} mm × 1500 kg/m³）。密度是业务统一值，不是逐规格实测`,
    }
  }

  if (kind === "sheet") {
    if (thickness == null) return unavailable(input, price, "按片申报，没有厚度，不能折成美元/公斤")
    const declared = matchBoard(input.lengthMm, input.widthMm)
    const missingSize = input.lengthMm == null && input.widthMm == null
    const board = declared ?? (missingSize ? STANDARD_BOARD : null)
    if (!board) {
      return unavailable(input, price, "尺寸不在知识库标准规格（1220×2440、1200×2400、1220×3000）里，不估算面积")
    }
    const kgEach = board.areaM2 * (thickness / 1000) * DENSITY_KG_PER_M3
    const sizeNote = declared ? `按货描尺寸 ${board.label} mm` : "货描没有长宽，按知识库标准板 1220×2440 mm（2.9768 ㎡/片）"
    return {
      usdPerKg: price / kgEach,
      basis: "converted",
      basisLabel: "按知识库折算",
      originalUnit: input.unit,
      originalPrice: price,
      note: `${sizeNote}，厚度 ${thickness} mm，密度 1500 kg/m³`,
    }
  }

  return unavailable(input, price, input.unit ? `数量单位「${input.unit}」不是公斤、平方米或片，不折算` : "数量单位空着，不折算")
}

/** 报价售价和成本都按平方米录入，只拿厚度和统一密度折公斤。 */
export function m2ToUsdPerKg(usdPerM2: number | null, thicknessMm: number | null): UsdKgResult {
  return toUsdPerKg({
    unit: "m2",
    unitPriceUsd: usdPerM2,
    thicknessMm,
    lengthMm: null,
    widthMm: null,
  })
}
