/**
 * 市场价 / 报价同时保留美元/公斤和美元/㎡。一边算不出来就标不能折算，不把另一边盖掉。
 *
 * 数字只来自已写明的口径，不估算：
 * - 密度 1500 kg/m³：sanle-business-rules §3（Gavin 2026-12 统一值）。
 *   不用 CN/12 逐规格实测密度（6 mm 三乐缺测，禁止补），也不用 CN/11 装柜单重反推。
 * - 标准板 1220×2440 mm = 2.9768 ㎡/片：知识库 CN/01 快速换算原文。只在按片申报且长宽都没写时使用。
 * - 货描写了长和宽（例如 1200×2400、1220×3000，或其他明确毫米数）：面积 = 长(m) × 宽(m)。
 * - 只读到一边、或没有厚度：不能折算，不猜缺的那一边，也不猜厚度。
 *
 * 公式（密度 1500 时）：美元/公斤 = 美元/㎡ ÷（厚度 mm × 1.5）。
 * 反过来：美元/㎡ = 美元/公斤 ×（厚度 mm × 1.5）。
 * 海关数量单位已是公斤：美元/公斤直接用申报单价。按片：美元/公斤 = 片价 ÷（面积 m² × 厚度 mm × 1.5），美元/㎡ = 片价 ÷ 面积。
 */

export const DENSITY_KG_PER_M3 = 1500

export const STANDARD_BOARD = {
  lengthMm: 1220,
  widthMm: 2440,
  areaM2: 2.9768,
  label: "1220×2440",
} as const

export type QtyKind = "kg" | "m2" | "sheet" | "unknown"
export type PriceBasis = "kg-declared" | "converted" | "unavailable"
export type M2Basis = "declared" | "entered" | "converted" | "unavailable" | "empty"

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
  usdPerM2: number | null
  basis: PriceBasis
  basisLabel: string
  m2Basis: M2Basis
  m2BasisLabel: string
  originalUnit: string | null
  originalPrice: number | null
  note: string
  m2Note: string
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

type Area =
  | { ok: true; areaM2: number; label: string; omitted: boolean }
  | { ok: false; note: string }

/** 长宽都空：标准板。只空一边：不能折算。两边都写了：用长×宽，不限死三档规格。 */
function sheetArea(lengthMm: number | null, widthMm: number | null): Area {
  const length = positive(lengthMm)
  const width = positive(widthMm)
  if (length == null && width == null) {
    return { ok: true, areaM2: STANDARD_BOARD.areaM2, label: STANDARD_BOARD.label, omitted: true }
  }
  if (length == null || width == null) {
    return { ok: false, note: "只读到一边的尺寸，不猜测另一边，不能折算" }
  }
  const areaM2 = (length / 1000) * (width / 1000)
  const a = Math.round(Math.min(length, width))
  const b = Math.round(Math.max(length, width))
  return { ok: true, areaM2, label: `${a}×${b}`, omitted: false }
}

function row(input: UsdKgInput, price: number | null, patch: Partial<UsdKgResult> & Pick<UsdKgResult, "note" | "m2Note">): UsdKgResult {
  return {
    usdPerKg: null,
    usdPerM2: null,
    basis: "unavailable",
    basisLabel: "不能折算",
    m2Basis: "unavailable",
    m2BasisLabel: "不能折算",
    originalUnit: input.unit,
    originalPrice: price,
    ...patch,
  }
}

