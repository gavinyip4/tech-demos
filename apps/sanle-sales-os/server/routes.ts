import { timingSafeEqual } from "node:crypto"
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { eq } from "drizzle-orm"
import { getIdentity } from "../cursor/identity"
import { Hono } from "hono"
import { serveStatic } from "hono/bun"
import { z } from "zod"
import {
  addCompetitor,
  addContactPoint,
  updateContactPoint,
  approveTask,
  auditsFor,
  completeTask,
  copyTask,
  createReplyDeal,
  enroll,
  HttpError,
  markSent,
  patchAccount,
  patchTask,
  previewQuote,
  saveDeal,
  saveOrder,
  rewriteTask,
  saveQuote,
  stopEnrollment,
} from "./actions"
import { ROOT, type Db } from "./db/client"
import { lookupLoading } from "./domain/quote"
import { refreshResearch } from "./research-store"
import { addManualOpportunity, connectorStatus, ingestInbound, listInbox, patchOpportunity } from "./inbound"
import { accounts, deals, markets, orders, quotes, savedViews, settings, type OpportunityStage } from "./db/schema"
import { dedupeAccounts, listDuplicateGroups } from "./importers/dedupe"
import { importGlobalCrm, isGlobalCrmWorkbook } from "./importers/global-crm"
import { importPeru } from "./importers/peru"
import { importShortlist } from "./importers/shortlist"
import { applyVerifiedContacts } from "./importers/verified-contacts"
import { LOCAL_PACK_DIR, localPackAvailable, maxUploadBytes, unpackZips } from "./importers/upload"
import { customersOnlyDeploy, effectiveOrigin } from "./origin-policy"
import { accountCards, accountDetail, accountPriceHistory, dashboard, marketOverview, meta, orderWithIssues, qualityReport, todayQueue } from "./queries"

const quoteInput = z.object({
  thicknessMm: z.number().nullable(),
  lengthMm: z.number().nullable(),
  widthMm: z.number().nullable(),
  density: z.enum(["mid", "high"]),
  containerType: z.enum(["20GP", "40HQ"]),
  containers: z.number().nullable(),
  requestedSheets: z.number().nullable(),
  exwRmbPerSheet: z.number().nullable(),
  fxRate: z.number().nullable(),
  palletFlatRmb: z.number().nullable(),
  palletVertRmb: z.number().nullable(),
  singleContainerSurchargeRmb: z.number().nullable(),
  hqSurchargeRmb: z.number().nullable(),
  freightUsdPerContainer: z.number().nullable(),
  insuranceUsd: z.number().nullable(),
  otherRmb: z.number().nullable(),
  sellUsdPerM2: z.number().nullable(),
  marginFloorPct: z.number().nullable(),
  incoterm: z.string(),
  fobConfirmed: z.boolean(),
})

const orderInput = z.object({
  id: z.string().optional(),
  accountId: z.string(),
  dealId: z.string().nullable().optional(),
  piNo: z.string(),
  status: z.enum(["draft", "checking", "confirmed"]).optional(),
  incoterm: z.string().nullable(),
  destPort: z.string().nullable(),
  paymentTerms: z.string().nullable(),
  containerType: z.enum(["20GP", "40HQ"]).nullable(),
  containers: z.number().nullable(),
  consignee: z.string().nullable(),
  hsCode: z.string().nullable(),
  lines: z.array(z.object({
    thickness: z.number().nullable(),
    length: z.number().nullable(),
    width: z.number().nullable(),
    density: z.enum(["mid", "high"]),
    qty: z.number().nullable(),
    unitPrice: z.number().nullable(),
  })),
  docs: z.object({
    ciQty: z.number().nullable().optional(),
    plQty: z.number().nullable().optional(),
    blQty: z.number().nullable().optional(),
    plNw: z.number().nullable().optional(),
  }),
  checklist: z.record(z.string(), z.boolean()),
  fobConfirmed: z.boolean(),
  quoteValidUntil: z.string().nullable(),
})

