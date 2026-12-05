/** 海关/导出表里的数量单位归一成 toUsdPerKg 能识别的写法。 */

export function normalizeTradeUnit(raw: string | null | undefined): string | null {
  const text = (raw ?? "").trim()
  if (!text) return null
  const key = text.toLowerCase().replace(/\s+/g, "")
  const map: Record<string, string> = {
    平方米: "㎡",
    平米: "㎡",
    sqm: "㎡",
    m2: "㎡",
    "m²": "㎡",
    千克: "KGM",
    公斤: "KGM",
    kg: "KGM",
    kgs: "KGM",
    kgm: "KGM",
    kilogram: "KGM",
    kilograms: "KGM",
    片: "片",
    张: "片",
    pc: "PCS",
    pcs: "PCS",
    piece: "PCS",
    pieces: "PCS",
    "piece(s)": "PCS",
  }
  return map[key] ?? text
}