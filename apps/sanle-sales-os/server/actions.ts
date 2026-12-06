import { createHash } from "node:crypto"
import { and, eq } from "drizzle-orm"
import type { Db } from "./db/client"
import { buildHooks, emailHook, normalizeShipment, type Shipment } from "./domain/account-intel"
import { approvalGate, applyEvent, resolveChannel, type PointLike } from "./domain/cadence"
import { todayStr, addDays, addBusinessDays } from "./domain/dates"
import { diffFields, audit } from "./domain/audit"
import { hasErrors, lintOutreach } from "./domain/outreach-lint"
import { buildQuote, type QuoteInput } from "./domain/quote"
import { errorCount, validateOrder, type OrderDraft } from "./domain/order-validation"
import { buildMailto } from "./domain/mailto"
import { defaultSignature } from "./domain/signature"
import { orderRequirements, replyDealMarker } from "./domain/reply-deal"
import { assertInstruction, localRewrite } from "./domain/rewrite"
import { draftCopy } from "./domain/templates"
import {
  accounts,
  auditLog,
  cadenceSteps,
  cadences,
  competitorPrices,
  contactPoints,
  contacts,
  deals,
  enrollments,
  interactions,
  orders,
  owners,
  quotes,
  settings,
  tasks,
  tradeRecords,
  type ContactKind,
  type DealStage,
  type Stage,
} from "./db/schema"

export class HttpError extends Error {
  status: number
  extra?: unknown
  constructor(message: string, status = 400, extra?: unknown) {
    super(message)
    this.status = status
    this.extra = extra
  }
}

const FLOW = ["待开发", "已触达", "需求确认", "报价中", "样品测试", "已成交"]

export function ensureBase(db: Db) {
  if (!db.select().from(owners).get()) {
    db.insert(owners).values({ id: "owner-gavin", name: "Gavin", role: "运营" }).run()
  }
  const defaults: Record<string, unknown> = {
    marginFloorPct: 10,
    replySlaDays: 1,
    signature: defaultSignature(),
    externalSendEnabled: false,
  }
  for (const [key, value] of Object.entries(defaults)) {
    if (key === "externalSendEnabled") {
      db.insert(settings).values({ key, value: false }).onConflictDoUpdate({ target: settings.key, set: { value: false } }).run()
      continue
    }
    db.insert(settings).values({ key, value }).onConflictDoNothing().run()
  }
  if (!db.select().from(cadences).where(eq(cadences.isDefault, true)).get()) {
    db.insert(cadences)
      .values({
        id: "cadence-default",
        name: "标准三步",
        description: "S1 邮件，4 个工作日后 S2（有 WhatsApp 就用 WhatsApp），再 7 个工作日 S3。只出草稿，不发送。",
        isDefault: true,
      })
      .run()
    const steps = [
      { stepNo: 1, label: "S1", channel: "email" as const, offsetBusinessDays: 0, purpose: "首封：一个事实钩子 + 规格、数量、用途、港口" },
      { stepNo: 2, label: "S2", channel: "prefer_whatsapp" as const, offsetBusinessDays: 4, purpose: "跟进：只问一个最好答的问题" },
      { stepNo: 3, label: "S3", channel: "email" as const, offsetBusinessDays: 7, purpose: "收尾：是不是找错人" },
    ]
    for (const step of steps) db.insert(cadenceSteps).values({ cadenceId: "cadence-default", ...step }).run()
  }
}

function setting<T>(db: Db, key: string, fallback: T): T {
  const row = db.select().from(settings).where(eq(settings.key, key)).get()
  return (row?.value as T | undefined) ?? fallback
}

function accountOrThrow(db: Db, id: string) {
  const row = db.select().from(accounts).where(eq(accounts.id, id)).get()
  if (!row) throw new HttpError("找不到客户", 404)
  return row
}

function asPoint(p: typeof contactPoints.$inferSelect): PointLike {
  return {
    id: p.id,
    kind: p.kind,
    confidence: p.confidence,
    deliveryStatus: p.deliveryStatus,
    doNotContact: p.doNotContact,
    isGeneric: p.isGeneric,
  }
}