async function writeUpload(c: { req: { parseBody: (options?: { all?: boolean }) => Promise<Record<string, unknown>> } }): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), "sanle-upload-"))
  const payload = await c.req.parseBody({ all: true })
  let count = 0
  for (const value of Object.values(payload)) {
    const items = Array.isArray(value) ? value : [value]
    for (const item of items) {
      if (!(item instanceof File)) continue
      if (item.size > maxUploadBytes()) throw new HttpError("单个文件超过 40MB", 400)
      const name = item.name.split(/[/\\]/).pop()?.replace(/^\.+/, "") ?? ""
      if (!name || name.includes("..")) throw new HttpError("文件名不正确", 400)
      writeFileSync(join(dir, name), Buffer.from(await item.arrayBuffer()))
      count += 1
    }
  }
  if (count === 0) throw new HttpError("没有文件", 400)
  return dir
}

function findUploaded(dir: string, part: string): string | null {
  const hit = readdirSync(dir).find((name) => name.includes(part))
  return hit ? join(dir, hit) : null
}

function sameToken(given: string, expected: string): boolean {
  const a = Buffer.from(given)
  const b = Buffer.from(expected)
  if (a.length === 0 || a.length !== b.length) return false
  return timingSafeEqual(a, b)
}

async function body<T>(c: { req: { json: () => Promise<unknown> } }, schema: z.ZodType<T>): Promise<T> {
  const parsed = schema.safeParse(await c.req.json())
  if (!parsed.success) throw new HttpError("输入不正确", 400, { issues: parsed.error.issues })
  return parsed.data
}

