import { and, eq } from "drizzle-orm"
import type { Db } from "./db/client"
import { buildHooks, chinaPrices, emailHook, normalizeShipment, researchBrief, type Shipment } from "./domain/account-intel"
import { toUsdPerKg } from "./domain/usd-per-kg"
import { competitorShift } from "./domain/research"
import { suggestChannel } from "./domain/cadence"
import { replyDealMarker } from "./domain/reply-deal"
import { hasErrors, lintOutreach } from "./domain/outreach-lint"
import { todayStr } from "./domain/dates"
import { priorityOf } from "./domain/priority"
import { validateOrder, type OrderDraft } from "./domain/order-validation"
import {
  accounts,
  contactPoints,
  contacts,
  dataQualityIssues,
  deals,
  enrollments,
  importRuns,
  interactions,
  markets,
  orders,
  owners,
  quotes,
  researchItems,
  savedViews,
  settings,
  tasks,
  tradeRecords,
} from "./db/schema"

export type Origin = "sample" | "real"

const OPEN = new Set(["pending_approval", "approved", "copied", "open"])

export function readModel(db: Db, origin: Origin) {
  const acc = db.select().from(accounts).where(eq(accounts.dataOrigin, origin)).all()
  const ids = new Set(acc.map((a) => a.id))
  const points = db.select().from(contactPoints).all().filter((p) => ids.has(p.accountId))
  const people = db.select().from(contacts).all().filter((c) => ids.has(c.accountId))
  const taskRows = db.select().from(tasks).all().filter((t) => ids.has(t.accountId))
  const ens = db.select().from(enrollments).all().filter((e) => ids.has(e.accountId))
  const dealRows = db.select().from(deals).all().filter((d) => ids.has(d.accountId))
  const quoteRows = db.select().from(quotes).all().filter((q) => ids.has(q.accountId))
  const orderRows = db.select().from(orders).all().filter((o) => ids.has(o.accountId))
  const timeline = db.select().from(interactions).all().filter((i) => ids.has(i.accountId))
  const trades = db.select().from(tradeRecords).all().filter((t) => t.dataOrigin === origin)
  const marketRows = db.select().from(markets).all()
  return { acc, points, people, taskRows, ens, dealRows, quoteRows, orderRows, timeline, trades, marketRows }
}

function usable(p: { doNotContact: boolean; deliveryStatus: string }) {
  return !p.doNotContact && (p.deliveryStatus === "unknown" || p.deliveryStatus === "ok")
}

type AccountRow = typeof accounts.$inferSelect
type PointRow = typeof contactPoints.$inferSelect

function toAccountCard(a: AccountRow, mine: PointRow[], active: boolean) {
  const year = Number(todayStr().slice(0, 4))
  const priority = priorityOf({
    tier: a.tier,
    score: a.score,
    light: a.light,
    stage: a.stage,
    stockCheck: a.stockCheck,
    stats: a.stats ?? null,
    points: mine.map((p) => ({ kind: p.kind, confidence: p.confidence, usable: usable(p), isGeneric: p.isGeneric })),
    activeEnrollment: active,
    year,
  })
  return {
    id: a.id,
    name: a.name,
    marketCode: a.marketCode,
    tier: a.tier,
    ratingRaw: a.ratingRaw,
    tierLegacy: a.tierLegacy,
    score: a.score,
    light: a.light,
    stage: a.stage,
    ownerId: a.ownerId,
    stockCheck: a.stockCheck,
    productRoute: a.productRoute,
    city: a.city,
    entityType: a.entityType,
    warning: a.warning,
    stats: a.stats,
    priority,
    points: mine.map((p) => ({ id: p.id, kind: p.kind, confidence: p.confidence, usable: usable(p), isGeneric: p.isGeneric, deliveryStatus: p.deliveryStatus })),
  }
}

export function accountCards(db: Db, origin: Origin) {
  const acc = db.select().from(accounts).where(eq(accounts.dataOrigin, origin)).all()
  const ids = new Set(acc.map((a) => a.id))
  const points = db.select().from(contactPoints).all().filter((p) => ids.has(p.accountId))
  const ens = db.select().from(enrollments).all().filter((e) => ids.has(e.accountId))
  return acc
    .map((a) => {
      const mine = points.filter((p) => p.accountId === a.id)
      const active = ens.some((e) => e.accountId === a.id && (e.status === "active" || e.status === "paused"))
      return toAccountCard(a, mine, active)
    })
    .sort((a, b) => b.priority.score - a.priority.score)
}

