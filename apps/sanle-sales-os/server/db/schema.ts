import { sql } from "drizzle-orm"
import { index, integer, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core"

const id = () =>
  text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID().slice(0, 12))
const now = () => new Date().toISOString()
const createdAt = () => text("created_at").notNull().$defaultFn(now)
const updatedAt = () => text("updated_at").notNull().$defaultFn(now)

export type Tier = "A" | "B" | "C" | "X"
export type Light = "绿" | "黄" | "红"
export type Confidence = "verified" | "probable" | "unverified"
export type DeliveryStatus = "unknown" | "ok" | "bounced" | "unsubscribed" | "invalid"
export type ContactKind = "email" | "phone" | "whatsapp" | "web"
export type Stage = "待开发" | "已触达" | "需求确认" | "报价中" | "样品测试" | "已成交" | "暂缓" | "存量复盘"
export type DealStage = "询盘确认" | "报价中" | "样品" | "PI确认" | "定金到账" | "生产发运" | "已收款" | "丢单"
export type TaskStatus = "pending_approval" | "approved" | "copied" | "sent" | "skipped" | "cancelled" | "open" | "done"
export type EnrollmentStatus =
  | "active"
  | "paused"
  | "completed"
  | "stopped_reply"
  | "stopped_unsub"
  | "stopped_bounce"
  | "stopped_manual"

export const markets = sqliteTable("markets", {
  code: text("code").primaryKey(),
  nameZh: text("name_zh").notNull(),
  nameEn: text("name_en").notNull(),
  region: text("region").notNull().default(""),
  isoNumeric: text("iso_numeric"),
  priority: integer("priority").notNull().default(5),
  status: text("status").$type<"active" | "planned">().notNull().default("planned"),
  language: text("language").notNull().default("en"),
})

export const owners = sqliteTable("owners", {
  id: id(),
  name: text("name").notNull(),
  role: text("role").notNull().default("销售"),
  active: integer("active", { mode: "boolean" }).notNull().default(true),
})

export const settings = sqliteTable("settings", {
  key: text("key").primaryKey(),
  value: text("value", { mode: "json" }).$type<unknown>().notNull(),
})

export const sources = sqliteTable(
  "sources",
  {
    id: id(),
    marketCode: text("market_code").notNull(),
    url: text("url").notNull(),
    name: text("name").notNull().default(""),
    level: text("level").notNull().default("C"),
    supports: text("supports").notNull().default(""),
    limits: text("limits").notNull().default(""),
    checkedAt: text("checked_at"),
  },
  (t) => [uniqueIndex("sources_market_url").on(t.marketCode, t.url)],
)

