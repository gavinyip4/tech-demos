import { describe, expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { approvalGate, applyEvent } from "../server/domain/cadence"
import { DEFAULT_STEPS } from "../server/domain/cadence"
import { addBusinessDays } from "../server/domain/dates"
import { hasErrors, lintOutreach } from "../server/domain/outreach-lint"
import { validateOrder } from "../server/domain/order-validation"
import { priorityOf } from "../server/domain/priority"
import { buildQuote, lookupLoading } from "../server/domain/quote"
import { toUsdPerKg } from "../server/domain/usd-per-kg"
import { buildHooks, chinaPrices, emailHook, parseSpec, researchBrief } from "../server/domain/account-intel"
import { competitorShift } from "../server/domain/research"
import { detectInquiry } from "../server/domain/inquiry"
import { SIGNATURE_TAGLINE, defaultSignature } from "../server/domain/signature"
import { draftCopy } from "../server/domain/templates"
import { openDb } from "../server/db/client"
import { marketOverview } from "../server/queries"
import { importBundleDir } from "../server/importers/bundle"
import { normName } from "../server/importers/names"
import { ensureSeed } from "../server/seed"
import { contactPoints } from "../server/db/schema"

const base = { status: "active" as const, currentStep: 1, nextDueDate: "2026-12-03", stopReason: null }

describe("domain", () => {
  test("business days skip weekends", () => {
    expect(addBusinessDays("2026-12-04", 1)).toBe("2026-12-07")
  })

  test("reply stops the cadence", () => {
    const result = applyEvent(base, DEFAULT_STEPS, { type: "reply", on: "2026-12-03" })
    expect(result.next.status).toBe("stopped_reply")
    expect(result.cancelOpenTasks).toBe(true)
    expect(result.followUps).toContain("reply_sla")
  })

  test("sent schedules the next step", () => {
    const result = applyEvent(base, DEFAULT_STEPS, { type: "sent", on: "2026-12-03" })
    expect(result.next.currentStep).toBe(2)
    expect(result.next.nextDueDate).toBe("2026-12-09")
  })

  test("copy rules block prices and allow the template", () => {
    const bad = lintOutreach({ subject: "Offer", body: "FOB USD 120 per m2, lead time 15 days", channel: "email" })
    expect(hasErrors(bad)).toBeGreaterThan(0)
    const draft = draftCopy({ step: "S1", channel: "email", company: "Demo Harbor Boards（演示）", market: "your market", productRoute: "4/6mm 平板", signature: "Gavin\nSanle Group" })
    expect(hasErrors(lintOutreach({ ...draft, channel: "email" }))).toBe(0)
  })

  test("loading table uses the weight-capped 40HQ figure", () => {
    expect(lookupLoading(1220, 2440, 6, "mid", "20GP")).toMatchObject({ status: "ok", cell: { sheets: 892 } })
    expect(lookupLoading(2440, 1220, 4, "high", "40HQ")).toMatchObject({ status: "ok", cell: { sheets: 1400 } })
    expect(lookupLoading(1220, 3000, 6, "mid", "20GP").status).toBe("wrong_container")
  })

  test("quote stays empty until a cost is typed", () => {
    const empty = buildQuote({
      thicknessMm: 6, lengthMm: 1220, widthMm: 2440, density: "mid", containerType: "20GP", containers: 1, requestedSheets: null,
      exwRmbPerSheet: null, fxRate: null, palletFlatRmb: null, palletVertRmb: null, singleContainerSurchargeRmb: null, hqSurchargeRmb: null,
      freightUsdPerContainer: null, insuranceUsd: null, otherRmb: null, sellUsdPerM2: null, marginFloorPct: 10, incoterm: "FOB", fobConfirmed: false,
    })
    expect(empty.cost).toBeNull()
    expect(empty.perKg.sell.usdPerKg).toBeNull()
    expect(empty.perKg.sell.usdPerM2).toBeNull()
    expect(empty.perKg.sell.m2BasisLabel).toBe("未填写")
    expect(empty.perKg.cost.usdPerKg).toBeNull()
    expect(empty.sheetsPerContainer).toBe(892)
  })

  test("quote sell price converts at 1500 kg per cubic meter", () => {
    const quoted = buildQuote({
      thicknessMm: 6, lengthMm: 1220, widthMm: 2440, density: "mid", containerType: "20GP", containers: 1, requestedSheets: null,
      exwRmbPerSheet: 86.5, fxRate: 7, palletFlatRmb: null, palletVertRmb: null, singleContainerSurchargeRmb: null, hqSurchargeRmb: null,
      freightUsdPerContainer: null, insuranceUsd: null, otherRmb: null, sellUsdPerM2: 9, marginFloorPct: 10, incoterm: "FOB", fobConfirmed: true,
    }, [{ competitor: "演示竞品", priceUsdPerM2: 13.2, spec: "6mm 1220x2440", source: "手工录入" }])
    expect(quoted.perKg.sell.basis).toBe("converted")
    expect(quoted.perKg.sell.usdPerKg).toBeCloseTo(1, 6)
    expect(quoted.perKg.sell.usdPerM2).toBe(9)
    expect(quoted.perKg.sell.m2BasisLabel).toBe("按平方米录入")
    expect(quoted.perKg.cost.usdPerM2).toBeGreaterThan(0)
    expect(quoted.perKg.cost.usdPerKg).toBeGreaterThan(0)
    expect(quoted.competitor?.perKg?.min).toBeCloseTo(13.2 / 9, 6)
    expect(quoted.assumptions.some((line) => line.includes("1500"))).toBe(true)
  })

  test("quote keeps dollars per square meter when thickness is missing", () => {
    const quoted = buildQuote({
      thicknessMm: null, lengthMm: 1220, widthMm: 2440, density: "mid", containerType: "20GP", containers: 1, requestedSheets: null,
      exwRmbPerSheet: null, fxRate: null, palletFlatRmb: null, palletVertRmb: null, singleContainerSurchargeRmb: null, hqSurchargeRmb: null,
      freightUsdPerContainer: null, insuranceUsd: null, otherRmb: null, sellUsdPerM2: 9, marginFloorPct: 10, incoterm: "CFR", fobConfirmed: false,
    })
    expect(quoted.perKg.sell.usdPerM2).toBe(9)
    expect(quoted.perKg.sell.m2BasisLabel).toBe("按平方米录入")
    expect(quoted.perKg.sell.usdPerKg).toBeNull()
    expect(quoted.perKg.sell.basisLabel).toBe("不能折算")
  })

  test("order flags quantity, price and missing fields", () => {
    const issues = validateOrder({
      piNo: "PI-1", incoterm: "DDP", destPort: null, paymentTerms: "OA 30 天", containerType: "20GP", containers: 1, consignee: null, hsCode: "",
      lines: [{ thickness: 6, length: 1220, width: 2440, density: "mid", qty: 5000, unitPrice: 10 }],
      docs: { ciQty: 100 }, checklist: {}, fobConfirmed: false, quoteValidUntil: "2020-01-01", today: "2026-12-03",
    })
    expect(issues.some((i) => i.code === "fit")).toBe(true)
    expect(issues.some((i) => i.code === "price_gate")).toBe(true)
    expect(issues.some((i) => i.code === "port")).toBe(true)
  })

  test("isolated accounts rank last", () => {
    const row = priorityOf({ tier: "X", score: null, light: "红", stage: "待开发", stockCheck: "pending", stats: null, points: [], activeEnrollment: false, year: 2026 })
    expect(row.score).toBe(0)
    expect(row.nextAction).toBe("排除")
  })

  test("unverified contact blocks approval", () => {
    const gate = approvalGate({ point: { confidence: "unverified", isGeneric: false, deliveryStatus: "unknown", doNotContact: false, kind: "email" }, stockCheck: "clear", lintErrors: 0 })
    expect(gate.blockers.some((b) => b.includes("不能批准"))).toBe(true)
    expect(applyEvent(base, DEFAULT_STEPS, { type: "sent", on: "2026-12-03" }).followUps).toContain("channel_check")
  })

  test("names ignore legal suffixes", () => {
    expect(normName("HOMECENTERS PERUANOS S.A.")).toBe("HOMECENTERS PERUANOS")
    expect(normName("BUILDEX S.A.C.")).toBe("BUILDEX")
  })
})

describe("account intel", () => {
  const ship = (patch: Partial<Parameters<typeof chinaPrices>[0][number]>) => ({
    date: "2026-08-06", exporter: "Example Mill", origin: "中国", description: "4mm 1220x2440", category: "纤维水泥平板",
    qty: 1000, unit: "M2", amountUsd: 9000, unitPriceUsd: 9, tradeTerm: "FOB", thicknessMm: 4, lengthMm: 2440, widthMm: 1220,
    isTarget: true, anomaly: null, dischargePort: "演示北港", ...patch,
  })

  test("size is read only from an explicit pattern", () => {
    expect(parseSpec("4mm 1220x2440 flat")).toEqual({ thicknessMm: 4, lengthMm: 2440, widthMm: 1220 })
    expect(parseSpec("纤维水泥板 6×1220×2440")).toEqual({ thicknessMm: 6, lengthMm: 2440, widthMm: 1220 })
    expect(parseSpec("placas sin medida")).toEqual({ thicknessMm: null, lengthMm: null, widthMm: null })
  })

  test("square-meter prices convert and kilogram declarations stay as declared", () => {
    const priced = chinaPrices([ship({})])
    expect(priced.lines[0].perKg.basis).toBe("converted")
    expect(priced.lines[0].perKg.usdPerKg).toBeCloseTo(1.5, 6)
    expect(priced.lines[0].perKg.usdPerM2).toBe(9)
    expect(priced.lines[0].unitPriceUsd).toBe(9)
    const declared = chinaPrices([ship({ unit: "KGM", unitPriceUsd: 0.18, weightPriceUsd: 0.18, amountUsd: 2160, thicknessMm: 6 })])
    expect(declared.lines[0].perKg.basis).toBe("kg-declared")
    expect(declared.lines[0].perKg.usdPerKg).toBe(0.18)
    expect(declared.lines[0].unitPriceUsd).toBe(0.18)
  })

  test("zero amount is a gap and not a price", () => {
    const priced = chinaPrices([ship({ amountUsd: 0, unitPriceUsd: 0, tradeTerm: null, thicknessMm: null, description: "no size" })])
    expect(priced.lines[0].showPrice).toBe(false)
    expect(priced.lines[0].unitPriceUsd).toBeNull()
    expect(priced.lines[0].gaps.some((gap) => gap.includes("金额为 0"))).toBe(true)
    expect(priced.zeroAmount).toBe(1)
  })

  test("hooks stay inside the shipment facts", () => {
    const rows = [ship({}), ship({ date: "2025-05-02", thicknessMm: 6 }), ship({ date: "2025-01-15" })]
    const hooks = buildHooks({ productRoute: "4/6mm 平板", shipments: rows, today: "2026-12-03" })
    expect(hooks.some((hook) => hook.code === "second-source" && hook.confidence === "可引")).toBe(true)
    expect(hooks.some((hook) => hook.code === "size")).toBe(true)
    const brief = researchBrief({ name: "Demo Harbor", shipments: rows, today: "2026-12-03" })
    expect(brief.narrative.startsWith("待核实")).toBe(true)
    const chosen = emailHook(hooks)
    expect(chosen?.code).toBe("second-source")
    const draft = draftCopy({ step: "S1", channel: "email", company: "Demo Harbor Boards（演示海湾建材）", market: "your market", productRoute: "4/6mm 平板", signature: "Gavin\nSanle Group", hookLine: chosen?.emailLine, question: chosen?.question, subjectLine: chosen?.subject, followUp: chosen?.followUp })
    expect(draft.body).toContain("Dear Demo Harbor team")
    expect(chosen?.emailLine.toLowerCase()).toContain("factory")
    expect(chosen?.emailLine.toLowerCase()).not.toContain("mill")
    expect(draft.body).toContain(chosen?.question)
    expect(draft.body).not.toContain("1)")
    expect(draft.body.toLowerCase()).not.toContain("i will not guess")
    expect(draft.body.toLowerCase()).not.toContain("fob")
    expect(draft.body.toLowerCase()).not.toContain("bill of lading")
  })

  test("retail outranks size and a doubtful facade stays off the email", () => {
    const retail = buildHooks({
      productRoute: "零售补货",
      shipments: [ship({ thicknessMm: 8, qty: 600, description: "8mm retail pack" }), ship({ thicknessMm: 6, qty: 400, description: "6mm retail pack" })],
      today: "2026-12-03",
    })
    expect(emailHook(retail)?.code).toBe("retail")
    const facade = buildHooks({
      productRoute: "外墙板",
      shipments: [ship({ exporter: "Example Facade", origin: "智利", description: "facade board", thicknessMm: null, category: "外墙板" })],
      today: "2026-12-03",
    })
    expect(facade.some((hook) => hook.code === "facade" && hook.confidence === "存疑")).toBe(true)
    expect(emailHook(facade)?.code).not.toBe("facade")
  })

  test("inorganic flooring is offered only when the shipment says so", () => {
    const hooks = buildHooks({
      productRoute: "无机地板",
      shipments: [ship({ description: "SPC flooring for a wet floor", category: "无机地板", thicknessMm: null, amountUsd: 0, unitPriceUsd: null })],
      today: "2026-12-03",
    })
    const chosen = emailHook(hooks)
    expect(chosen?.code).toBe("flooring")
    expect(chosen?.emailLine.toLowerCase()).toContain("spc")
    expect(chosen?.emailLine.toLowerCase()).toContain("ceramic")
    expect(chosen?.emailLine).not.toMatch(/4000|ENF|1\.6/)
    const draft = draftCopy({ step: "S1", channel: "email", company: "Demo Floor Supply（演示地面材料）", market: "your market", productRoute: "无机地板", signature: "Gavin\nSanle Group", hookLine: chosen?.emailLine, question: chosen?.question, subjectLine: chosen?.subject, closer: chosen?.closer })
    expect(draft.body).toContain("inorganic flooring")
    expect(draft.body).not.toContain("fibre cement boards")
    expect(buildHooks({ productRoute: "4/6mm 平板", shipments: [ship({})], today: "2026-12-03" }).some((hook) => hook.code === "flooring")).toBe(false)
    const routeOnly = buildHooks({ productRoute: "无机地板", shipments: [ship({ description: "flat board" })], today: "2026-12-03" })
    expect(routeOnly.find((hook) => hook.code === "flooring")?.confidence).toBe("存疑")
    expect(emailHook(routeOnly)?.code).not.toBe("flooring")
  })

  test("share change needs two named mills", () => {
    const rows = [
      ship({ date: "2026-08-06" }),
      ship({ date: "2025-05-02" }),
      ship({ date: "2024-11-01" }),
      ship({ date: "2024-03-01", exporter: "Other Mill Demo" }),
    ]
    const shift = competitorShift(rows, "2026-12-03")
    const example = shift.moves.find((row) => row.name === "Example Mill")
    const other = shift.moves.find((row) => row.name === "Other Mill Demo")
    expect(example?.recentShare).toBe(1)
    expect(other?.priorShare).toBe(0.5)
    expect(other?.recentCount).toBe(0)
  })
})

describe("inbound", () => {
  test("signature uses the locked factory tagline", () => {
    const sign = defaultSignature()
    expect(sign).toContain("Best regards,")
    expect(sign).toContain(SIGNATURE_TAGLINE)
    expect(sign).toContain("WhatsApp: +8618988677566")
    expect(sign).toContain("https://www.sanlejt.com/")
    expect(sign.toLowerCase()).not.toContain("mill")
    const draft = draftCopy({ step: "S1", channel: "email", company: "Demo Harbor Boards", market: "your market", productRoute: "平板", signature: sign, hookLine: "We can cover 6 mm as a second factory.", question: "Which thickness do you reorder most?" })
    expect(draft.body).toContain(SIGNATURE_TAGLINE)
    expect(draft.body.toLowerCase()).not.toContain("mill")
  })

  test("inquiry rules stay unverified and ignore a thank-you", () => {
    expect(detectInquiry("Can you be a second factory for a wet room?").inquiry).toBe(true)
    expect(detectInquiry("Thanks, file received.").inquiry).toBe(false)
  })
})

describe("sample import", () => {
  test("demo bundle has no real inboxes", () => {
    const dir = mkdtempSync(join(tmpdir(), "sanle-"))
    const { db } = openDb(join(dir, "t.db"))
    ensureSeed(db)
    const points = db.select().from(contactPoints).all()
    expect(points.length).toBeGreaterThan(0)
    for (const p of points) {
      if (p.kind === "email") expect(p.value.endsWith("@example.com") || p.value.endsWith("@example.net")).toBe(true)
    }
    expect(db.query).toBeDefined
    const prices = marketOverview(db, "DEMO", "sample").prices
    const declared = prices.find((row) => row.perKg.originalUnit === "KGM")
    expect(declared?.perKg.basis).toBe("kg-declared")
    expect(declared?.perKg.usdPerKg).toBe(0.18)
    expect(declared?.perKg.usdPerM2).toBeCloseTo(0.18 * 6 * 1.5, 4)
    const standard = prices.find((row) => row.description?.includes("no size"))
    expect(standard?.perKg.basis).toBe("unavailable")
    expect(standard?.perKg.usdPerKg).toBeNull()
    expect(standard?.perKg.originalPrice).toBe(26.7912)
    const odd = prices.find((row) => row.description?.includes("1000x2000"))
    expect(odd?.perKg.basis).toBe("converted")
    expect(odd?.perKg.usdPerM2).toBeCloseTo(10, 4)
    expect(odd?.perKg.usdPerKg).toBeCloseTo(20 / 24, 4)
    rmSync(dir, { recursive: true, force: true })
  })
})

void importBundleDir