const PRICE_LINE_LIMIT = 8

/** Quote history only. One account's trades via tr_account, not a full-table scan. */
export function accountPriceHistory(db: Db, id: string) {
  const row = db.select({ id: accounts.id }).from(accounts).where(eq(accounts.id, id)).get()
  if (!row) return null
  const trades = db
    .select()
    .from(tradeRecords)
    .where(and(eq(tradeRecords.accountId, id), eq(tradeRecords.isDuplicate, false)))
    .all()
  const prices = chinaPrices(trades.map(asShipment))
  return { chinaPrices: { ...prices, lines: prices.lines.slice(0, PRICE_LINE_LIMIT) } }
}

export function accountDetail(db: Db, id: string) {
  const row = db.select().from(accounts).where(eq(accounts.id, id)).get()
  if (!row) return null
  const points = db.select().from(contactPoints).where(eq(contactPoints.accountId, id)).all()
  const active = db
    .select()
    .from(enrollments)
    .where(eq(enrollments.accountId, id))
    .all()
    .some((e) => e.status === "active" || e.status === "paused")
  const card = toAccountCard(row, points, active)
  const people = db.select().from(contacts).where(eq(contacts.accountId, id)).all()
  const timeline = db.select().from(interactions).where(eq(interactions.accountId, id)).all().sort((a, b) => b.occurredAt.localeCompare(a.occurredAt))
  const taskRows = db.select().from(tasks).where(eq(tasks.accountId, id)).all()
  const dealRows = db.select().from(deals).where(eq(deals.accountId, id)).all()
  const quoteRows = db.select().from(quotes).where(eq(quotes.accountId, id)).all()
  const orderRows = db.select().from(orders).where(eq(orders.accountId, id)).all()
  const trades = db
    .select()
    .from(tradeRecords)
    .where(and(eq(tradeRecords.accountId, id), eq(tradeRecords.isDuplicate, false)))
    .all()
  const byYear = new Map<string, number>()
  for (const t of trades) {
    if (!t.isTarget || !t.date) continue
    const y = t.date.slice(0, 4)
    byYear.set(y, (byYear.get(y) ?? 0) + (t.amountUsd ?? 0))
  }
  return {
    ...card,
    summary: row.summary,
    entryPoint: row.entryPoint,
    notes: row.notes,
    tags: row.tags,
    address: row.address,
    website: row.website,
    legalId: row.legalId,
    legalIdType: row.legalIdType,
    contacts: people,
    contactPoints: points,
    timeline,
    tasks: taskRows,
    deals: dealRows,
    quotes: quoteRows,
    orders: orderRows,
    tradeYears: [...byYear.entries()].map(([year, usd]) => ({ year, usd })).sort((a, b) => a.year.localeCompare(b.year)),
    recentTrades: trades.filter((t) => t.isTarget).slice(0, 6).map((t) => ({ date: t.date, origin: t.origin, usd: t.amountUsd, port: t.dischargePort, category: t.category })),
    research: researchBrief({ name: row.name, shipments: trades.map(asShipment), today: todayStr() }),
    hooks: buildHooks({ productRoute: row.productRoute, shipments: trades.map(asShipment), today: todayStr() }),
    chinaPrices: chinaPrices(trades.map(asShipment)),
    researchItems: db.select().from(researchItems).where(eq(researchItems.accountId, id)).all().sort((a, b) => b.observedAt.localeCompare(a.observedAt)),
    competitors: competitorShift(trades.map(asShipment), todayStr()),
  }
}

function asShipment(row: {
  date: string | null
  exporter: string | null
  origin: string | null
  description: string | null
  category: string | null
  qty: number | null
  unit: string | null
  amountUsd: number | null
  unitPriceUsd: number | null
  weightPriceUsd?: number | null
  tradeTerm: string | null
  thicknessMm: number | null
  lengthMm: number | null
  widthMm: number | null
  isTarget: boolean
  anomaly: string | null
  dischargePort: string | null
}): Shipment {
  return normalizeShipment({
    date: row.date,
    exporter: row.exporter,
    origin: row.origin,
    description: row.description,
    category: row.category,
    qty: row.qty,
    unit: row.unit,
    amountUsd: row.amountUsd,
    unitPriceUsd: row.unitPriceUsd,
    weightPriceUsd: row.weightPriceUsd,
    tradeTerm: row.tradeTerm,
    thicknessMm: row.thicknessMm,
    lengthMm: row.lengthMm,
    widthMm: row.widthMm,
    isTarget: row.isTarget,
    anomaly: row.anomaly,
    dischargePort: row.dischargePort,
  })
}