export const accounts = sqliteTable(
  "accounts",
  {
    id: id(),
    marketCode: text("market_code").notNull(),
    name: text("name").notNull(),
    nameNorm: text("name_norm").notNull(),
    legalId: text("legal_id"),
    legalIdType: text("legal_id_type"),
    entityType: text("entity_type").notNull().default(""),
    productRoute: text("product_route").notNull().default(""),
    website: text("website"),
    address: text("address"),
    city: text("city"),
    tier: text("tier").$type<Tier>().notNull().default("C"),
    ratingRaw: text("rating_raw"),
    tierLegacy: text("tier_legacy"),
    score: integer("score"),
    scoreComponents: text("score_components", { mode: "json" }).$type<Record<string, number>>(),
    light: text("light").$type<Light>(),
    stage: text("stage").$type<Stage>().notNull().default("待开发"),
    ownerId: text("owner_id"),
    stockCheck: text("stock_check").$type<"pending" | "clear" | "existing">().notNull().default("pending"),
    summary: text("summary").notNull().default(""),
    entryPoint: text("entry_point").notNull().default(""),
    warning: text("warning").notNull().default(""),
    notes: text("notes").notNull().default(""),
    tags: text("tags", { mode: "json" }).$type<string[]>().notNull().default(sql`'[]'`),
    stats: text("stats", { mode: "json" }).$type<AccountStats>(),
    dataOrigin: text("data_origin").$type<"real" | "sample">().notNull().default("real"),
    importKey: text("import_key").notNull(),
    importRunId: text("import_run_id"),
    lastContactAt: text("last_contact_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("accounts_import_key").on(t.marketCode, t.importKey),
    index("accounts_market").on(t.marketCode),
    index("accounts_name_norm").on(t.nameNorm),
  ],
)

export type AccountStats = {
  records: number
  targetRecords: number
  usd: number
  kg: number
  lastDate: string | null
  firstDate: string | null
  chinaRecords: number
  origins: string[]
  activeDays: number
}

export const contacts = sqliteTable(
  "contacts",
  {
    id: id(),
    accountId: text("account_id").notNull(),
    name: text("name"),
    roleTitle: text("role_title").notNull().default(""),
    kind: text("kind").$type<"person" | "department" | "company">().notNull().default("company"),
    procurementStatus: text("procurement_status").$type<"unverified" | "lead" | "verified">().notNull().default("unverified"),
    disposition: text("disposition").notNull().default(""),
    note: text("note").notNull().default(""),
    importKey: text("import_key").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("contacts_import_key").on(t.accountId, t.importKey), index("contacts_account").on(t.accountId)],
)

export const contactPoints = sqliteTable(
  "contact_points",
  {
    id: id(),
    accountId: text("account_id").notNull(),
    contactId: text("contact_id"),
    kind: text("kind").$type<ContactKind>().notNull(),
    value: text("value").notNull(),
    valueNorm: text("value_norm").notNull(),
    confidence: text("confidence").$type<Confidence>().notNull().default("unverified"),
    evidence: text("evidence").notNull().default(""),
    isGeneric: integer("is_generic", { mode: "boolean" }).notNull().default(false),
    sourceUrl: text("source_url"),
    sourceName: text("source_name"),
    note: text("note").notNull().default(""),
    deliveryStatus: text("delivery_status").$type<DeliveryStatus>().notNull().default("unknown"),
    doNotContact: integer("do_not_contact", { mode: "boolean" }).notNull().default(false),
    checkedAt: text("checked_at"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("cp_unique").on(t.accountId, t.kind, t.valueNorm),
    index("cp_account").on(t.accountId),
    index("cp_norm").on(t.kind, t.valueNorm),
  ],
)

export const researchItems = sqliteTable(
  "research_items",
  {
    id: id(),
    accountId: text("account_id"),
    marketCode: text("market_code").notNull(),
    kind: text("kind").$type<"social" | "market" | "policy" | "company">().notNull(),
    title: text("title").notNull(),
    summary: text("summary").notNull(),
    impact: text("impact").$type<"利" | "弊" | "中性" | null>(),
    confidence: text("confidence").$type<"可引" | "参考" | "存疑">().notNull(),
    sourceLabel: text("source_label").notNull(),
    sourceUrl: text("source_url"),
    observedAt: text("observed_at").notNull(),
    status: text("status").$type<"found" | "missing">().notNull().default("found"),
    dataOrigin: text("data_origin").$type<"real" | "sample">().notNull().default("sample"),
    importKey: text("import_key").notNull(),
  },
  (t) => [uniqueIndex("research_import").on(t.accountId, t.importKey), index("research_account").on(t.accountId)],
)

export const tradeRecords = sqliteTable(
  "trade_records",
  {
    id: id(),
    marketCode: text("market_code").notNull(),
    accountId: text("account_id"),
    importerName: text("importer_name").notNull(),
    date: text("date"),
    exporter: text("exporter"),
    origin: text("origin"),
    description: text("description"),
    hs: text("hs"),
    qty: real("qty"),
    unit: text("unit"),
    qtyM2: real("qty_m2"),
    weightKg: real("weight_kg"),
    amountUsd: real("amount_usd"),
    unitPriceUsd: real("unit_price_usd"),
    weightPriceUsd: real("weight_price_usd"),
    tradeTerm: text("trade_term"),
    thicknessMm: real("thickness_mm"),
    lengthMm: real("length_mm"),
    widthMm: real("width_mm"),
    loadPort: text("load_port"),
    dischargePort: text("discharge_port"),
    category: text("category"),
    isTarget: integer("is_target", { mode: "boolean" }).notNull().default(false),
    isDuplicate: integer("is_duplicate", { mode: "boolean" }).notNull().default(false),
    anomaly: text("anomaly"),
    rawRow: integer("raw_row"),
    dataOrigin: text("data_origin").$type<"real" | "sample">().notNull().default("real"),
    importKey: text("import_key").notNull(),
  },
  (t) => [uniqueIndex("tr_import_key").on(t.marketCode, t.importKey), index("tr_account").on(t.accountId)],
)

export const cadences = sqliteTable("cadences", {
  id: id(),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  isDefault: integer("is_default", { mode: "boolean" }).notNull().default(false),
})

export const cadenceSteps = sqliteTable("cadence_steps", {
  id: id(),
  cadenceId: text("cadence_id").notNull(),
  stepNo: integer("step_no").notNull(),
  label: text("label").notNull(),
  channel: text("channel").$type<"email" | "whatsapp" | "prefer_whatsapp">().notNull(),
  offsetBusinessDays: integer("offset_business_days").notNull(),
  purpose: text("purpose").notNull().default(""),
})

export const enrollments = sqliteTable(
  "enrollments",
  {
    id: id(),
    accountId: text("account_id").notNull(),
    contactId: text("contact_id"),
    cadenceId: text("cadence_id").notNull(),
    ownerId: text("owner_id"),
    status: text("status").$type<EnrollmentStatus>().notNull().default("active"),
    currentStep: integer("current_step").notNull().default(1),
    nextDueDate: text("next_due_date"),
    stopReason: text("stop_reason"),
    startedAt: text("started_at").notNull().$defaultFn(now),
    stoppedAt: text("stopped_at"),
  },
  (t) => [index("enr_account").on(t.accountId), index("enr_status").on(t.status)],
)

export const tasks = sqliteTable(
  "tasks",
  {
    id: id(),
    type: text("type").$type<"outreach" | "reply" | "find_contact" | "channel_check" | "manual">().notNull(),
    title: text("title").notNull().default(""),
    accountId: text("account_id").notNull(),
    enrollmentId: text("enrollment_id"),
    contactPointId: text("contact_point_id"),
    stepNo: integer("step_no"),
    label: text("label"),
    channel: text("channel").$type<"email" | "whatsapp" | "other">().notNull().default("email"),
    dueDate: text("due_date").notNull(),
    status: text("status").$type<TaskStatus>().notNull().default("pending_approval"),
    subject: text("subject"),
    body: text("body"),
    lint: text("lint", { mode: "json" }).$type<{ level: string; code: string; message: string }[]>(),
    checklist: text("checklist", { mode: "json" }).$type<Record<string, boolean>>(),
    ownerId: text("owner_id"),
    approvedBy: text("approved_by"),
    approvedAt: text("approved_at"),
    contentHash: text("content_hash"),
    completedAt: text("completed_at"),
    createdAt: createdAt(),
  },
  (t) => [index("tasks_due").on(t.dueDate, t.status), index("tasks_account").on(t.accountId)],
)

export const interactions = sqliteTable(
  "interactions",
  {
    id: id(),
    accountId: text("account_id").notNull(),
    contactId: text("contact_id"),
    dealId: text("deal_id"),
    type: text("type").notNull(),
    direction: text("direction").$type<"out" | "in" | "internal">().notNull().default("internal"),
    occurredAt: text("occurred_at").notNull().$defaultFn(now),
    summary: text("summary").notNull().default(""),
    meta: text("meta", { mode: "json" }).$type<Record<string, unknown>>(),
    actor: text("actor").notNull().default("系统"),
  },
  (t) => [index("int_account").on(t.accountId, t.occurredAt)],
)

export const deals = sqliteTable("deals", {
  id: id(),
  accountId: text("account_id").notNull(),
  title: text("title").notNull(),
  stage: text("stage").$type<DealStage>().notNull().default("询盘确认"),
  ownerId: text("owner_id"),
  spec: text("spec").notNull().default(""),
  containers: integer("containers"),
  incoterm: text("incoterm"),
  destPort: text("dest_port"),
  fobConfirmed: integer("fob_confirmed", { mode: "boolean" }).notNull().default(false),
  nextStepDate: text("next_step_date"),
  note: text("note").notNull().default(""),
  dataOrigin: text("data_origin").$type<"real" | "sample">().notNull().default("real"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
})

export const quotes = sqliteTable("quotes", {
  id: id(),
  dealId: text("deal_id"),
  accountId: text("account_id").notNull(),
  version: integer("version").notNull().default(1),
  status: text("status").$type<"draft" | "internal_ok" | "sent" | "expired">().notNull().default("draft"),
  incoterm: text("incoterm").notNull().default("FOB"),
  destPort: text("dest_port"),
  containerType: text("container_type").$type<"20GP" | "40HQ">().notNull().default("20GP"),
  inputs: text("inputs", { mode: "json" }).$type<Record<string, unknown>>().notNull(),
  result: text("result", { mode: "json" }).$type<Record<string, unknown>>(),
  sellPriceUsdPerM2: real("sell_price_usd_per_m2"),
  validUntil: text("valid_until"),
  note: text("note").notNull().default(""),
  dataOrigin: text("data_origin").$type<"real" | "sample">().notNull().default("real"),
  createdAt: createdAt(),
  sentAt: text("sent_at"),
})

export const competitorPrices = sqliteTable("competitor_prices", {
  id: id(),
  marketCode: text("market_code").notNull(),
  spec: text("spec").notNull(),
  competitor: text("competitor").notNull().default(""),
  priceUsdPerM2: real("price_usd_per_m2").notNull(),
  incoterm: text("incoterm").notNull().default(""),
  source: text("source").notNull().default(""),
  observedAt: text("observed_at"),
  dataOrigin: text("data_origin").$type<"real" | "sample">().notNull().default("real"),
})

export const orders = sqliteTable("orders", {
  id: id(),
  dealId: text("deal_id"),
  accountId: text("account_id").notNull(),
  piNo: text("pi_no").notNull().default(""),
  status: text("status").$type<"draft" | "checking" | "confirmed" | "shipped">().notNull().default("draft"),
  incoterm: text("incoterm"),
  destPort: text("dest_port"),
  paymentTerms: text("payment_terms"),
  containerType: text("container_type").$type<"20GP" | "40HQ">(),
  containers: integer("containers"),
  currency: text("currency").notNull().default("USD"),
  totalAmount: real("total_amount"),
  consignee: text("consignee"),
  hsCode: text("hs_code"),
  lines: text("lines", { mode: "json" })
    .$type<{ thickness: number; length: number; width: number; density: "mid" | "high"; qty: number; unitPrice: number | null }[]>()
    .notNull()
    .default(sql`'[]'`),
  docs: text("docs", { mode: "json" }).$type<Record<string, unknown>>().notNull().default(sql`'{}'`),
  checklist: text("checklist", { mode: "json" }).$type<Record<string, boolean>>().notNull().default(sql`'{}'`),
  fobConfirmed: integer("fob_confirmed", { mode: "boolean" }).notNull().default(false),
  quoteValidUntil: text("quote_valid_until"),
  dataOrigin: text("data_origin").$type<"real" | "sample">().notNull().default("real"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
})

export const auditLog = sqliteTable(
  "audit_log",
  {
    id: id(),
    ts: text("ts").notNull().$defaultFn(now),
    actor: text("actor").notNull().default("Gavin"),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id").notNull(),
    action: text("action").notNull(),
    before: text("before", { mode: "json" }).$type<unknown>(),
    after: text("after", { mode: "json" }).$type<unknown>(),
    note: text("note"),
  },
  (t) => [index("audit_entity").on(t.entityType, t.entityId), index("audit_ts").on(t.ts)],
)

export const savedViews = sqliteTable("saved_views", {
  id: id(),
  name: text("name").notNull(),
  page: text("page").notNull().default("accounts"),
  filters: text("filters", { mode: "json" }).$type<Record<string, string>>().notNull(),
  createdAt: createdAt(),
})

export const importRuns = sqliteTable("import_runs", {
  id: id(),
  marketCode: text("market_code").notNull(),
  adapter: text("adapter").notNull(),
  sourceDir: text("source_dir").notNull().default(""),
  startedAt: text("started_at").notNull().$defaultFn(now),
  finishedAt: text("finished_at"),
  status: text("status").notNull().default("running"),
  counts: text("counts", { mode: "json" }).$type<Record<string, number>>(),
  dataOrigin: text("data_origin").$type<"real" | "sample">().notNull().default("real"),
})

export type OpportunityStage = "新询盘" | "待判断" | "跟进中" | "已转商机" | "搁置" | "不是询盘"
export type OpportunitySource = "email" | "whatsapp" | "manual"

export const opportunities = sqliteTable(
  "opportunities",
  {
    id: id(),
    accountId: text("account_id"),
    source: text("source").$type<OpportunitySource>().notNull(),
    title: text("title").notNull(),
    stage: text("stage").$type<OpportunityStage>().notNull().default("新询盘"),
    ownerId: text("owner_id"),
    nextAction: text("next_action").notNull().default(""),
    slaDue: text("sla_due"),
    intent: text("intent").$type<"inquiry" | "other">().notNull().default("other"),
    verdict: text("verdict").notNull().default("待核实"),
    hits: text("hits", { mode: "json" }).$type<string[]>().notNull().default([]),
    dataOrigin: text("data_origin").$type<"real" | "sample">().notNull().default("sample"),
    importKey: text("import_key").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("opp_import").on(t.importKey), index("opp_account").on(t.accountId), index("opp_sla").on(t.slaDue)],
)

export const inboundMessages = sqliteTable(
  "inbound_messages",
  {
    id: id(),
    opportunityId: text("opportunity_id"),
    accountId: text("account_id"),
    channel: text("channel").$type<"email" | "whatsapp">().notNull(),
    direction: text("direction").$type<"in" | "out">().notNull().default("in"),
    peer: text("peer").notNull().default(""),
    subject: text("subject").notNull().default(""),
    body: text("body").notNull().default(""),
    occurredAt: text("occurred_at").notNull(),
    hits: text("hits", { mode: "json" }).$type<string[]>().notNull().default([]),
    dataOrigin: text("data_origin").$type<"real" | "sample">().notNull().default("sample"),
    importKey: text("import_key").notNull(),
  },
  (t) => [uniqueIndex("inbound_import").on(t.importKey), index("inbound_account").on(t.accountId), index("inbound_opp").on(t.opportunityId)],
)

export const dataQualityIssues = sqliteTable("data_quality_issues", {
  id: id(),
  importRunId: text("import_run_id").notNull(),
  marketCode: text("market_code").notNull(),
  accountId: text("account_id"),
  severity: text("severity").$type<"high" | "medium" | "low" | "info">().notNull().default("medium"),
  kind: text("kind").notNull(),
  detail: text("detail").notNull(),
  createdAt: createdAt(),
})