export function createApp(db: Db) {
  const app = new Hono()
  app.onError((err, c) => {
    if (err instanceof HttpError) return c.json({ error: err.message, ...(err.extra as object) }, err.status as 400)
    console.error(err)
    const raw = err instanceof Error ? err.message : String(err)
    // Prefer already-Chinese messages from importers; never leak SQL/stack into the UI.
    if (/[\u4e00-\u9fff]/.test(raw) && raw.length < 160 && !/postgres:\/\/|password|DATABASE_URL|at\s+\//i.test(raw)) {
      return c.json({ error: raw }, 500)
    }
    if (/UNIQUE constraint|unique/i.test(raw)) return c.json({ error: "数据冲突：去重或导入时碰到唯一键，请刷新后重试" }, 500)
    if (/FOREIGN KEY|foreign key/i.test(raw)) return c.json({ error: "数据关联冲突：去重时无法合并关联记录，请刷新后重试" }, 500)
    if (/SQLITE_BUSY|database is locked/i.test(raw)) return c.json({ error: "数据库正忙，请稍后再试" }, 503)
    return c.json({ error: "服务器内部出错，请稍后重试" }, 500)
  })
  app.notFound((c) => {
    if (c.req.path.startsWith("/api/")) return c.json({ error: "找不到接口" }, 404)
    return c.text("Not Found", 404)
  })

  app.use("/api/*", async (c, next) => {
    if (c.req.path === "/api/health" || c.req.path === "/api/inbound/whatsapp") return next()
    const identity = await getIdentity(c.req.raw)
    if (!identity.verified) return c.json({ error: "需要登录后才能查看客户资料" }, 401)
    if (identity.stage === "preview") return c.json({ error: "预览环境不打开正式客户库" }, 403)
    return next()
  })
  app.get("/api/health", (c) => c.json({ ok: true }))
  app.get("/api/meta", (c) => c.json(meta(db, effectiveOrigin(c.req.query("origin")))))
  app.get("/api/today", (c) => c.json(todayQueue(db, effectiveOrigin(c.req.query("origin")))))
  app.get("/api/dashboard", (c) => c.json(dashboard(db, effectiveOrigin(c.req.query("origin")))))
  app.get("/api/accounts", (c) => {
    let rows = accountCards(db, effectiveOrigin(c.req.query("origin")))
    const q = (c.req.query("q") ?? "").trim().toLowerCase()
    const market = c.req.query("market")
    const tier = c.req.query("tier")
    const stage = c.req.query("stage")
    const light = c.req.query("light")
    const action = c.req.query("action")
    if (market) rows = rows.filter((r) => r.marketCode === market)
    if (tier) rows = rows.filter((r) => r.tier === tier)
    if (stage) rows = rows.filter((r) => r.stage === stage)
    if (light) rows = rows.filter((r) => r.light === light)
    if (action) rows = rows.filter((r) => r.priority.nextAction === action)
    if (q) rows = rows.filter((r) => `${r.name} ${r.city ?? ""} ${r.productRoute}`.toLowerCase().includes(q))
    return c.json(rows)
  })
  app.get("/api/accounts/:id/prices", (c) => {
    const row = accountPriceHistory(db, c.req.param("id"))
    if (!row) return c.json({ error: "找不到客户" }, 404)
    return c.json(row)
  })
  app.get("/api/accounts/:id", (c) => {
    const row = accountDetail(db, c.req.param("id"))
    if (!row) return c.json({ error: "找不到客户" }, 404)
    return c.json(row)
  })
  app.patch("/api/accounts/:id", async (c) => {
    const patch = await body(c, z.object({
      stage: z.enum(["待开发", "已触达", "需求确认", "报价中", "样品测试", "已成交", "暂缓", "存量复盘"]).optional(),
      ownerId: z.string().nullable().optional(),
      stockCheck: z.enum(["pending", "clear", "existing"]).optional(),
      notes: z.string().optional(),
      tags: z.array(z.string()).optional(),
    }))
    return c.json(patchAccount(db, c.req.param("id"), patch))
  })
  app.post("/api/accounts/:id/contacts", async (c) => {
    const input = await body(c, z.object({
      kind: z.enum(["email", "phone", "whatsapp", "web"]),
      value: z.string(),
      confidence: z.enum(["verified", "probable", "unverified"]),
      note: z.string().optional(),
    }))
    return c.json(addContactPoint(db, c.req.param("id"), input))
  })
  app.patch("/api/accounts/:id/contacts/:pointId", async (c) => {
    const input = await body(c, z.object({
      kind: z.enum(["email", "phone", "whatsapp", "web"]),
      value: z.string(),
      confidence: z.enum(["verified", "probable", "unverified"]),
      note: z.string().optional(),
    }))
    return c.json(updateContactPoint(db, c.req.param("id"), c.req.param("pointId"), input))
  })
  app.post("/api/accounts/:id/enroll", (c) => c.json(enroll(db, c.req.param("id"))))
  app.post("/api/accounts/:id/research/refresh", async (c) => c.json(await refreshResearch(db, c.req.param("id"))))
  app.patch("/api/tasks/:id", async (c) => {
    const patch = await body(c, z.object({ subject: z.string().optional(), body: z.string().optional(), checklist: z.record(z.string(), z.boolean()).optional() }))
    return c.json(patchTask(db, c.req.param("id"), patch))
  })
  app.post("/api/tasks/:id/approve", async (c) => {
    const input = await body(c, z.object({ overrideUnverified: z.boolean().optional() }))
    return c.json(approveTask(db, c.req.param("id"), input.overrideUnverified))
  })
  app.post("/api/tasks/:id/copy", (c) => c.json(copyTask(db, c.req.param("id"))))
  app.post("/api/tasks/:id/sent", (c) => c.json(markSent(db, c.req.param("id"))))
  app.post("/api/tasks/:id/stop", async (c) => {
    const input = await body(c, z.object({ type: z.enum(["reply", "unsubscribe", "bounce", "manual"]) }))
    return c.json(stopEnrollment(db, c.req.param("id"), input.type))
  })
  app.post("/api/tasks/:id/done", (c) => c.json(completeTask(db, c.req.param("id"))))
  app.post("/api/tasks/:id/rewrite", async (c) => {
    const input = await body(c, z.object({ instruction: z.string() }))
    return c.json(rewriteTask(db, c.req.param("id"), input.instruction))
  })
  app.post("/api/tasks/:id/inquiry-deal", async (c) => {
    const input = await body(c, z.object({
      spec: z.string(),
      quantity: z.string(),
      use: z.string(),
      port: z.string(),
    }))
    return c.json(createReplyDeal(db, c.req.param("id"), input))
  })
  app.get("/api/inbox", (c) => c.json(listInbox(db, effectiveOrigin(c.req.query("origin")))))
  app.get("/api/inbox/status", (c) => c.json(connectorStatus()))
  app.post("/api/inbox/paste", async (c) => {
    const input = await body(c, z.object({
      channel: z.enum(["email", "whatsapp"]),
      peer: z.string().min(1),
      subject: z.string().optional(),
      body: z.string().min(1),
      accountId: z.string().nullable().optional(),
      origin: z.enum(["sample", "real"]).optional(),
    }))
    return c.json(ingestInbound(db, {
      channel: input.channel,
      peer: input.peer,
      subject: input.subject,
      body: input.body,
      accountId: input.accountId,
      dataOrigin: input.origin ?? "real",
      importKey: `paste:${crypto.randomUUID().slice(0, 10)}`,
    }))
  })
  app.post("/api/inbound/whatsapp", async (c) => {
    const expected = process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN?.trim() ?? ""
    const given = c.req.header("x-webhook-token") ?? ""
    if (!expected) return c.json({ error: "回调令牌未配置，已拒绝" }, 403)
    if (!sameToken(given, expected)) return c.json({ error: "回调校验未通过" }, 401)
    const input = await body(c, z.object({ peer: z.string().min(1), body: z.string().min(1), occurredAt: z.string().optional(), accountId: z.string().nullable().optional() }))
    return c.json(ingestInbound(db, { channel: "whatsapp", peer: input.peer, body: input.body, occurredAt: input.occurredAt, accountId: input.accountId, dataOrigin: "real", importKey: `wa:${crypto.randomUUID().slice(0, 10)}` }))
  })
  app.post("/api/inbox/manual", async (c) => {
    const input = await body(c, z.object({ title: z.string().min(1), note: z.string().optional(), accountId: z.string().nullable().optional(), origin: z.enum(["sample", "real"]).optional() }))
    return c.json(addManualOpportunity(db, { title: input.title, note: input.note ?? "", accountId: input.accountId, dataOrigin: input.origin ?? "real" }))
  })
  app.patch("/api/opportunities/:id", async (c) => {
    const input = await body(c, z.object({
      stage: z.enum(["新询盘", "待判断", "跟进中", "已转商机", "搁置", "不是询盘"]).optional(),
      ownerId: z.string().nullable().optional(),
      nextAction: z.string().optional(),
      slaDue: z.string().nullable().optional(),
      accountId: z.string().nullable().optional(),
    }))
    return c.json(patchOpportunity(db, c.req.param("id"), input as { stage?: OpportunityStage }))
  })
  app.get("/api/pipeline", (c) => {
    const cards = new Map(accountCards(db, effectiveOrigin(c.req.query("origin"))).map((a) => [a.id, a]))
    const rows = db.select().from(deals).all().filter((d) => cards.has(d.accountId))
    return c.json(rows.map((d) => ({ ...d, accountName: cards.get(d.accountId)?.name ?? "", tier: cards.get(d.accountId)?.tier })))
  })
  app.post("/api/deals", async (c) => {
    const input = await body(c, z.object({
      id: z.string().optional(),
      accountId: z.string(),
      title: z.string(),
      stage: z.enum(["询盘确认", "报价中", "样品", "PI确认", "定金到账", "生产发运", "已收款", "丢单"]).optional(),
      spec: z.string().optional(),
      containers: z.number().nullable().optional(),
      incoterm: z.string().nullable().optional(),
      destPort: z.string().nullable().optional(),
      fobConfirmed: z.boolean().optional(),
      note: z.string().optional(),
      nextStepDate: z.string().nullable().optional(),
    }))
    return c.json(saveDeal(db, input))
  })
  app.post("/api/quotes/preview", async (c) => {
    const input = await body(c, z.object({ marketCode: z.string(), inputs: quoteInput }))
    return c.json(previewQuote(db, input.inputs, input.marketCode))
  })
  app.post("/api/quotes", async (c) => {
    const input = await body(c, z.object({
      accountId: z.string(),
      dealId: z.string().nullable().optional(),
      inputs: quoteInput,
      note: z.string().optional(),
      validUntil: z.string().nullable().optional(),
    }))
    return c.json(saveQuote(db, input))
  })
  app.get("/api/quotes", (c) => {
    const id = c.req.query("accountId")
    const ids = new Set(accountCards(db, effectiveOrigin(c.req.query("origin"))).map((a) => a.id))
    return c.json(db.select().from(quotes).all().filter((q) => ids.has(q.accountId) && (!id || q.accountId === id)))
  })
  app.get("/api/orders", (c) => {
    const cards = new Map(accountCards(db, effectiveOrigin(c.req.query("origin"))).map((a) => [a.id, a.name]))
    const rows = db.select().from(orders).all().filter((o) => cards.has(o.accountId))
    return c.json(rows.map((o) => ({ ...orderWithIssues(db, o.id), accountName: cards.get(o.accountId) })))
  })
  app.get("/api/orders/:id", (c) => {
    const row = orderWithIssues(db, c.req.param("id"))
    if (!row) return c.json({ error: "找不到订单" }, 404)
    return c.json({ ...row, audit: auditsFor(db, "order", row.order.id) })
  })
  app.post("/api/orders", async (c) => c.json(saveOrder(db, await body(c, orderInput))))
  app.get("/api/markets", (c) => {
    const cards = accountCards(db, effectiveOrigin(c.req.query("origin")))
    return c.json(db.select().from(markets).all().map((m) => ({ ...m, accounts: cards.filter((a) => a.marketCode === m.code).length })))
  })
  app.get("/api/markets/:code", (c) => c.json(marketOverview(db, c.req.param("code"), effectiveOrigin(c.req.query("origin")))))
  app.get("/api/quality", (c) => c.json(qualityReport(db, effectiveOrigin(c.req.query("origin")))))
  app.get("/api/loading", (c) => {
    const thickness = Number(c.req.query("thickness"))
    const length = Number(c.req.query("length") ?? 1220)
    const width = Number(c.req.query("width") ?? 2440)
    const density = c.req.query("density") === "high" ? "high" : "mid"
    const container = c.req.query("container") === "40HQ" ? "40HQ" : "20GP"
    return c.json(lookupLoading(length, width, thickness, density, container))
  })
  app.post("/api/competitors", async (c) => {
    const input = await body(c, z.object({
      marketCode: z.string(),
      spec: z.string(),
      competitor: z.string(),
      priceUsdPerM2: z.number(),
      incoterm: z.string(),
      source: z.string(),
      observedAt: z.string().nullable().optional(),
    }))
    return c.json(addCompetitor(db, { ...input, dataOrigin: effectiveOrigin(c.req.query("origin")) }))
  })
  app.get("/api/views", (c) => c.json(db.select().from(savedViews).all()))
  app.post("/api/views", async (c) => {
    const input = await body(c, z.object({ name: z.string(), page: z.string(), filters: z.record(z.string(), z.string()) }))
    return c.json(db.insert(savedViews).values(input).returning().get())
  })
  app.delete("/api/views/:id", (c) => {
    db.delete(savedViews).where(eq(savedViews.id, c.req.param("id"))).run()
    return c.json({ ok: true })
  })
  app.get("/api/import/status", (c) => {
    const dupes = listDuplicateGroups(db, "real")
    return c.json({
      realAccounts: db.select().from(accounts).all().filter((row) => row.dataOrigin === "real").length,
      sampleAccounts: db.select().from(accounts).all().filter((row) => row.dataOrigin === "sample").length,
      localPack: localPackAvailable(),
      duplicateGroups: dupes.length,
      duplicateExtras: dupes.reduce((sum, g) => sum + (g.count - 1), 0),
      customersOnly: customersOnlyDeploy(),
    })
  })
  app.get("/api/import/dedupe", (c) => {
    const dry = dedupeAccounts(db, { dryRun: true, origin: "real" })
    return c.json({
      ...dry,
      items: listDuplicateGroups(db, "real").map((g) => ({
        marketCode: g.marketCode,
        name: g.name,
        count: g.count,
        keys: g.keys,
      })),
    })
  })
  app.post("/api/import/dedupe", async (c) => {
    const input = await body(c, z.object({ confirm: z.literal(true) }))
    if (!input.confirm) throw new HttpError("需要确认后才能去重", 400)
    try {
      const result = dedupeAccounts(db, { dryRun: false, origin: "real" })
      applyVerifiedContacts(db)
      return c.json(result)
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err)
      if (/UNIQUE constraint|unique/i.test(raw)) throw new HttpError("去重失败：唯一键冲突，请刷新页面后再试", 409)
      if (/FOREIGN KEY|foreign key/i.test(raw)) throw new HttpError("去重失败：关联记录冲突，请刷新页面后再试", 409)
      throw err
    }
  })
  app.post("/api/import/shortlist", async (c) => {
    const dir = await writeUpload(c)
    try {
      unpackZips(dir)
      const file =
        findUploaded(dir, "全球客户") ??
        findUploaded(dir, "开发信") ??
        findUploaded(dir, "精简名单") ??
        findUploaded(dir, ".xlsx")
      if (!file) throw new HttpError("没有找到名单 xlsx。可上传「开发信导入」精简名单，或带「客户总表」的全球客户总表。", 400)
      const result = isGlobalCrmWorkbook(file) ? importGlobalCrm(db, file) : importShortlist(db, file)
      applyVerifiedContacts(db)
      return c.json(result)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
  app.post("/api/import/global", async (c) => {
    const dir = await writeUpload(c)
    try {
      unpackZips(dir)
      const file = findUploaded(dir, "全球客户") ?? findUploaded(dir, ".xlsx")
      if (!file || !isGlobalCrmWorkbook(file)) throw new HttpError("没有找到带「客户总表」的全球客户 xlsx。", 400)
      const result = importGlobalCrm(db, file)
      applyVerifiedContacts(db)
      return c.json(result)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
  app.post("/api/import/peru", async (c) => {
    const dir = await writeUpload(c)
    try {
      unpackZips(dir)
      const result = await importPeru(db, dir)
      const shortFile = findUploaded(dir, "开发信") ?? findUploaded(dir, "精简名单")
      const shortlist = shortFile ? importShortlist(db, shortFile) : null
      applyVerifiedContacts(db)
      return c.json({ accounts: result.accounts, points: result.points, trades: result.trades, issues: result.issues, shortlist })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
  app.post("/api/import/local-pack", async (c) => {
    if (!localPackAvailable()) return c.json({ error: "线上不能从服务器目录导入。请用本页上传文件。" }, 404)
    const peru = await importPeru(db, LOCAL_PACK_DIR)
    const shortFile = findUploaded(LOCAL_PACK_DIR, "开发信")
    const shortlist = shortFile ? importShortlist(db, shortFile) : null
    applyVerifiedContacts(db)
    return c.json({
      accounts: peru.accounts,
      points: peru.points,
      trades: peru.trades,
      issues: peru.issues,
      shortlist,
    })
  })
  app.post("/api/import/verified-contacts", (c) => c.json(applyVerifiedContacts(db)))
  app.patch("/api/settings", async (c) => {
    const input = await body(c, z.object({ key: z.enum(["marginFloorPct", "replySlaDays", "signature"]), value: z.union([z.string(), z.number()]) }))
    db.update(settings).set({ value: input.value }).where(eq(settings.key, input.key)).run()
    return c.json({ ok: true })
  })

  // Production is a single Bun process: Vite build lands in dist/, host hits this server for `/` and `/api/*`.
  // Without this, `/` 404s and some hosts fall back to static-only (SPA loads, every API POST 404s).
  // Never let the SPA catch-all answer `/api/*` — that hides missing routes as HTML 200.
  const distRoot = resolve(ROOT, "dist")
  if (existsSync(distRoot)) {
    app.use("/assets/*", serveStatic({ root: distRoot }))
    app.get("/favicon.svg", serveStatic({ root: distRoot }))
    app.get("*", async (c, next) => {
      if (c.req.path.startsWith("/api/")) return next()
      return serveStatic({ root: distRoot })(c, next)
    })
    app.get("*", async (c, next) => {
      if (c.req.path.startsWith("/api/")) return next()
      return serveStatic({ root: distRoot, path: "index.html" })(c, next)
    })
  }

  return app
}
