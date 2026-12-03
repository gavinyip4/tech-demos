import { eq, inArray } from "drizzle-orm"
import { resolve } from "node:path"
import { ROOT, type Db } from "./db/client"
import { ensureBase, saveDeal, saveOrder } from "./actions"
import { addDays, todayStr } from "./domain/dates"
import { lintOutreach } from "./domain/outreach-lint"
import { buildQuote } from "./domain/quote"
import { buildHooks, emailHook, normalizeShipment, type Shipment } from "./domain/account-intel"
import { draftCopy } from "./domain/templates"
import { importBundleDir } from "./importers/bundle"
import { accounts, competitorPrices, contactPoints, contacts, deals, enrollments, interactions, orders, quotes, savedViews, settings, tasks, tradeRecords } from "./db/schema"

export function ensureSeed(db: Db) {
  ensureBase(db)
  const version = db.select().from(settings).where(eq(settings.key, "demoBriefVersion")).get()
  if (version?.value === "4") return
  wipeSample(db)
  importBundleDir(db, resolve(ROOT, "sample-data/demo"), "sample")
  seedWorkflow(db)
  db.insert(settings).values({ key: "demoBriefVersion", value: "4" }).onConflictDoUpdate({ target: settings.key, set: { value: "4" } }).run()
}

function wipeSample(db: Db) {
  const ids = db.select().from(accounts).all().filter((row) => row.dataOrigin === "sample" || row.marketCode === "DEMO").map((row) => row.id)
  if (ids.length) {
    db.delete(tasks).where(inArray(tasks.accountId, ids)).run()
    db.delete(enrollments).where(inArray(enrollments.accountId, ids)).run()
    db.delete(deals).where(inArray(deals.accountId, ids)).run()
    db.delete(quotes).where(inArray(quotes.accountId, ids)).run()
    db.delete(orders).where(inArray(orders.accountId, ids)).run()
    db.delete(interactions).where(inArray(interactions.accountId, ids)).run()
    db.delete(contactPoints).where(inArray(contactPoints.accountId, ids)).run()
    db.delete(contacts).where(inArray(contacts.accountId, ids)).run()
    db.delete(accounts).where(inArray(accounts.id, ids)).run()
  }
  db.delete(tradeRecords).where(eq(tradeRecords.marketCode, "DEMO")).run()
  db.delete(competitorPrices).where(eq(competitorPrices.marketCode, "DEMO")).run()
  db.delete(savedViews).where(eq(savedViews.name, "先看 A 类")).run()
}

function byKey(db: Db, key: string) {
  const row = db.select().from(accounts).all().find((a) => a.importKey === key)
  if (!row) throw new Error(`缺少演示客户 ${key}`)
  return row
}

function point(db: Db, accountId: string, kind: "email" | "whatsapp") {
  return db.select().from(contactPoints).all().find((p) => p.accountId === accountId && p.kind === kind)
}