function advance(current: string, target: string) {
  if (current === "暂缓" || current === "存量复盘") return current
  const i = FLOW.indexOf(current)
  const j = FLOW.indexOf(target)
  if (i < 0 || j < 0) return target
  return j > i ? target : current
}

function hash(subject: string, body: string) {
  return createHash("sha256").update(`${subject}\n${body}`).digest("hex").slice(0, 16)
}

export function patchAccount(db: Db, id: string, patch: Partial<{ stage: Stage; ownerId: string | null; stockCheck: "pending" | "clear" | "existing"; notes: string; tags: string[] }>) {
  const before = accountOrThrow(db, id)
  const { before: prev, after, changed } = diffFields(before as unknown as Record<string, unknown>, patch)
  if (!changed) return before
  db.update(accounts).set({ ...patch, updatedAt: new Date().toISOString() }).where(eq(accounts.id, id)).run()
  audit(db, { entityType: "account", entityId: id, action: "update", before: prev, after })
  if (patch.stage && patch.stage !== before.stage) {
    db.insert(interactions)
      .values({ accountId: id, type: "stage", direction: "internal", summary: `阶段 ${before.stage} → ${patch.stage}`, actor: "Gavin" })
      .run()
  }
  return accountOrThrow(db, id)
}

function normalizePoint(kind: ContactKind, raw: string): { value: string; valueNorm: string } {
  const value = raw.trim()
  if (!value) throw new HttpError("请填写联系方式")
  if (kind === "email") {
    if (!value.includes("@") || /\s/.test(value)) throw new HttpError("邮箱格式不对")
    if (/@www\./i.test(value)) throw new HttpError("邮箱域名里多了 www.，没有改写入库")
    return { value, valueNorm: value.toLowerCase() }
  }
  const valueNorm = value.replace(/\D/g, "")
  if (kind !== "web" && valueNorm.length < 7) throw new HttpError("号码太短")
  return { value, valueNorm }
}

export function addContactPoint(db: Db, accountId: string, input: { kind: ContactKind; value: string; confidence: "verified" | "probable" | "unverified"; note?: string }) {
  accountOrThrow(db, accountId)
  const { value, valueNorm } = normalizePoint(input.kind, input.value)
  const dup = db.select().from(contactPoints).where(eq(contactPoints.accountId, accountId)).all().find((p) => p.kind === input.kind && p.valueNorm === valueNorm)
  if (dup) throw new HttpError("这个联系点已经在")
  const contact = db.insert(contacts).values({ accountId, roleTitle: "手工添加", kind: "person", note: input.note ?? "", importKey: `manual:${input.kind}:${valueNorm}` }).returning().get()
  const point = db
    .insert(contactPoints)
    .values({
      accountId,
      contactId: contact.id,
      kind: input.kind,
      value,
      valueNorm,
      confidence: input.confidence,
      evidence: "手工添加",
      isGeneric: false,
      note: input.note ?? "",
    })
    .returning()
    .get()
  audit(db, { entityType: "contact_point", entityId: point.id, action: "create", after: { kind: input.kind, confidence: input.confidence } })
  return point
}

export function updateContactPoint(
  db: Db,
  accountId: string,
  pointId: string,
  input: { kind: ContactKind; value: string; confidence: "verified" | "probable" | "unverified"; note?: string },
) {
  accountOrThrow(db, accountId)
  const current = db.select().from(contactPoints).where(eq(contactPoints.id, pointId)).get()
  if (!current || current.accountId !== accountId) throw new HttpError("找不到联系点", 404)
  const { value, valueNorm } = normalizePoint(input.kind, input.value)
  const dup = db
    .select()
    .from(contactPoints)
    .where(eq(contactPoints.accountId, accountId))
    .all()
    .find((p) => p.id !== pointId && p.kind === input.kind && p.valueNorm === valueNorm)
  if (dup) throw new HttpError("这个联系点已经在")
  const note = input.note ?? current.note
  db.update(contactPoints)
    .set({
      kind: input.kind,
      value,
      valueNorm,
      confidence: input.confidence,
      note,
      evidence: "手工修改",
    })
    .where(eq(contactPoints.id, pointId))
    .run()
  audit(db, {
    entityType: "contact_point",
    entityId: pointId,
    action: "update",
    before: { kind: current.kind, confidence: current.confidence },
    after: { kind: input.kind, confidence: input.confidence },
    note: "手工修改",
  })
  const saved = db.select().from(contactPoints).where(eq(contactPoints.id, pointId)).get()
  if (!saved) throw new HttpError("找不到联系点", 404)
  return saved
}

