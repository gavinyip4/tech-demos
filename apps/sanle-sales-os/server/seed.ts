import { eq, inArray } from "drizzle-orm"
import { existsSync } from "node:fs"
import { join, resolve } from "node:path"
import { ROOT, hostedRuntime, type Db } from "./db/client"
import { ensureBase, saveDeal, saveOrder } from "./actions"
import { addDays, todayStr } from "./domain/dates"
import { lintOutreach } from "./domain/outreach-lint"
import { buildQuote } from "./domain/quote"
import { buildHooks, emailHook, normalizeShipment, type Shipment } from "./domain/account-intel"
import { draftCopy } from "./domain/templates"
import { baseResearch, saveResearch } from "./research-store"
import { ingestInbound } from "./inbound"
import { defaultSignature } from "./domain/signature"
import { importBundleDir } from "./importers/bundle"
import { accounts, competitorPrices, contactPoints, contacts, deals, enrollments, interactions, orders, quotes, researchItems, savedViews, settings, tasks, tradeRecords } from "./db/schema"

function demoVersion(value: unknown): string {
  if (typeof value === "number" && Number.isFinite(value)) return String(value)
  if (typeof value === "string") return value.trim().replace(/^"|"$/g, "")
  return ""
}

/** Real imports and hand-entered contacts must survive a republish. Do not wipe or re-import the demo over them. */
function hasCustomerWork(db: Db): boolean {
  const rows = db.select().from(accounts).all()
  if (rows.some((row) => row.dataOrigin === "real")) return true
  if (rows.some((row) => row.marketCode === "PE" || row.marketCode === "GH" || row.marketCode === "KE")) return true
  if (rows.some((row) => !row.importKey.startsWith("demo-"))) return true
  if (db.select().from(contacts).all().some((row) => row.importKey.startsWith("manual:"))) return true
  return db.select().from(contactPoints).all().some((row) => row.evidence === "手工添加" || row.evidence === "手工修改")
}

export function ensureSeed(db: Db) {
  ensureBase(db)
  if (hostedRuntime()) {
    ensureSignature(db)
    setDemoVersion(db, "8")
    return
  }
  const version = demoVersion(db.select().from(settings).where(eq(settings.key, "demoBriefVersion")).get()?.value)
  if (version === "8") return
  if (hasCustomerWork(db)) {
    setDemoVersion(db, "8")
    return
  }
  const sampleDir = resolve(ROOT, "sample-data/demo")
  if (!existsSync(join(sampleDir, "market.json")) || !existsSync(join(sampleDir, "accounts.csv"))) {
    console.error("demo seed skipped: sample-data missing")
    return
  }
  if (!["4", "5", "6", "7"].includes(version)) {
    wipeSample(db)
    importBundleDir(db, sampleDir, "sample")
    seedWorkflow(db)
    ensureFloorTask(db)
    seedSampleResearch(db)
  } else if (version !== "7") {
    importBundleDir(db, sampleDir, "sample")
    rewriteSampleDrafts(db)
    ensureFloorTask(db)
    seedSampleResearch(db)
  }
  ensureSignature(db)
  rewriteSampleDrafts(db)
  seedInbox(db)
  setDemoVersion(db, "8")
}

function setDemoVersion(db: Db, value: string) {
  db.insert(settings).values({ key: "demoBriefVersion", value }).onConflictDoUpdate({ target: settings.key, set: { value } }).run()
}

const OLD_SIGNATURE = "Gavin\nSanle Group\nManufacturer of fiber cement and calcium silicate boards"

function ensureSignature(db: Db) {
  const current = String(db.select().from(settings).where(eq(settings.key, "signature")).get()?.value ?? "")
  if (!current || current === OLD_SIGNATURE || current.includes("second mill") || current.includes("second factory")) {
    const value = defaultSignature()
    db.insert(settings).values({ key: "signature", value }).onConflictDoUpdate({ target: settings.key, set: { value } }).run()
  }
}

