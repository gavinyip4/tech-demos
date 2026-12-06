import { describe, expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createReplyDeal, ensureBase, rewriteTask, stopEnrollment } from "../server/actions"
import { openDb } from "../server/db/client"
import { accounts, deals, enrollments, tasks } from "../server/db/schema"
import { hasErrors, lintOutreach } from "../server/domain/outreach-lint"
import { LOCAL_NOTE_MARK, localRewrite } from "../server/domain/rewrite"
import { draftCopy } from "../server/domain/templates"
import { todayStr } from "../server/domain/dates"
import { todayQueue } from "../server/queries"

describe("reply deal and one-draft rewrite", () => {
  test("local rewrite keeps the instruction visible and leaves price wording out", () => {
    const draft = draftCopy({
      step: "S1",
      channel: "email",
      company: "Demo Harbor Boards（演示）",
      market: "Peru",
      productRoute: "4/6mm 平板",
      signature: "Gavin\nSanle Group",
    })
    expect(() => localRewrite({ subject: draft.subject, body: draft.body, instruction: "   " })).toThrow(/指令不能为空/)
    const once = localRewrite({
      subject: draft.subject,
      body: draft.body,
      instruction: "Please quote FOB USD 9 per m2 and lead time 20 days. Also ask which thickness they reorder.",
    })
    expect(once.mode).toBe("local")
    expect(once.droppedCommercial).toBe(true)
    expect(once.body).toContain(LOCAL_NOTE_MARK)
    expect(once.body).toContain("which thickness")
    expect(once.body).not.toMatch(/FOB|USD|lead time|20 days|报价|价格/)
    expect(once.subject).toBe(draft.subject)
    expect(hasErrors(lintOutreach({ subject: once.subject, body: once.body, channel: "email" }))).toBe(0)
    const twice = localRewrite({ subject: once.subject, body: once.body, instruction: "Ask about the port only." })
    expect(twice.body.match(new RegExp(LOCAL_NOTE_MARK.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g"))).toHaveLength(1)
    expect(twice.body).toContain("Ask about the port only.")
    expect(twice.body).not.toContain("which thickness")
  })

  test("registering a reply does not create a deal; one click does, and only once", () => {
    const dir = mkdtempSync(join(tmpdir(), "sanle-reply-"))
    try {
      const { db } = openDb(join(dir, "app.db"))
      ensureBase(db)
      const account = db.insert(accounts).values({
        marketCode: "PE",
        name: "Proof Boards",
        nameNorm: "proof boards",
        importKey: "proof:reply",
        dataOrigin: "sample",
      }).returning().get()
      const enrollment = db.insert(enrollments).values({
        accountId: account.id,
        cadenceId: "cadence-default",
        status: "active",
        currentStep: 1,
        nextDueDate: todayStr(),
        ownerId: "owner-gavin",
      }).returning().get()
      const draft = draftCopy({
        step: "S1",
        channel: "email",
        company: account.name,
        market: "Peru",
        productRoute: "平板",
        signature: "Gavin\nSanle Group",
      })
      const s1 = db.insert(tasks).values({
        type: "outreach",
        title: "S1 · 邮件",
        accountId: account.id,
        enrollmentId: enrollment.id,
        stepNo: 1,
        label: "S1",
        channel: "email",
        dueDate: todayStr(),
        status: "approved",
        subject: draft.subject,
        body: draft.body,
        ownerId: "owner-gavin",
        approvedBy: "Gavin",
        approvedAt: new Date().toISOString(),
      }).returning().get()
      const s2 = db.insert(tasks).values({
        type: "outreach",
        title: "S2",
        accountId: account.id,
        enrollmentId: enrollment.id,
        stepNo: 2,
        label: "S2",
        channel: "whatsapp",
        dueDate: todayStr(),
        status: "pending_approval",
        subject: "",
        body: "Hello",
        ownerId: "owner-gavin",
      }).returning().get()

      expect(() => rewriteTask(db, s2.id, "Make this shorter.")).toThrow(/只有首封/)
      const stopped = stopEnrollment(db, s1.id, "reply")
      expect(stopped.task?.type).toBe("reply")
      expect(db.select().from(deals).all()).toHaveLength(0)

      const reply = stopped.task!
      expect(() => createReplyDeal(db, reply.id, { spec: "6mm", quantity: "1柜", use: "墙板", port: " " })).toThrow(/港口/)
      const first = createReplyDeal(db, reply.id, { spec: "6mm 平板", quantity: "1个柜", use: "内墙", port: "Callao" })
      expect(first.created).toBe(true)
      expect(first.deal?.stage).toBe("询盘确认")
      expect(first.deal?.incoterm).toBeNull()
      expect(first.deal?.fobConfirmed).toBe(false)
      expect(first.deal?.spec).toBe("6mm 平板")
      expect(first.deal?.destPort).toBe("Callao")
      expect(first.deal?.note).toContain("用途：内墙")
      expect(first.deal?.note).toContain("数量：1个柜")
      expect(first.deal?.note).not.toMatch(/20 days|30%|FOB/)
      const second = createReplyDeal(db, reply.id, { spec: "别的规格", quantity: "2", use: "地板", port: "Lima" })
      expect(second.created).toBe(false)
      expect(second.deal?.id).toBe(first.deal?.id)
      expect(db.select().from(deals).all()).toHaveLength(1)

      const queue = todayQueue(db, "sample")
      const row = queue.items.find((item) => item.id === reply.id)
      expect(row?.type).toBe("reply")
      expect(row?.inquiryDealId).toBe(first.deal?.id)
      const rewritten = rewriteTask(db, reply.id, "Ask which thickness they reorder. Also quote FOB USD 9.")
      expect(rewritten.mode).toBe("local")
      expect(rewritten.body).toContain("which thickness")
      expect(rewritten.body).not.toMatch(/FOB|USD/)
      expect(db.select().from(tasks).all().find((item) => item.id === reply.id)?.status).toBe("open")
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test("rewriting an open first draft resets approval and does not send", () => {
    const dir = mkdtempSync(join(tmpdir(), "sanle-rewrite-"))
    try {
      const { db } = openDb(join(dir, "app.db"))
      ensureBase(db)
      const account = db.insert(accounts).values({
        marketCode: "GH",
        name: "Open Draft Co",
        nameNorm: "open draft co",
        importKey: "proof:draft",
        dataOrigin: "sample",
      }).returning().get()
      const enrollment = db.insert(enrollments).values({
        accountId: account.id,
        cadenceId: "cadence-default",
        status: "active",
        currentStep: 1,
        nextDueDate: todayStr(),
      }).returning().get()
      const draft = draftCopy({
        step: "S1",
        channel: "email",
        company: account.name,
        market: "Ghana",
        productRoute: "平板",
        signature: "Gavin\nSanle Group",
      })
      const task = db.insert(tasks).values({
        type: "outreach",
        title: "S1",
        accountId: account.id,
        enrollmentId: enrollment.id,
        stepNo: 1,
        label: "S1",
        channel: "email",
        dueDate: todayStr(),
        status: "approved",
        subject: draft.subject,
        body: draft.body,
        approvedBy: "Gavin",
        approvedAt: new Date().toISOString(),
      }).returning().get()
      const rewritten = rewriteTask(db, task.id, "Ask about the destination port.")
      expect(rewritten.task.status).toBe("pending_approval")
      expect(rewritten.body).toContain("Ask about the destination port.")
      expect(rewritten.body).toContain(LOCAL_NOTE_MARK)
      expect(hasErrors(lintOutreach({ subject: rewritten.subject ?? "", body: rewritten.body ?? "", channel: "email" }))).toBe(0)
      const stored = db.select().from(tasks).all().find((row) => row.id === task.id)
      expect(stored?.status).toBe("pending_approval")
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