export function enroll(db: Db, accountId: string) {
  const account = accountOrThrow(db, accountId)
  if (account.tier === "X") throw new HttpError("这类客户已隔离，不进入开发节奏")
  const open = db.select().from(enrollments).where(eq(enrollments.accountId, accountId)).all().find((e) => e.status === "active" || e.status === "paused")
  if (open) throw new HttpError("已经有一条进行中的节奏")
  const points = db.select().from(contactPoints).where(eq(contactPoints.accountId, accountId)).all().map(asPoint)
  const steps = db.select().from(cadenceSteps).where(eq(cadenceSteps.cadenceId, "cadence-default")).all().sort((a, b) => a.stepNo - b.stepNo)
  const step = steps[0]
  if (!step) throw new HttpError("没有默认节奏")
  const due = todayStr()
  const enrollment = db
    .insert(enrollments)
    .values({ accountId, cadenceId: "cadence-default", ownerId: account.ownerId ?? "owner-gavin", status: "active", currentStep: 1, nextDueDate: due })
    .returning()
    .get()
  const resolved = resolveChannel(step, points)
  if (!resolved) {
    const task = db
      .insert(tasks)
      .values({ type: "find_contact", title: `补联系人 · ${account.name}`, accountId, enrollmentId: enrollment.id, dueDate: due, status: "open", channel: "other", ownerId: account.ownerId ?? "owner-gavin" })
      .returning()
      .get()
    return { enrollment, task }
  }
  const draft = draftFor(db, account, "S1", resolved.channel)
  const lint = lintOutreach({ subject: draft.subject, body: draft.body, channel: resolved.channel })
  const task = db
    .insert(tasks)
    .values({
      type: "outreach",
      title: `S1 · ${resolved.channel === "email" ? "邮件" : "WhatsApp"} · ${account.name}`,
      accountId,
      enrollmentId: enrollment.id,
      contactPointId: resolved.point.id,
      stepNo: 1,
      label: "S1",
      channel: resolved.channel,
      dueDate: due,
      status: "pending_approval",
      subject: draft.subject,
      body: draft.body,
      lint,
      checklist: { address: false, kb: false, hook: false, question: false },
      ownerId: account.ownerId ?? "owner-gavin",
    })
    .returning()
    .get()
  audit(db, { entityType: "enrollment", entityId: enrollment.id, action: "start", after: { step: "S1" } })
  return { enrollment, task }
}

function taskOrThrow(db: Db, id: string) {
  const row = db.select().from(tasks).where(eq(tasks.id, id)).get()
  if (!row) throw new HttpError("找不到任务", 404)
  return row
}

export function patchTask(db: Db, id: string, patch: { subject?: string; body?: string; checklist?: Record<string, boolean> }) {
  const task = taskOrThrow(db, id)
  if (task.status === "sent" || task.status === "cancelled") throw new HttpError("这步已经结束，不能再改")
  const subject = patch.subject ?? task.subject ?? ""
  const body = patch.body ?? task.body ?? ""
  const lint = lintOutreach({ subject, body, channel: task.channel === "whatsapp" ? "whatsapp" : "email" })
  const contentChanged = subject !== (task.subject ?? "") || body !== (task.body ?? "")
  const status = contentChanged && (task.status === "approved" || task.status === "copied") ? "pending_approval" : task.status
  db.update(tasks)
    .set({ subject, body, lint, checklist: patch.checklist ?? task.checklist, status, contentHash: contentChanged ? null : task.contentHash, approvedAt: contentChanged ? null : task.approvedAt })
    .where(eq(tasks.id, id))
    .run()
  audit(db, { entityType: "task", entityId: id, action: "edit", before: { subject: task.subject, status: task.status }, after: { subject, status } })
  return taskOrThrow(db, id)
}