export function toUsdPerKg(input: UsdKgInput): UsdKgResult {
  const kind = qtyKind(input.unit)
  const price = positive(input.unitPriceUsd)
  const weightPrice = positive(input.weightPriceUsd)
  const thickness = positive(input.thicknessMm)

  if (kind === "kg") {
    const declared = price ?? weightPrice
    if (declared == null) {
      return row(input, null, {
        note: "数量单位是公斤，但没有申报单价",
        m2Note: "数量单位是公斤，但没有申报单价，不能折成美元/㎡",
      })
    }
    const kgNote = price != null ? "数量单位已是公斤，直接用申报的数量单价，不乘密度" : "数量单位已是公斤，数量单价空着，改用申报的重量单价"
    if (thickness == null) {
      return row(input, declared, {
        usdPerKg: declared,
        basis: "kg-declared",
        basisLabel: "海关按公斤申报",
        note: kgNote,
        m2Note: "按公斤申报，没有厚度，不能折成美元/㎡",
      })
    }
    return row(input, declared, {
      usdPerKg: declared,
      usdPerM2: declared * thickness * 1.5,
      basis: "kg-declared",
      basisLabel: "海关按公斤申报",
      m2Basis: "converted",
      m2BasisLabel: "按知识库折算",
      note: kgNote,
      m2Note: `公斤单价 ×（${thickness} mm × 1.5）。密度 1500 kg/m³，美元/公斤仍是申报单价`,
    })
  }

  if (price == null) {
    return row(input, null, { note: "没有数量单价，不用金额除数量", m2Note: "没有数量单价，不用金额除数量" })
  }

  if (kind === "m2") {
    const m2 = {
      usdPerM2: price,
      m2Basis: "declared" as const,
      m2BasisLabel: "申报单位就是平方米",
      m2Note: "数量单位已是平方米，直接用申报单价",
    }
    if (thickness == null) {
      return row(input, price, {
        ...m2,
        note: "按平方米申报，货描没有厚度，不能用 1500 kg/m³ 折成美元/公斤",
      })
    }
    return row(input, price, {
      ...m2,
      usdPerKg: price / (thickness * 1.5),
      basis: "converted",
      basisLabel: "按知识库折算",
      note: `平方米单价 ÷（${thickness} mm × 1500 kg/m³）。密度是业务统一值，不是逐规格实测`,
    })
  }

  if (kind === "sheet") {
    if (thickness == null) {
      const area = sheetArea(input.lengthMm, input.widthMm)
      if (!area.ok) return row(input, price, { note: `${area.note}，也没有厚度`, m2Note: area.note })
      const sizeNote = area.omitted ? "货描没有长宽，按知识库标准板 1220×2440 mm（2.9768 ㎡/片）" : `按货描尺寸 ${area.label} mm`
      return row(input, price, {
        usdPerM2: price / area.areaM2,
        m2Basis: "converted",
        m2BasisLabel: "按知识库折算",
        note: "按片申报，没有厚度，不能折成美元/公斤",
        m2Note: `${sizeNote}。片价 ÷ 面积得到美元/㎡，不靠厚度`,
      })
    }
    const area = sheetArea(input.lengthMm, input.widthMm)
    if (!area.ok) return row(input, price, { note: area.note, m2Note: area.note })
    const sizeNote = area.omitted ? "货描没有长宽，按知识库标准板 1220×2440 mm（2.9768 ㎡/片）" : `按货描尺寸 ${area.label} mm`
    return row(input, price, {
      usdPerKg: price / (area.areaM2 * thickness * 1.5),
      usdPerM2: price / area.areaM2,
      basis: "converted",
      basisLabel: "按知识库折算",
      m2Basis: "converted",
      m2BasisLabel: "按知识库折算",
      note: `${sizeNote}，厚度 ${thickness} mm，密度 1500 kg/m³`,
      m2Note: `${sizeNote}。片价 ÷ 面积，美元/公斤另用厚度折，两格都留着`,
    })
  }

  const unitNote = input.unit ? `数量单位「${input.unit}」不是公斤、平方米或片，不折算` : "数量单位空着，不折算"
  return row(input, price, { note: unitNote, m2Note: unitNote })
}

/** 报价售价和成本按平方米录入。美元/㎡原数留下，美元/公斤另算；缺厚度只把公斤标成不能折算。 */
export function m2ToUsdPerKg(usdPerM2: number | null, thicknessMm: number | null): UsdKgResult {
  const converted = toUsdPerKg({
    unit: "m2",
    unitPriceUsd: usdPerM2,
    thicknessMm,
    lengthMm: null,
    widthMm: null,
  })
  if (positive(usdPerM2) == null) {
    return {
      ...converted,
      m2Basis: "empty",
      m2BasisLabel: "未填写",
      m2Note: "美元/㎡空着，没有可折的单价",
      note: "没有美元/㎡，不能折成美元/公斤",
    }
  }
  return {
    ...converted,
    m2Basis: "entered",
    m2BasisLabel: "按平方米录入",
    m2Note: "这一格是美元/㎡本身，没有被折成美元/公斤替换掉",
  }
}
