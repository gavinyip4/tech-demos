import { describe, expect, test } from "bun:test"
import { DENSITY_KG_PER_M3, STANDARD_BOARD, toUsdPerKg } from "../server/domain/usd-per-kg"

describe("usd per kg", () => {
  test("kilogram customs unit uses the declared price and ignores thickness", () => {
    const row = toUsdPerKg({ unit: "KGM", unitPriceUsd: 0.18, weightPriceUsd: 0.5, thicknessMm: 6, lengthMm: 2440, widthMm: 1220 })
    expect(row.basis).toBe("kg-declared")
    expect(row.usdPerKg).toBe(0.18)
    expect(row.basisLabel).toBe("海关按公斤申报")
  })

  test("missing kilogram quantity price falls back to the declared weight price", () => {
    const row = toUsdPerKg({ unit: "公斤", unitPriceUsd: null, weightPriceUsd: 0.21, thicknessMm: null, lengthMm: null, widthMm: null })
    expect(row.basis).toBe("kg-declared")
    expect(row.usdPerKg).toBe(0.21)
  })

  test("square meters use thickness times 1500 and ignore the weight column", () => {
    const row = toUsdPerKg({ unit: "M2", unitPriceUsd: 9, weightPriceUsd: 0.27, thicknessMm: 4, lengthMm: 2440, widthMm: 1220 })
    expect(DENSITY_KG_PER_M3).toBe(1500)
    expect(row.basis).toBe("converted")
    expect(row.usdPerKg).toBeCloseTo(9 / (4 * 1.5), 6)
    expect(row.originalPrice).toBe(9)
  })

  test("square meters without thickness are not converted", () => {
    const row = toUsdPerKg({ unit: "㎡", unitPriceUsd: 9, thicknessMm: null, lengthMm: null, widthMm: null })
    expect(row.basis).toBe("unavailable")
    expect(row.usdPerKg).toBeNull()
  })

  test("a sheet with no size uses the knowledge-base standard board", () => {
    const kgEach = STANDARD_BOARD.areaM2 * (6 / 1000) * 1500
    const row = toUsdPerKg({ unit: "PCS", unitPriceUsd: kgEach, thicknessMm: 6, lengthMm: null, widthMm: null })
    expect(STANDARD_BOARD.areaM2).toBe(2.9768)
    expect(row.basis).toBe("converted")
    expect(row.usdPerKg).toBeCloseTo(1, 6)
    expect(row.note).toContain("1220×2440")
  })

  test("a documented 1200 by 2400 sheet uses that area", () => {
    const kgEach = 2.88 * (8 / 1000) * 1500
    const row = toUsdPerKg({ unit: "片", unitPriceUsd: kgEach, thicknessMm: 8, lengthMm: 2400, widthMm: 1200 })
    expect(row.usdPerKg).toBeCloseTo(1, 6)
    expect(row.note).toContain("1200×2400")
  })

  test("a size outside the knowledge base is not estimated", () => {
    const row = toUsdPerKg({ unit: "sheet", unitPriceUsd: 20, thicknessMm: 8, lengthMm: 2000, widthMm: 1000 })
    expect(row.basis).toBe("unavailable")
    expect(row.usdPerKg).toBeNull()
    expect(row.note).toContain("不估算")
  })
})