export function todayQueue(db: Db, origin: Origin) {
  const { acc, taskRows, points, trades, dealRows } = readModel(db, origin)
  const byId = new Map(acc.map((a) => [a.id, a]))
  const today = todayStr()
  const items = taskRows
    .filter((t) => OPEN.has(t.status))
    .map((t) => {
      const account = byId.get(t.accountId)
      const bucket = t.dueDate < today ? "overdue" : t.dueDate === today ? "today" : "later"
      const mine = points.filter((p) => p.accountId === t.accountId)
      const point = mine.find((p) => p.id === t.contactPointId)
      const advice = t.type === "outreach"
        ? suggestChannel({ channel: t.channel === "whatsapp" ? "whatsapp" : "email", label: t.label ?? "" }, mine)
        : { channel: null, reason: t.type === "channel_check" ? "S1 已发出仍无回复。先打电话或用 WhatsApp 核对是否收到，这一步不发信。" : "" }
      const shipments = trades.filter((row) => row.accountId === t.accountId).map(asShipment)
      const hook = emailHook(buildHooks({ productRoute: account?.productRoute ?? "", shipments, today }))
      const lint = t.type === "outreach" ? lintOutreach({ subject: t.subject, body: t.body ?? "", channel: t.channel === "whatsapp" ? "whatsapp" : "email" }) : []
      const noReply = t.type === "channel_check" || (t.label != null && t.label !== "S1")
      return {
        ...t,
        accountName: account?.name ?? "",
        tier: account?.tier ?? "C",
        marketCode: account?.marketCode ?? "",
        bucket,
        confidence: point?.confidence ?? null,
        channelReason: advice.reason,
        hookTitle: hook?.title ?? null,
        hookConfidence: hook?.confidence ?? null,
        hookEvidence: hook?.evidence ?? null,
        priceClear: hasErrors(lint) === 0,
        noReply,
        inquiryDealId: t.type === "reply" ? dealRows.find((deal) => deal.accountId === t.accountId && deal.note.includes(replyDealMarker(t.id)))?.id ?? null : null,
      }
    })
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
  return {
    today,
    counts: {
      overdue: items.filter((t) => t.bucket === "overdue").length,
      today: items.filter((t) => t.bucket === "today").length,
      pending: items.filter((t) => t.status === "pending_approval").length,
      reply: items.filter((t) => t.type === "reply").length,
      findContact: items.filter((t) => t.type === "find_contact").length,
    },
    items,
  }
}

export function dashboard(db: Db, origin: Origin) {
  const cards = accountCards(db, origin)
  const queue = todayQueue(db, origin)
  const { ens, dealRows } = readModel(db, origin)
  const count = (key: "tier" | "stage" | "light") => {
    const map = new Map<string, number>()
    for (const c of cards) map.set(String(c[key] ?? "未标"), (map.get(String(c[key] ?? "未标")) ?? 0) + 1)
    return [...map.entries()].map(([name, value]) => ({ name, value }))
  }
  const enr = new Map<string, number>()
  for (const e of ens) enr.set(e.status, (enr.get(e.status) ?? 0) + 1)
  const pipe = new Map<string, number>()
  for (const d of dealRows) pipe.set(d.stage, (pipe.get(d.stage) ?? 0) + 1)
  return {
    totals: {
      accounts: cards.length,
      unassigned: cards.filter((c) => !c.ownerId).length,
      stockPending: cards.filter((c) => c.stockCheck === "pending" && c.tier !== "X").length,
      noContact: cards.filter((c) => c.priority.contactability === "none" && c.tier !== "X").length,
    },
    tiers: count("tier"),
    stages: count("stage"),
    lights: count("light"),
    queue: queue.counts,
    enrollments: [...enr.entries()].map(([name, value]) => ({ name, value })),
    pipeline: [...pipe.entries()].map(([name, value]) => ({ name, value })),
  }
}