export function approveTask(db: Db, id: string, overrideUnverified = false) {
  const task = taskOrThrow(db, id)
  if (task.type !== "outreach") throw new HttpError("这不是外联草稿")
  if (!task.contactPointId) throw new HttpError("没有收件人")
  const account = accountOrThrow(db, task.accountId)
  const point = db.select().from(contactPoints).where(eq(contactPoints.id, task.contactPointId)).get()
  if (!point) throw new HttpError("联系点不存在")
  const lint = lintOutreach({ subject: task.subject, body: task.body ?? "", channel: task.channel === "whatsapp" ? "whatsapp" : "email" })
  const gate = approvalGate({
    point,
    stockCheck: account.stockCheck,
    lintErrors: hasErrors(lint),
    overrideUnverified,
  })
  const blockers = [...gate.blockers]
  const checklist = task.checklist ?? {}
  if (!checklist.address) blockers.push("接收地址未复核")
  if (!checklist.kb) blockers.push("知识版本未确认")
  if (!checklist.hook) blockers.push("发出前检查：还没确认这封只用了一个钩子")
  if (!checklist.question) blockers.push("发出前检查：还没确认正文只有一个明确问题")
  if (blockers.length) throw new HttpError("还有阻断项", 409, { blockers, warnings: gate.warnings })
  const contentHash = hash(task.subject ?? "", task.body ?? "")
  db.update(tasks).set({ status: "approved", lint, approvedBy: "Gavin", approvedAt: new Date().toISOString(), contentHash }).where(eq(tasks.id, id)).run()
  audit(db, { entityType: "task", entityId: id, action: "approve", after: { contentHash } })
  return { task: taskOrThrow(db, id), warnings: gate.warnings }
}

export function copyTask(db: Db, id: string) {
  const task = taskOrThrow(db, id)
  if (task.status !== "approved" && task.status !== "copied") throw new HttpError("先审批，才能复制或打开草稿")
  db.update(tasks).set({ status: "copied" }).where(eq(tasks.id, id)).run()
  const point = task.contactPointId ? db.select().from(contactPoints).where(eq(contactPoints.id, task.contactPointId)).get() : null
  const mailto = point && task.channel === "email" ? buildMailto(point.value, task.subject ?? "", task.body ?? "") : null
  audit(db, { entityType: "task", entityId: id, action: "copy" })
  return { subject: task.subject, body: task.body, mailto }
}

