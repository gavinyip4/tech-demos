import { describe, expect, test } from "bun:test"
import { chinaPrices, parseSpec } from "../server/domain/account-intel"
import { toUsdPerKg } from "../server/domain/usd-per-kg"
import { normalizeTradeUnit } from "../server/importers/units"

/** 字符串来自 Gavin 上传目录 cleaned_records / 全球客户总表，不提交 xlsx。 */
const PERU_GL = "PLACA FIBROCEMENTO SUPERBOARDST DE 1220*2440*12MM"
const PERU_VOLCAN = "PLANCHA LISA VOLCANBOARD 122X244X8.0MM;PLACAS DE FIBROCEMENTOS"
const PERU_SAMPLE = "CEMPANEL 2.44 X 1.22 X 3.5 MM UTILIZADOS EN LA INDUSTRIA"
const PERU_HEXING = "TABLERO DE FIBROCEMENTO, HEXING, 4MM TAMAÑO 1220X2440X4MM"
const GH_KGM =
  "FIBER CEMENT BOARD 1200 X 2400 X 12MM+PLAQUES, PANNEAUX, CARREAUX, TUILES ET ARTICLES SIMIL.EN CELLULOSE-CIMENT"

describe("import price from client workbooks", () => {
  test("parseSpec reads Peru cm boards and meter decimals", () => {
    expect(parseSpec(PERU_GL)).toEqual({ thicknessMm: 12, lengthMm: 2440, widthMm: 1220 })
    expect(parseSpec(PERU_VOLCAN)).toEqual({ thicknessMm: 8, lengthMm: 2440, widthMm: 1220 })
    expect(parseSpec(PERU_SAMPLE)).toEqual({ thicknessMm: 3.5, lengthMm: 2440, widthMm: 1220 })
    expect(parseSpec(PERU_HEXING)).toEqual({ thicknessMm: 4, lengthMm: 2440, widthMm: 1220 })
    expect(parseSpec("PLACA DE FIBROCEMENTO 1220X2440X4.5MM")).toMatchObject({ thicknessMm: 4.5 })
    expect(parseSpec("CEMENT FIBRE BOARD (6MM X 1220MM X 2440MM)")).toEqual({
      thicknessMm: 6,
      lengthMm: 2440,
      widthMm: 1220,
    })
  })

  test("normalizeTradeUnit maps 平方米 and KILOGRAM", () => {
    expect(normalizeTradeUnit("平方米")).toBe("㎡")
    expect(normalizeTradeUnit("KILOGRAM")).toBe("KGM")
    expect(normalizeTradeUnit("千克")).toBe("KGM")
    expect(normalizeTradeUnit("片")).toBe("片")
  })

  test("Peru M2 row from GL TRACKER: declared m2 price converts to ~0.24 USD/kg", () => {
    const spec = parseSpec(PERU_GL)
    const row = toUsdPerKg({
      unit: "M2",
      unitPriceUsd: 4.368,
      weightPriceUsd: 0.636,
      ...spec,
    })
    expect(row.usdPerM2).toBeCloseTo(4.368, 3)
    expect(row.usdPerKg).toBeCloseTo(4.368 / (12 * 1.5), 4)
    expect(row.usdPerKg).toBeGreaterThan(0.2)
    expect(row.usdPerKg).toBeLessThan(3)
  })

  test("Peru MACROFER China line: 1.63 USD/m2 at 4.5mm", () => {
    const spec = parseSpec("PLACA DE FIBROCEMENTO 1220X2440X4.5MM")
    const row = toUsdPerKg({ unit: "M2", unitPriceUsd: 1.62983, ...spec })
    expect(row.usdPerKg).toBeCloseTo(0.2415, 3)
    expect(row.usdPerM2).toBeCloseTo(1.62983, 3)
  })

  test("Ghana KGM when qty≠weight: weight price is USD/kg not quantity price", () => {
    const spec = parseSpec(GH_KGM)
    expect(spec.thicknessMm).toBe(12)
    const bad = toUsdPerKg({
      unit: "KGM",
      unitPriceUsd: 10.5985652173913,
      weightPriceUsd: 0.2216063636363636,
      ...spec,
    })
    expect(bad.usdPerKg).toBeCloseTo(0.2216, 4)
    expect(bad.usdPerM2).toBeCloseTo(0.2216 * 12 * 1.5, 3)
    expect(bad.note).toContain("重量单价")

    const lines = chinaPrices([
      {
        date: "2026-10-28",
        exporter: "LINYI WANLI",
        origin: "中国",
        description: GH_KGM,
        category: "纤维水泥平板",
        qty: 230,
        unit: "KGM",
        amountUsd: 2437.67,
        unitPriceUsd: 10.5985652173913,
        weightPriceUsd: 0.2216063636363636,
        tradeTerm: null,
        thicknessMm: spec.thicknessMm,
        lengthMm: spec.lengthMm,
        widthMm: spec.widthMm,
        isTarget: true,
        anomaly: null,
        dischargePort: "TEMA",
      },
    ])
    expect(lines.lines[0].perKg.usdPerKg).toBeCloseTo(0.2216, 4)
    expect(lines.lines[0].unitPriceUsd).toBeCloseTo(0.2216, 4)
  })
})