export function marketOverview(db: Db, code: string, origin: Origin) {
  const market = db.select().from(markets).where(eq(markets.code, code)).get()
  const cards = accountCards(db, origin).filter((a) => a.marketCode === code)
  const trades = db.select().from(tradeRecords).where(eq(tradeRecords.marketCode, code)).all().filter((t) => t.dataOrigin === origin && !t.isDuplicate && t.isTarget)
  const ports = new Map<string, number>()
  const origins = new Map<string, number>()
  const years = new Map<string, number>()
  for (const t of trades) {
    const port = t.dischargePort || "未标注"
    ports.set(port, (ports.get(port) ?? 0) + (t.amountUsd ?? 0))
    const og = t.origin || "未知"
    origins.set(og, (origins.get(og) ?? 0) + (t.amountUsd ?? 0))
    if (t.date) years.set(t.date.slice(0, 4), (years.get(t.date.slice(0, 4)) ?? 0) + (t.amountUsd ?? 0))
  }
  const top = (m: Map<string, number>) => [...m.entries()].map(([name, usd]) => ({ name, usd })).sort((a, b) => b.usd - a.usd).slice(0, 8)
  const prices = trades
    .map((row) => {
      const shipment = normalizeShipment({
        date: row.date,
        exporter: row.exporter,
        origin: row.origin,
        description: row.description,
        category: row.category,
        qty: row.qty,
        unit: row.unit,
        amountUsd: row.amountUsd,
        unitPriceUsd: row.unitPriceUsd,
        weightPriceUsd: row.weightPriceUsd,
        tradeTerm: row.tradeTerm,
        thicknessMm: row.thicknessMm,
        lengthMm: row.lengthMm,
        widthMm: row.widthMm,
        isTarget: row.isTarget,
        anomaly: row.anomaly,
        dischargePort: row.dischargePort,
      })
      const perKg = toUsdPerKg({
        unit: shipment.unit,
        unitPriceUsd: (row.amountUsd ?? 0) > 0 ? shipment.unitPriceUsd : null,
        weightPriceUsd: (row.amountUsd ?? 0) > 0 ? shipment.weightPriceUsd : null,
        thicknessMm: shipment.thicknessMm,
        lengthMm: shipment.lengthMm,
        widthMm: shipment.widthMm,
      })
      return {
        date: row.date,
        importer: row.importerName,
        description: row.description,
        thicknessMm: shipment.thicknessMm,
        lengthMm: shipment.lengthMm,
        widthMm: shipment.widthMm,
        amountUsd: (row.amountUsd ?? 0) > 0 ? row.amountUsd : null,
        perKg,
      }
    })
    .filter((row) => (row.amountUsd ?? 0) > 0 && (row.perKg.originalPrice ?? 0) > 0)
    .sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""))
    .slice(0, 8)
  return { market, accounts: cards.length, tiers: cards.reduce<Record<string, number>>((m, a) => ({ ...m, [a.tier]: (m[a.tier] ?? 0) + 1 }), {}), ports: top(ports), origins: top(origins), years: [...years.entries()].map(([year, usd]) => ({ year, usd })).sort((a, b) => a.year.localeCompare(b.year)), prices }
}

export function qualityReport(db: Db, origin: Origin) {
  const codes = new Set(db.select().from(accounts).where(eq(accounts.dataOrigin, origin)).all().map((a) => a.marketCode))
  const issues = db.select().from(dataQualityIssues).all().filter((i) => codes.has(i.marketCode))
  const runs = db.select().from(importRuns).all().filter((r) => r.dataOrigin === origin)
  return { issues, runs }
}

export function orderWithIssues(db: Db, id: string) {
  const order = db.select().from(orders).where(eq(orders.id, id)).get()
  if (!order) return null
  const draft: OrderDraft = {
    piNo: order.piNo,
    incoterm: order.incoterm,
    destPort: order.destPort,
    paymentTerms: order.paymentTerms,
    containerType: order.containerType,
    containers: order.containers,
    consignee: order.consignee,
    hsCode: order.hsCode,
    lines: order.lines,
    docs: order.docs as OrderDraft["docs"],
    checklist: order.checklist,
    fobConfirmed: order.fobConfirmed,
    quoteValidUntil: order.quoteValidUntil,
    today: todayStr(),
  }
  return { order, issues: validateOrder(draft) }
}

export function meta(db: Db, origin: Origin) {
  return {
    origin,
    today: todayStr(),
    markets: db.select().from(markets).all(),
    owners: db.select().from(owners).all(),
    settings: Object.fromEntries(db.select().from(settings).all().map((s) => [s.key, s.value])),
    views: db.select().from(savedViews).all(),
  }
}