export function markSent(db: Db, id: string) {
  const task = taskOrThrow(db, id)
  if (task.status !== "approved" && task.status !== "copied") throw new HttpError("还没审批")
  const enrollment = task.enrollmentId ? db.select().from(enrollments).where(eq(enrollments.id, task.enrollmentId)).get() : null
  if (!enrollment) throw new HttpError("找不到节奏")
  const steps = db.select().from(cadenceSteps).where(eq(cadenceSteps.cadenceId, enrollment.cadenceId)).all().sort((a, b) => a.stepNo - b.stepNo)
  const today = todayStr()
  const result = applyEvent({ status: enrollment.status, currentStep: enrollment.currentStep, nextDueDate: enrollment.nextDueDate, stopReason: enrollment.stopReason }, steps, { type: "sent", on: today })
  db.update(tasks).set({ status: "sent", completedAt: new Date().toISOString() }).where(eq(tasks.id, id)).run()
  db.update(enrollments).set(result.next).where(eq(enrollments.id, enrollment.id)).run()
  const account = accountOrThrow(db, task.accountId)
  const stage = advance(account.stage, result.accountStage ?? account.stage)
  db.update(accounts).set({ stage: stage as Stage, lastContactAt: today, updatedAt: new Date().toISOString() }).where(eq(accounts.id, account.id)).run()
  db.insert(interactions).values({ accountId: account.id, type: "sent", direction: "out", summary: `${task.label ?? "外联"} 已手工发出（系统没有代发）`, actor: "Gavin" }).run()
  let next = null
  const nextStep = steps.find((s) => s.stepNo === result.next.currentStep)
  if (result.next.status === "active" && nextStep && result.next.nextDueDate) {
    const points = db.select().from(contactPoints).where(eq(contactPoints.accountId, account.id)).all().map(asPoint)
    const resolved = resolveChannel(nextStep, points)
    if (!resolved) {
      next = db.insert(tasks).values({ type: "find_contact", title: `补联系人 · ${account.name}`, accountId: account.id, enrollmentId: enrollment.id, dueDate: result.next.nextDueDate, status: "open", channel: "other", ownerId: task.ownerId }).returning().get()
    } else {
      const draft = draftFor(db, account, nextStep.label as "S1" | "S2" | "S3", resolved.channel)
      const lint = lintOutreach({ subject: draft.subject, body: draft.body, channel: resolved.channel })
      next = db
        .insert(tasks)
        .values({
          type: "outreach",
          title: `${nextStep.label} · ${resolved.channel === "email" ? "邮件" : "WhatsApp"} · ${account.name}`,
          accountId: account.id,
          enrollmentId: enrollment.id,
          contactPointId: resolved.point.id,
          stepNo: nextStep.stepNo,
          label: nextStep.label,
          channel: resolved.channel,
          dueDate: result.next.nextDueDate,
          status: "pending_approval",
          subject: draft.subject,
          body: draft.body,
          lint,
          checklist: { address: false, kb: false, hook: false, question: false },
          ownerId: task.ownerId,
        })
        .returning()
        .get()
    }
  }
  if (result.followUps.includes("channel_check")) {
    db.insert(tasks)
      .values({
        type: "channel_check",
        title: `核对是否收到 · ${account.name}`,
        accountId: account.id,
        enrollmentId: enrollment.id,
        dueDate: addBusinessDays(today, 2),
        status: "open",
        channel: "other",
        body: "S1 已登记为手工发出。若还没有回复，先打电话或用 WhatsApp 问一句是否收到。不要报价。系统不会代发。",
        ownerId: task.ownerId,
      })
      .run()
  }
  audit(db, { entityType: "task", entityId: id, action: "sent", after: { nextDue: result.next.nextDueDate, status: result.next.status } })
  return { enrollment: result.next, next }
}

function draftFor(db: Db, account: { id: string; name: string; marketCode: string; productRoute: string }, step: "S1" | "S2" | "S3", channel: "email" | "whatsapp") {
  const shipments = db.select().from(tradeRecords).where(eq(tradeRecords.accountId, account.id)).all().map((row) => normalizeShipment(shipmentOf(row)))
  const hook = emailHook(buildHooks({ productRoute: account.productRoute, shipments, today: todayStr() }))
  const marketName = account.marketCode === "PE" ? "Peru" : account.marketCode === "DEMO" ? "your market" : account.marketCode
  return draftCopy({
    step,
    channel,
    company: account.name,
    market: marketName,
    productRoute: account.productRoute,
    signature: setting(db, "signature", ""),
    hookLine: hook?.emailLine,
    question: hook?.question,
    subjectLine: hook?.subject,
    followUp: hook?.followUp,
    closer: hook?.closer,
  })
}

