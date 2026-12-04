import { eq } from "drizzle-orm"
import { HttpError } from "./actions"
import type { Db } from "./db/client"
import { accounts, contactPoints, inboundMessages, interactions, opportunities, type OpportunitySource, type OpportunityStage } from "./db/schema"
import { addBusinessDays, todayStr } from "./domain/dates"
import { detectInquiry } from "./domain/inquiry"

export type InboundIn = {
  channel: "email" | "whatsapp"
  peer: string
  subject?: string
  body: string
  occurredAt?: string
  accountId?: string | null
  dataOrigin: "real" | "sample"
  importKey: string
}

export function connectorStatus() {
  const imapReady = Boolean(process.env.MAIL_IMAP_HOST && process.env.MAIL_IMAP_USER && process.env.MAIL_IMAP_PASSWORD)
  const whatsappReady = Boolean(process.env.WHATSAPP_ACCESS_TOKEN)
  const verifyReady = Boolean(process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN)
  return {
    polling: false,
    email: [
      { provider: "imap", label: "公司邮箱 IMAP", configured: imapReady, mode: imapReady ? "configured_not_polling" : "sample" },
      { provider: "gmail", label: "Gmail", configured: false, mode: "placeholder" },
      { provider: "api", label: "邮件 API", configured: false, mode: "placeholder" },
    ],
    whatsapp: { configured: whatsappReady, verifyTokenSet: verifyReady, mode: whatsappReady ? "configured_not_polling" : "sample" },
  }
}

export function listInbox(db: Db, origin: "real" | "sample") {
  const opps = db.select().from(opportunities).all().filter((row) => row.dataOrigin === origin)
  const ids = new Set(opps.map((row) => row.id))
  const messages = db.select().from(inboundMessages).all().filter((row) => row.dataOrigin === origin && (row.opportunityId ? ids.has(row.opportunityId) : true))
  const names = new Map(db.select().from(accounts).all().map((row) => [row.id, row.name]))
  const today = todayStr()
  return {
    today,
    connections: connectorStatus(),
    opportunities: opps
      .map((row) => ({ ...row, accountName: row.accountId ? names.get(row.accountId) ?? "" : "", slaState: slaState(row.slaDue, row.stage, today) }))
      .sort((a, b) => (a.slaDue ?? "9999").localeCompare(b.slaDue ?? "9999")),
    messages: messages.sort((a, b) => a.occurredAt.localeCompare(b.occurredAt)),
  }
}

export function ingestInbound(db: Db, input: InboundIn) {
  const existing = db.select().from(inboundMessages).where(eq(inboundMessages.importKey, input.importKey)).get()
  if (existing) return { created: false, messageId: existing.id, opportunityId: existing.opportunityId }
  const text = `${input.subject ?? ""}\n${input.body}`
  const verdict = detectInquiry(text)
  const accountId = input.accountId ?? matchAccount(db, input.peer)
  const when = input.occurredAt ?? new Date().toISOString()
  let opportunityId: string | null = null
  if (verdict.inquiry) {
    const title = (input.subject || input.body).replace(/\s+/g, " ").trim().slice(0, 80) || "未命名询盘"
    const row = db.insert(opportunities).values({
      accountId,
      source: input.channel,
      title,
      stage: accountId ? "新询盘" : "待判断",
      ownerId: "owner-gavin",
      nextAction: "人工判断是不是询盘。系统不会代发。",
      slaDue: addBusinessDays(when.slice(0, 10), 1),
      intent: "inquiry",
      verdict: "待核实",
      hits: verdict.hits,
      dataOrigin: input.dataOrigin,
      importKey: input.importKey,
    }).returning().get()
    opportunityId = row.id
  }
  const message = db.insert(inboundMessages).values({
    opportunityId,
    accountId,
    channel: input.channel,
    direction: "in",
    peer: input.peer,
    subject: input.subject ?? "",
    body: input.body,
    occurredAt: when,
    hits: verdict.hits,
    dataOrigin: input.dataOrigin,
    importKey: input.importKey,
  }).returning().get()
  if (accountId) {
    db.insert(interactions).values({
      accountId,
      type: input.channel === "email" ? "email_in" : "whatsapp_in",
      direction: "in",
      occurredAt: when,
      summary: timelineLine(input.channel, verdict.inquiry, input.subject || input.body),
      actor: input.peer,
    }).run()
  }
  return { created: true, messageId: message.id, opportunityId, inquiry: verdict.inquiry, hits: verdict.hits }
}

export function addManualOpportunity(db: Db, input: { title: string; note: string; accountId?: string | null; dataOrigin: "real" | "sample" }) {
  const row = db.insert(opportunities).values({
    accountId: input.accountId ?? null,
    source: "manual" satisfies OpportunitySource,
    title: input.title.slice(0, 80),
    stage: "新询盘",
    ownerId: "owner-gavin",
    nextAction: "人工录入。先判断要不要回，系统不会代发。",
    slaDue: addBusinessDays(todayStr(), 1),
    intent: "inquiry",
    verdict: "待核实",
    hits: ["人工录入"],
    dataOrigin: input.dataOrigin,
    importKey: `manual:${crypto.randomUUID().slice(0, 8)}`,
  }).returning().get()
  if (input.accountId) {
    db.insert(interactions).values({
      accountId: input.accountId,
      type: "manual_inquiry",
      direction: "internal",
      summary: `人工询盘（待核实）：${input.title}`,
      actor: "Gavin",
    }).run()
  }
  if (input.note.trim()) {
    db.insert(inboundMessages).values({
      opportunityId: row.id,
      accountId: input.accountId ?? null,
      channel: "email",
      direction: "in",
      peer: "手工记录",
      subject: input.title,
      body: input.note,
      occurredAt: new Date().toISOString(),
      hits: ["人工录入"],
      dataOrigin: input.dataOrigin,
      importKey: `manual-note:${row.id}`,
    }).run()
  }
  return row
}

export function patchOpportunity(db: Db, id: string, patch: { stage?: OpportunityStage; ownerId?: string | null; nextAction?: string; slaDue?: string | null; accountId?: string | null }) {
  const row = db.select().from(opportunities).where(eq(opportunities.id, id)).get()
  if (!row) throw new HttpError("找不到询盘", 404)
  const next = Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined))
  db.update(opportunities).set({ ...next, updatedAt: new Date().toISOString() }).where(eq(opportunities.id, id)).run()
  return db.select().from(opportunities).where(eq(opportunities.id, id)).get()
}

function matchAccount(db: Db, peer: string) {
  const needle = peer.trim().toLowerCase()
  if (!needle.includes("@")) return null
  const point = db.select().from(contactPoints).all().find((row) => row.kind === "email" && row.value.toLowerCase() === needle)
  return point?.accountId ?? null
}

function timelineLine(channel: "email" | "whatsapp", inquiry: boolean, text: string) {
  const where = channel === "email" ? "邮件" : "WhatsApp"
  const kind = inquiry ? "像询盘，待核实" : "不像询盘"
  return `${where}（${kind}）：${text.replace(/\s+/g, " ").trim().slice(0, 80)}`
}

function slaState(due: string | null, stage: string, today: string) {
  if (!due || stage === "不是询盘" || stage === "已转商机" || stage === "搁置") return "none"
  if (due < today) return "overdue"
  if (due === today) return "today"
  return "later"
}