function seedInbox(db: Db) {
  const byImport = (key: string) => db.select().from(accounts).all().find((row) => row.importKey === key)
  const harbor = byImport("demo-harbor")
  const floor = byImport("demo-floor")
  ingestInbound(db, {
    channel: "email",
    peer: "buyer@example.com",
    subject: "6mm for a wet room",
    body: "Can you be a second factory for 6mm fiber cement boards? The wall stays wet.",
    occurredAt: "2026-11-20T09:00:00.000Z",
    accountId: harbor?.id,
    dataOrigin: "sample",
    importKey: "mail:harbor-wet",
  })
  ingestInbound(db, {
    channel: "email",
    peer: "buyer@unknown.example",
    subject: "Fire-rated board",
    body: "Do you make calcium silicate board for a fire-rated partition?",
    occurredAt: new Date().toISOString(),
    dataOrigin: "sample",
    importKey: "mail:unmatched-fire",
  })
  ingestInbound(db, {
    channel: "whatsapp",
    peer: "Demo Floor buyer",
    body: "Humidity and termites in the floor. Do you make inorganic flooring?",
    accountId: floor?.id,
    dataOrigin: "sample",
    importKey: "wa:floor-humidity",
  })
  ingestInbound(db, {
    channel: "whatsapp",
    peer: "Demo Harbor buyer",
    body: "Thanks, file received.",
    accountId: harbor?.id,
    dataOrigin: "sample",
    importKey: "wa:harbor-thanks",
  })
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
    db.delete(researchItems).where(inArray(researchItems.accountId, ids)).run()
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
    const draft = draftCopy({ step, channel, company: account.name, market: "your market", productRoute: account.productRoute, signature, hookLine: hook?.emailLine, question: hook?.question, subjectLine: hook?.subject, followUp: hook?.followUp, closer: hook?.closer })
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

function ensureFloorTask(db: Db) {
  const account = db.select().from(accounts).all().find((row) => row.importKey === "demo-floor")
  if (!account) return
  if (db.select().from(tasks).all().some((task) => task.accountId === account.id && task.type === "outreach")) return
  const today = todayStr()
  const signature = String(db.select().from(settings).where(eq(settings.key, "signature")).get()?.value ?? "")
  const shipments: Shipment[] = db.select().from(tradeRecords).where(eq(tradeRecords.accountId, account.id)).all().map((row) => normalizeShipment({
    date: row.date, exporter: row.exporter, origin: row.origin, description: row.description, category: row.category,
    qty: row.qty, unit: row.unit, amountUsd: row.amountUsd, unitPriceUsd: row.unitPriceUsd, tradeTerm: row.tradeTerm,
    thicknessMm: row.thicknessMm, lengthMm: row.lengthMm, widthMm: row.widthMm, isTarget: row.isTarget, anomaly: row.anomaly, dischargePort: row.dischargePort,
  }))
  const hook = emailHook(buildHooks({ productRoute: account.productRoute, shipments, today }))
  const draft = draftCopy({ step: "S1", channel: "email", company: account.name, market: "your market", productRoute: account.productRoute, signature, hookLine: hook?.emailLine, question: hook?.question, subjectLine: hook?.subject, followUp: hook?.followUp, closer: hook?.closer })
  const enr = db.insert(enrollments).values({ accountId: account.id, cadenceId: "cadence-default", ownerId: "owner-gavin", status: "active", currentStep: 1, nextDueDate: today }).returning().get()
  db.insert(tasks).values({ type: "outreach", title: `S1 · 邮件 · ${account.name}`, accountId: account.id, enrollmentId: enr.id, contactPointId: point(db, account.id, "email")?.id, stepNo: 1, label: "S1", channel: "email", dueDate: today, status: "pending_approval", subject: draft.subject, body: draft.body, lint: lintOutreach({ subject: draft.subject, body: draft.body, channel: "email" }), checklist: { address: false, kb: false, hook: false, question: false }, ownerId: "owner-gavin" }).run()
}

function rewriteSampleDrafts(db: Db) {
  const today = todayStr()
  const signature = String(db.select().from(settings).where(eq(settings.key, "signature")).get()?.value ?? "")
  const sample = new Set(db.select().from(accounts).all().filter((row) => row.dataOrigin === "sample").map((row) => row.id))
  for (const task of db.select().from(tasks).all()) {
    if (!sample.has(task.accountId) || task.type !== "outreach") continue
    if (task.label !== "S1" && task.label !== "S2" && task.label !== "S3") continue
    if (task.status !== "pending_approval" && task.status !== "approved" && task.status !== "copied") continue
    const account = db.select().from(accounts).where(eq(accounts.id, task.accountId)).get()
    if (!account) continue
    const shipments: Shipment[] = db.select().from(tradeRecords).where(eq(tradeRecords.accountId, account.id)).all().map((row) => normalizeShipment({
      date: row.date, exporter: row.exporter, origin: row.origin, description: row.description, category: row.category,
      qty: row.qty, unit: row.unit, amountUsd: row.amountUsd, unitPriceUsd: row.unitPriceUsd, tradeTerm: row.tradeTerm,
      thicknessMm: row.thicknessMm, lengthMm: row.lengthMm, widthMm: row.widthMm, isTarget: row.isTarget, anomaly: row.anomaly, dischargePort: row.dischargePort,
    }))
    const hook = emailHook(buildHooks({ productRoute: account.productRoute, shipments, today }))
    const channel = task.channel === "whatsapp" ? "whatsapp" : "email"
    const draft = draftCopy({ step: task.label, channel, company: account.name, market: "your market", productRoute: account.productRoute, signature, hookLine: hook?.emailLine, question: hook?.question, subjectLine: hook?.subject, followUp: hook?.followUp, closer: hook?.closer })
    const reset = task.status === "approved" || task.status === "copied"
    db.update(tasks).set({
      subject: draft.subject,
      body: draft.body,
      lint: lintOutreach({ subject: draft.subject, body: draft.body, channel }),
      status: reset ? "pending_approval" : task.status,
      approvedBy: reset ? null : task.approvedBy,
      approvedAt: reset ? null : task.approvedAt,
      checklist: reset ? { address: false, kb: false, hook: false, question: false } : task.checklist,
    }).where(eq(tasks.id, task.id)).run()
  }
}

function seedSampleResearch(db: Db) {
  const today = todayStr()
  for (const account of db.select().from(accounts).all().filter((row) => row.dataOrigin === "sample")) {
    const items = baseResearch(account.marketCode, today)
    items.push({
      importKey: "social:website",
      kind: "social",
      title: "官网",
      summary: "演示站。刷新研究时不访问外网，也不当作正在监控。",
      impact: null,
      confidence: "存疑",
      sourceLabel: "合成演示",
      sourceUrl: account.website,
      observedAt: today,
      status: "found",
    })
    if (account.importKey === "demo-harbor") {
      items.push(
        {
          importKey: "company:branch",
          kind: "company",
          title: "演示城仓库",
          summary: "合成卡片：2026 年演示数据里写了一间新仓库。不是公开新闻，不能当事实引用。",
          impact: "利",
          confidence: "存疑",
          sourceLabel: "合成演示",
          sourceUrl: null,
          observedAt: "2026-06-01",
          status: "found",
        },
        {
          importKey: "company:hiring",
          kind: "company",
          title: "招聘",
          summary: "未找到公开招聘页。没有登录招聘网站。",
          impact: null,
          confidence: "存疑",
          sourceLabel: "本次没有公开页",
          sourceUrl: null,
          observedAt: today,
          status: "missing",
        },
        {
          importKey: "company:expodeco",
          kind: "company",
          title: "Expodeco",
          summary: "未找到。演示公司不在展会名录里。",
          impact: null,
          confidence: "存疑",
          sourceLabel: "合成演示",
          sourceUrl: null,
          observedAt: today,
          status: "missing",
        },
      )
    }
    saveResearch(db, account, items)
  }
}