function shipmentOf(row: {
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
  return {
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
  }
}

export function stopEnrollment(db: Db, taskId: string, type: "reply" | "unsubscribe" | "bounce" | "manual") {
  const task = taskOrThrow(db, taskId)
  const enrollment = task.enrollmentId ? db.select().from(enrollments).where(eq(enrollments.id, task.enrollmentId)).get() : null
  if (!enrollment) throw new HttpError("找不到节奏")
  const steps = db.select().from(cadenceSteps).where(eq(cadenceSteps.cadenceId, enrollment.cadenceId)).all()
  const today = todayStr()
  const event = type === "manual" ? ({ type: "pause" } as const) : ({ type, on: today } as const)
  const result = type === "manual"
    ? { next: { ...enrollment, status: "stopped_manual" as const, nextDueDate: null, stopReason: "人工停止" }, cancelOpenTasks: true, followUps: [] as string[], accountStage: undefined, markPoint: undefined }
    : applyEvent({ status: enrollment.status, currentStep: enrollment.currentStep, nextDueDate: enrollment.nextDueDate, stopReason: enrollment.stopReason }, steps, event)
  db.update(enrollments).set({ ...result.next, stoppedAt: new Date().toISOString() }).where(eq(enrollments.id, enrollment.id)).run()
  const open = db.select().from(tasks).where(eq(tasks.enrollmentId, enrollment.id)).all()
  for (const row of open) {
    if (["pending_approval", "approved", "copied", "open"].includes(row.status) && row.id !== task.id) {
      db.update(tasks).set({ status: "cancelled" }).where(eq(tasks.id, row.id)).run()
    }
  }
  if (["pending_approval", "approved", "copied", "open"].includes(task.status)) {
    db.update(tasks).set({ status: "cancelled" }).where(eq(tasks.id, task.id)).run()
  }
  if (result.markPoint && task.contactPointId) {
    const status = result.markPoint === "bounced" ? "bounced" : "unsubscribed"
    db.update(contactPoints).set({ deliveryStatus: status, doNotContact: true }).where(eq(contactPoints.id, task.contactPointId)).run()
  }
  const account = accountOrThrow(db, task.accountId)
  if (result.accountStage) {
    db.update(accounts).set({ stage: advance(account.stage, result.accountStage) as Stage, lastContactAt: today, updatedAt: new Date().toISOString() }).where(eq(accounts.id, account.id)).run()
  }
  const follow = result.followUps[0]
  let created = null
  if (follow === "reply_sla") {
    const due = addDays(today, Number(setting(db, "replySlaDays", 1)))
    created = db.insert(tasks).values({ type: "reply", title: `待回复 · ${account.name}`, accountId: account.id, enrollmentId: enrollment.id, dueDate: due, status: "open", channel: "other", ownerId: task.ownerId }).returning().get()
  }
  if (follow === "find_contact") {
    created = db.insert(tasks).values({ type: "find_contact", title: `退信后补联系人 · ${account.name}`, accountId: account.id, enrollmentId: enrollment.id, dueDate: today, status: "open", channel: "other", ownerId: task.ownerId }).returning().get()
  }
  db.insert(interactions).values({ accountId: account.id, type, direction: type === "reply" ? "in" : "internal", summary: result.next.stopReason ?? type, actor: "Gavin" }).run()
  audit(db, { entityType: "enrollment", entityId: enrollment.id, action: type, after: { status: result.next.status } })
  return { enrollment: result.next, task: created }
}

/** One open draft at a time. No model key: keep the letter and attach the instruction as a visible note. */
export function rewriteTask(db: Db, id: string, instruction: string) {
  const task = taskOrThrow(db, id)
  const firstMail = task.type === "outreach" && (task.label === "S1" || task.stepNo === 1)
  if (task.type !== "reply" && !firstMail) throw new HttpError("只有首封开发信和待回复可以按指令改，一次只改打开的这一封")
  let text = ""
  try {
    text = assertInstruction(instruction)
  } catch (err) {
    throw new HttpError(err instanceof Error ? err.message : "指令不能为空", 400)
  }
  const signature = String(setting(db, "signature", ""))
  const draft = localRewrite({
    subject: task.subject ?? "",
    body: task.body ?? "",
    instruction: text,
    signature,
    fillEmpty: task.type === "reply",
  })
  const saved = patchTask(db, id, { subject: draft.subject, body: draft.body })
  return { task: saved, subject: saved.subject, body: saved.body, mode: draft.mode, notice: draft.notice, droppedCommercial: draft.droppedCommercial }
}

/** Reply stays on 今日. A deal appears only after this click, and only once per reply task. */
export function createReplyDeal(db: Db, taskId: string, input: { spec?: string; quantity?: string; use?: string; port?: string }) {
  const task = taskOrThrow(db, taskId)
  if (task.type !== "reply") throw new HttpError("只有待回复可以建成商机")
  if (task.status === "cancelled") throw new HttpError("这步已经结束，不能建成商机")
  const fields = orderRequirements(input)
  if (!fields.ok) throw new HttpError(`请先写上${fields.missing.join("、")}`, 400)
  const account = accountOrThrow(db, task.accountId)
  const marker = replyDealMarker(taskId)
  const existing = db.select().from(deals).all().find((row) => row.accountId === account.id && row.note.includes(marker))
  if (existing) return { deal: existing, created: false }
  const deal = saveDeal(db, {
    accountId: account.id,
    title: `询盘确认 · ${account.name}`.slice(0, 80),
    stage: "询盘确认",
    spec: fields.spec,
    destPort: fields.port,
    fobConfirmed: false,
    note: [`数量：${fields.quantity}`, `用途：${fields.use}`, marker].join("\n"),
  })
  if (!deal) throw new HttpError("商机没有写成", 500)
  db.insert(interactions).values({
    accountId: account.id,
    dealId: deal.id,
    type: "deal_create",
    direction: "internal",
    summary: `待回复建成商机「询盘确认」。规格 ${fields.spec}；数量 ${fields.quantity}；用途 ${fields.use}；港口 ${fields.port}。`,
    actor: "Gavin",
  }).run()
  return { deal, created: true }
}

export function completeTask(db: Db, id: string) {
  taskOrThrow(db, id)
  db.update(tasks).set({ status: "done", completedAt: new Date().toISOString() }).where(eq(tasks.id, id)).run()
  audit(db, { entityType: "task", entityId: id, action: "done" })
  return taskOrThrow(db, id)
}

export function saveDeal(db: Db, input: { id?: string; accountId: string; title: string; stage?: DealStage; spec?: string; containers?: number | null; incoterm?: string | null; destPort?: string | null; fobConfirmed?: boolean; note?: string; nextStepDate?: string | null }) {
  if (input.id) {
    const before = db.select().from(deals).where(eq(deals.id, input.id)).get()
    if (!before) throw new HttpError("找不到商机", 404)
    const patch = { title: input.title, stage: input.stage ?? before.stage, spec: input.spec ?? before.spec, containers: input.containers ?? before.containers, incoterm: input.incoterm ?? before.incoterm, destPort: input.destPort ?? before.destPort, fobConfirmed: input.fobConfirmed ?? before.fobConfirmed, note: input.note ?? before.note, nextStepDate: input.nextStepDate ?? before.nextStepDate, updatedAt: new Date().toISOString() }
    db.update(deals).set(patch).where(eq(deals.id, input.id)).run()
    const diff = diffFields(before as unknown as Record<string, unknown>, patch)
    if (diff.changed) audit(db, { entityType: "deal", entityId: input.id, action: "update", before: diff.before, after: diff.after })
    if (input.stage && input.stage !== before.stage) {
      db.insert(interactions).values({ accountId: before.accountId, dealId: input.id, type: "deal_stage", summary: `商机「${before.title}」${before.stage} → ${input.stage}`, actor: "Gavin" }).run()
    }
    return db.select().from(deals).where(eq(deals.id, input.id)).get()
  }
  accountOrThrow(db, input.accountId)
  const origin = accountOrThrow(db, input.accountId).dataOrigin
  const row = db.insert(deals).values({ accountId: input.accountId, title: input.title, stage: input.stage ?? "询盘确认", spec: input.spec ?? "", containers: input.containers ?? null, incoterm: input.incoterm ?? null, destPort: input.destPort ?? null, fobConfirmed: input.fobConfirmed ?? false, note: input.note ?? "", nextStepDate: input.nextStepDate ?? null, ownerId: "owner-gavin", dataOrigin: origin }).returning().get()
  audit(db, { entityType: "deal", entityId: row.id, action: "create", after: { title: row.title, stage: row.stage } })
  return row
}

export function previewQuote(db: Db, input: QuoteInput, marketCode: string) {
  const comps = db.select().from(competitorPrices).where(eq(competitorPrices.marketCode, marketCode)).all()
  return buildQuote(input, comps.map((c) => ({ competitor: c.competitor, priceUsdPerM2: c.priceUsdPerM2, spec: c.spec, source: c.source, incoterm: c.incoterm })))
}

export function saveQuote(db: Db, input: { accountId: string; dealId?: string | null; inputs: QuoteInput; note?: string; validUntil?: string | null }) {
  const account = accountOrThrow(db, input.accountId)
  if (input.inputs.sellUsdPerM2 != null && !input.inputs.fobConfirmed) {
    throw new HttpError("真实 FOB 没确认，不能把售价存成可外发报价。可以先把售价留空，只保存成本试算。")
  }
  const result = previewQuote(db, input.inputs, account.marketCode)
  const version = db.select().from(quotes).where(eq(quotes.accountId, input.accountId)).all().length + 1
  const row = db
    .insert(quotes)
    .values({
      accountId: input.accountId,
      dealId: input.dealId ?? null,
      version,
      incoterm: input.inputs.incoterm || "FOB",
      destPort: null,
      containerType: input.inputs.containerType,
      inputs: input.inputs,
      result,
      sellPriceUsdPerM2: input.inputs.sellUsdPerM2,
      validUntil: input.validUntil ?? null,
      note: input.note ?? "",
      dataOrigin: account.dataOrigin,
    })
    .returning()
    .get()
  audit(db, { entityType: "quote", entityId: row.id, action: "create", after: { version, sell: row.sellPriceUsdPerM2 } })
  db.insert(interactions).values({ accountId: input.accountId, dealId: input.dealId ?? null, type: "quote", summary: `保存报价试算 v${version}（未发送）`, actor: "Gavin" }).run()
  return row
}

export function saveOrder(db: Db, draft: Omit<OrderDraft, "today"> & { id?: string; accountId: string; dealId?: string | null; status?: "draft" | "checking" | "confirmed" }) {
  const account = accountOrThrow(db, draft.accountId)
  const issues = validateOrder({ ...draft, today: todayStr() })
  if (draft.status === "confirmed" && errorCount(issues) > 0) throw new HttpError("还有错误，不能标成已确认", 409, { issues })
  const payload = {
    dealId: draft.dealId ?? null,
    piNo: draft.piNo,
    status: draft.status ?? "checking",
    incoterm: draft.incoterm,
    destPort: draft.destPort,
    paymentTerms: draft.paymentTerms,
    containerType: draft.containerType,
    containers: draft.containers,
    consignee: draft.consignee,
    hsCode: draft.hsCode,
    lines: draft.lines.map((l) => ({ thickness: l.thickness ?? 0, length: l.length ?? 0, width: l.width ?? 0, density: l.density, qty: l.qty ?? 0, unitPrice: l.unitPrice })),
    docs: draft.docs,
    checklist: draft.checklist,
    fobConfirmed: draft.fobConfirmed,
    quoteValidUntil: draft.quoteValidUntil,
    updatedAt: new Date().toISOString(),
  }
  if (draft.id) {
    const before = db.select().from(orders).where(eq(orders.id, draft.id)).get()
    if (!before) throw new HttpError("找不到订单", 404)
    db.update(orders).set(payload).where(eq(orders.id, draft.id)).run()
    audit(db, { entityType: "order", entityId: draft.id, action: "update", before: { piNo: before.piNo, status: before.status, lines: before.lines }, after: { piNo: payload.piNo, status: payload.status, lines: payload.lines } })
    return { order: db.select().from(orders).where(eq(orders.id, draft.id)).get(), issues }
  }
  const row = db.insert(orders).values({ ...payload, accountId: draft.accountId, dataOrigin: account.dataOrigin }).returning().get()
  audit(db, { entityType: "order", entityId: row.id, action: "create", after: { piNo: row.piNo } })
  return { order: row, issues }
}

export function addCompetitor(db: Db, input: { marketCode: string; spec: string; competitor: string; priceUsdPerM2: number; incoterm: string; source: string; observedAt?: string | null; dataOrigin?: "real" | "sample" }) {
  if (!input.source.trim()) throw new HttpError("竞品价格必须写来源。没有来源就不收。")
  if (!(input.priceUsdPerM2 > 0)) throw new HttpError("价格要大于 0，且必须是你自己录入的")
  const { dataOrigin = "sample", ...rest } = input
  return db.insert(competitorPrices).values({ ...rest, dataOrigin }).returning().get()
}

export function auditsFor(db: Db, entityType: string, entityId: string) {
  return db.select().from(auditLog).where(and(eq(auditLog.entityType, entityType), eq(auditLog.entityId, entityId))).all().sort((a, b) => b.ts.localeCompare(a.ts))
}
