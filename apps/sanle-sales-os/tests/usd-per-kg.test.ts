import { describe, expect, test } from "bun:test"
import { parseSpec } from "../server/domain/account-intel"
import { DENSITY_KG_PER_M3, toUsdPerKg } from "../server/domain/usd-per-kg"

describe("usd per kg", () => {
  test("kilogram customs unit uses matching declared qty and weight prices for m2 side", () => {
    const row = toUsdPerKg({ unit: "KGM", unitPriceUsd: 0.18, weightPriceUsd: 0.18, thicknessMm: 6, lengthMm: 2440, widthMm: 1220 })
    expect(row.basis).toBe("kg-declared")
    expect(row.usdPerKg).toBe(0.18)
    expect(row.usdPerM2).toBeCloseTo(0.18 * 6 * 1.5, 6)
    expect(row.basisLabel).toBe("海关按公斤申报")
    expect(row.m2BasisLabel).toBe("按知识库折算")
  })

  test("kilogram rows prefer weight price when both columns exist", () => {
    const row = toUsdPerKg({
      unit: "KGM",
      unitPriceUsd: 10.59,
      weightPriceUsd: 0.2216,
      thicknessMm: 12,
      lengthMm: 2400,
      widthMm: 1200,
    })
    expect(row.basis).toBe("kg-declared")
    expect(row.usdPerKg).toBeCloseTo(0.2216, 4)
    expect(row.usdPerM2).toBeCloseTo(0.2216 * 12 * 1.5, 4)
  })

  test("missing kilogram quantity price falls back to the declared weight price", () => {
    const row = toUsdPerKg({ unit: "公斤", unitPriceUsd: null, weightPriceUsd: 0.21, thicknessMm: null, lengthMm: null, widthMm: null })
    expect(row.basis).toBe("kg-declared")
    expect(row.usdPerKg).toBe(0.21)
    expect(row.usdPerM2).toBeNull()
    expect(row.m2BasisLabel).toBe("不能折算")
  })

  test("square meters use thickness times 1500 and ignore the weight column", () => {
    const row = toUsdPerKg({ unit: "M2", unitPriceUsd: 9, weightPriceUsd: 0.27, thicknessMm: 4, lengthMm: 2440, widthMm: 1220 })
    expect(DENSITY_KG_PER_M3).toBe(1500)
    expect(row.basis).toBe("converted")
    expect(row.usdPerKg).toBeCloseTo(9 / (4 * 1.5), 6)
    expect(row.usdPerM2).toBe(9)
    expect(row.m2Basis).toBe("declared")
    expect(row.originalPrice).toBe(9)
  })

  test("square meters without thickness are not converted", () => {
    const row = toUsdPerKg({ unit: "㎡", unitPriceUsd: 9, thicknessMm: null, lengthMm: null, widthMm: null })
    expect(row.basis).toBe("unavailable")
    expect(row.usdPerKg).toBeNull()
    expect(row.usdPerM2).toBe(9)
    expect(row.m2BasisLabel).toBe("申报单位就是平方米")
  })

  test("a sheet with no size is not guessed", () => {
    const row = toUsdPerKg({ unit: "PCS", unitPriceUsd: 26.7912, thicknessMm: 6, lengthMm: null, widthMm: null })
    expect(row.basis).toBe("unavailable")
    expect(row.usdPerKg).toBeNull()
    expect(row.usdPerM2).toBeNull()
    expect(row.basisLabel).toBe("不能折算")
  })

  test("a documented 1200 by 2400 sheet uses that area", () => {
    const kgEach = 2.88 * (8 / 1000) * 1500
    const row = toUsdPerKg({ unit: "片", unitPriceUsd: kgEach, thicknessMm: 8, lengthMm: 2400, widthMm: 1200 })
    expect(row.usdPerKg).toBeCloseTo(1, 6)
    expect(row.usdPerM2).toBeCloseTo(kgEach / 2.88, 6)
    expect(row.note).toContain("1200×2400")
  })

  test("an explicit size uses length times width", () => {
    const row = toUsdPerKg({ unit: "sheet", unitPriceUsd: 20, thicknessMm: 8, lengthMm: 2000, widthMm: 1000 })
    expect(row.basis).toBe("converted")
    expect(row.usdPerM2).toBeCloseTo(10, 6)
    expect(row.usdPerKg).toBeCloseTo(20 / (2 * 8 * 1.5), 6)
    expect(row.note).toContain("1000×2000")
  })

  test("one missing side is not guessed", () => {
    const row = toUsdPerKg({ unit: "PCS", unitPriceUsd: 20, thicknessMm: 8, lengthMm: 1220, widthMm: null })
    expect(row.basis).toBe("unavailable")
    expect(row.m2Basis).toBe("unavailable")
    expect(row.usdPerKg).toBeNull()
    expect(row.usdPerM2).toBeNull()
    expect(row.basisLabel).toBe("不能折算")
  })

  test("a sheet without thickness still keeps dollars per square meter when both sides are written", () => {
    const row = toUsdPerKg({ unit: "片", unitPriceUsd: 29.768, thicknessMm: null, lengthMm: 2440, widthMm: 1220 })
    expect(row.usdPerKg).toBeNull()
    expect(row.basisLabel).toBe("不能折算")
    expect(row.usdPerM2).toBeCloseTo(29.768 / (1.22 * 2.44), 4)
  })

  test("a fiber-cement piece price uses 1.5 g/cm3 standard weight", () => {
    const spec = parseSpec("纤维水泥板 6×1220×2440")
    expect(spec).toEqual({ thicknessMm: 6, lengthMm: 2440, widthMm: 1220 })
    const standardKg = (1220 / 1000) * (2440 / 1000) * 6 * 1.5
    const row = toUsdPerKg({ unit: "张", unitPriceUsd: 12, thicknessMm: spec.thicknessMm, lengthMm: spec.lengthMm, widthMm: spec.widthMm })
    expect(standardKg).toBeCloseTo(26.7912, 4)
    expect(row.originalPrice).toBe(12)
    expect(row.usdPerM2).toBeCloseTo(12 / (1.22 * 2.44), 4)
    expect(row.usdPerKg).toBeCloseTo(12 / standardKg, 4)
    expect(row.usdPerKg).toBeGreaterThan(0.2)
    expect(row.usdPerKg).toBeLessThan(5)
    const previousPieceAsSquareMeter = 12 / (6 * 1.5)
    expect(previousPieceAsSquareMeter).toBeGreaterThan((row.usdPerKg ?? 0) * 2)
  })

  test("a calcium silicate square-meter price is high if density is left out", () => {
    const spec = parseSpec("硅酸钙板 8*1220*2440")
    expect(spec.thicknessMm).toBe(8)
    const row = toUsdPerKg({ unit: "平方米", unitPriceUsd: 3.6, thicknessMm: spec.thicknessMm, lengthMm: spec.lengthMm, widthMm: spec.widthMm })
    expect(row.originalPrice).toBe(3.6)
    expect(row.usdPerM2).toBe(3.6)
    expect(row.usdPerKg).toBeCloseTo(3.6 / (8 * 1.5), 6)
    expect(row.usdPerKg).toBeCloseTo(0.3, 6)
    const previousWithoutDensity = 3.6 / 8
    expect(previousWithoutDensity).toBeCloseTo((row.usdPerKg ?? 0) * 1.5, 6)
    expect(previousWithoutDensity).toBeGreaterThan(row.usdPerKg ?? 0)
  })

  test("plates without one side of 厚×宽×长 are not converted", () => {
    const spec = parseSpec("fiber cement board 6×1220")
    expect(spec).toEqual({ thicknessMm: null, lengthMm: null, widthMm: null })
    const row = toUsdPerKg({ unit: "Plates", unitPriceUsd: 10, thicknessMm: spec.thicknessMm, lengthMm: spec.lengthMm, widthMm: spec.widthMm })
    expect(row.basisLabel).toBe("不能折算")
    expect(row.usdPerKg).toBeNull()
  })
})