function seedWorkflow(db: Db) {
  const today = todayStr()
  const yesterday = addDays(today, -1)
  const signature = String(db.select().from(settings).where(eq(settings.key, "signature")).get()?.value ?? "")
  const set = (key: string, patch: Partial<typeof accounts.$inferInsert>) => {
    db.update(accounts).set({ ...patch, updatedAt: new Date().toISOString() }).where(eq(accounts.id, byKey(db, key).id)).run()
  }
  for (const key of ["demo-coast", "demo-retail", "demo-facade", "demo-selva", "demo-drywall", "demo-project", "demo-replied"]) {
    set(key, { stockCheck: "clear", ownerId: "owner-gavin" })
  }
  set("demo-harbor", { ownerId: "owner-gavin" })
  set("demo-replied", { stage: "需求确认" })
  set("demo-drywall", { stage: "报价中" })
  set("demo-project", { stage: "样品测试" })

  const harbor = byKey(db, "demo-harbor")
  const coast = byKey(db, "demo-coast")
  const retail = byKey(db, "demo-retail")
  const facade = byKey(db, "demo-facade")
  const replied = byKey(db, "demo-replied")
  const drywall = byKey(db, "demo-drywall")
  const project = byKey(db, "demo-project")

  const draftFor = (account: typeof harbor, step: "S1" | "S2" | "S3", channel: "email" | "whatsapp") => {
    const shipments: Shipment[] = db.select().from(tradeRecords).where(eq(tradeRecords.accountId, account.id)).all().map((row) => ({
      date: row.date, exporter: row.exporter, origin: row.origin, description: row.description, category: row.category,
      qty: row.qty, unit: row.unit, amountUsd: row.amountUsd, unitPriceUsd: row.unitPriceUsd, tradeTerm: row.tradeTerm,
      thicknessMm: row.thicknessMm, lengthMm: row.lengthMm, widthMm: row.widthMm,       isTarget: row.isTarget, anomaly: row.anomaly, dischargePort: row.dischargePort,
    })).map((row) => normalizeShipment(row as Shipment))
    const hook = emailHook(buildHooks({ productRoute: account.productRoute, shipments, today }))
    const draft = draftCopy({ step, channel, company: account.name, market: "your market", productRoute: account.productRoute, signature, hookLine: hook?.emailLine, question: hook?.question })
    return { ...draft, lint: lintOutreach({ subject: draft.subject, body: draft.body, channel }) }
  }

  const harborEnr = db.insert(enrollments).values({ accountId: harbor.id, cadenceId: "cadence-default", ownerId: "owner-gavin", status: "active", currentStep: 1, nextDueDate: yesterday }).returning().get()
  const harborDraft = draftFor(harbor, "S1", "email")
  db.insert(tasks).values({ type: "outreach", title: `S1 · 邮件 · ${harbor.name}`, accountId: harbor.id, enrollmentId: harborEnr.id, contactPointId: point(db, harbor.id, "email")?.id, stepNo: 1, label: "S1", channel: "email", dueDate: yesterday, status: "pending_approval", subject: harborDraft.subject, body: harborDraft.body, lint: harborDraft.lint, checklist: { address: false, kb: false, hook: false, question: false }, ownerId: "owner-gavin" }).run()

  const coastEnr = db.insert(enrollments).values({ accountId: coast.id, cadenceId: "cadence-default", ownerId: "owner-gavin", status: "active", currentStep: 2, nextDueDate: today }).returning().get()
  const coastDraft = draftFor(coast, "S2", "whatsapp")
  db.insert(tasks).values({ type: "outreach", title: `S2 · WhatsApp · ${coast.name}`, accountId: coast.id, enrollmentId: coastEnr.id, contactPointId: point(db, coast.id, "whatsapp")?.id, stepNo: 2, label: "S2", channel: "whatsapp", dueDate: today, status: "pending_approval", subject: coastDraft.subject, body: coastDraft.body, lint: coastDraft.lint, checklist: { address: true, kb: false, hook: false, question: false }, ownerId: "owner-gavin" }).run()

  const retailEnr = db.insert(enrollments).values({ accountId: retail.id, cadenceId: "cadence-default", ownerId: "owner-gavin", status: "active", currentStep: 1, nextDueDate: today }).returning().get()
  const retailDraft = draftFor(retail, "S1", "email")
  db.insert(tasks).values({ type: "outreach", title: `S1 · 邮件 · ${retail.name}`, accountId: retail.id, enrollmentId: retailEnr.id, contactPointId: point(db, retail.id, "email")?.id, stepNo: 1, label: "S1", channel: "email", dueDate: today, status: "approved", subject: retailDraft.subject, body: retailDraft.body, lint: retailDraft.lint, checklist: { address: true, kb: true, hook: true, question: true }, ownerId: "owner-gavin", approvedBy: "Gavin", approvedAt: new Date().toISOString() }).run()

  db.insert(tasks).values({ type: "find_contact", title: `补联系人 · ${facade.name}`, accountId: facade.id, dueDate: today, status: "open", channel: "other", ownerId: "owner-gavin" }).run()

  const replyEnr = db.insert(enrollments).values({ accountId: replied.id, cadenceId: "cadence-default", ownerId: "owner-gavin", status: "stopped_reply", currentStep: 1, nextDueDate: null, stopReason: "客户已回复", stoppedAt: new Date().toISOString() }).returning().get()
  db.insert(tasks).values({ type: "reply", title: `待回复 · ${replied.name}`, accountId: replied.id, enrollmentId: replyEnr.id, dueDate: today, status: "open", channel: "other", ownerId: "owner-gavin" }).run()
  db.insert(interactions).values({ accountId: replied.id, type: "reply", direction: "in", summary: "客户回复：想先看 6mm 的资料，先不谈价格。", actor: "Gavin" }).run()

  const deal = saveDeal(db, { accountId: drywall.id, title: "6mm 平板试单", stage: "报价中", spec: "6mm 1220×2440 中密度", containers: 2, incoterm: "FOB", destPort: "演示北港", fobConfirmed: false, note: "演示商机。FOB 仍未确认。" })
  const inputs = {
    thicknessMm: 6, lengthMm: 1220, widthMm: 2440, density: "mid" as const, containerType: "20GP" as const, containers: 2, requestedSheets: null,
    exwRmbPerSheet: 86.5, fxRate: 6.7, palletFlatRmb: 150, palletVertRmb: 300, singleContainerSurchargeRmb: null, hqSurchargeRmb: null,
    freightUsdPerContainer: null, insuranceUsd: null, otherRmb: null, sellUsdPerM2: null, marginFloorPct: 10, incoterm: "FOB", fobConfirmed: false,
  }
  db.insert(quotes).values({ accountId: drywall.id, dealId: deal?.id, version: 1, incoterm: "FOB", destPort: "演示北港", containerType: "20GP", inputs, result: buildQuote(inputs), note: "演示用手工成本，不是三乐报价", dataOrigin: "sample" }).run()
  db.insert(competitorPrices).values({ marketCode: "DEMO", spec: "6mm 1220x2440", competitor: "演示竞品A", priceUsdPerM2: 13.2, incoterm: "FOB", source: "手工录入的演示区间", observedAt: "2026-11-01", dataOrigin: "sample" }).run()

  const projectDeal = saveDeal(db, { accountId: project.id, title: "工程试单 PI", stage: "PI确认", spec: "6mm", containers: 1, incoterm: "DDP", fobConfirmed: false, note: "演示用，故意留下校验错误。" })
  saveOrder(db, {
    accountId: project.id,
    dealId: projectDeal?.id,
    piNo: "PI-DEMO-001",
    status: "checking",
    incoterm: "DDP",
    destPort: null,
    paymentTerms: "OA 30 天",
    containerType: "20GP",
    containers: 1,
    consignee: null,
    hsCode: "",
    lines: [{ thickness: 6, length: 1220, width: 2440, density: "mid", qty: 5000, unitPrice: 10 }],
    docs: { ciQty: 100 },
    checklist: { spec: true, qty: false, port: false, payment: false, docs: false },
    fobConfirmed: false,
    quoteValidUntil: addDays(today, -10),
  })

  db.insert(savedViews).values({ name: "先看 A 类", page: "accounts", filters: { tier: "A" } }).run()
  db.insert(interactions).values({ accountId: harbor.id, type: "import", direction: "internal", summary: "演示数据导入。内部查重仍是待查。", actor: "系统" }).run()
}
