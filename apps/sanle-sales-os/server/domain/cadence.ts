import type { Confidence, ContactKind, DeliveryStatus, EnrollmentStatus } from "../db/schema"
import { addBusinessDays } from "./dates"

export type StepDef = {
  stepNo: number
  label: string
  channel: "email" | "whatsapp" | "prefer_whatsapp"
  offsetBusinessDays: number
  purpose: string
}

export const DEFAULT_STEPS: StepDef[] = [
  { stepNo: 1, label: "S1", channel: "email", offsetBusinessDays: 0, purpose: "首封：一个可核验的钩子 + 规格/数量/用途/港口 4 问" },
  { stepNo: 2, label: "S2", channel: "prefer_whatsapp", offsetBusinessDays: 4, purpose: "跟进：一句话提醒，只问 1 个最容易回答的问题" },
  { stepNo: 3, label: "S3", channel: "email", offsetBusinessDays: 7, purpose: "收尾：礼貌确认是否找错人，请求转给采购" },
]

export type PointLike = {
  id: string
  kind: ContactKind
  confidence: Confidence
  deliveryStatus: DeliveryStatus
  doNotContact: boolean
  isGeneric: boolean
}

export function isUsable(p: PointLike): boolean {
  return !p.doNotContact && (p.deliveryStatus === "unknown" || p.deliveryStatus === "ok")
}

const CONF_RANK: Record<Confidence, number> = { verified: 3, probable: 2, unverified: 1 }

export function bestPoint(points: PointLike[], kind: ContactKind): PointLike | undefined {
  return points
    .filter((p) => p.kind === kind && isUsable(p))
    .sort((a, b) => CONF_RANK[b.confidence] - CONF_RANK[a.confidence] || Number(a.isGeneric) - Number(b.isGeneric))[0]
}

/** 决定某一步实际使用的渠道与联系点；没有可用联系点时返回 null（应转为“补联系人”任务） */
export function resolveChannel(step: Pick<StepDef, "channel">, points: PointLike[]): { channel: "email" | "whatsapp"; point: PointLike } | null {
  const email = bestPoint(points, "email")
  const wa = bestPoint(points, "whatsapp")
  if (step.channel === "email") return email ? { channel: "email", point: email } : null
  if (step.channel === "whatsapp") return wa ? { channel: "whatsapp", point: wa } : null
  if (wa) return { channel: "whatsapp", point: wa }
  return email ? { channel: "email", point: email } : null
}

export type CadenceEvent =
  | { type: "sent"; on: string }
  | { type: "reply"; on: string }
  | { type: "unsubscribe"; on: string }
  | { type: "bounce"; on: string }
  | { type: "pause" }
  | { type: "resume"; on: string }

export type EnrollmentState = {
  status: EnrollmentStatus
  currentStep: number
  nextDueDate: string | null
  stopReason: string | null
}

export type EventResult = {
  next: EnrollmentState
  cancelOpenTasks: boolean
  followUps: ("reply_sla" | "find_contact" | "channel_check")[]
  accountStage?: "已触达" | "需求确认"
  markPoint?: "unsubscribed" | "bounced"
}

/** 纯函数状态机：回复/退订/退信自动停；发送后按下一步偏移自动排期 */
export function applyEvent(state: EnrollmentState, steps: StepDef[], ev: CadenceEvent): EventResult {
  const stopped = (status: EnrollmentStatus, reason: string): EnrollmentState => ({
    status,
    currentStep: state.currentStep,
    nextDueDate: null,
    stopReason: reason,
  })
  switch (ev.type) {
    case "sent": {
      const nextStep = steps.find((s) => s.stepNo === state.currentStep + 1)
      if (!nextStep) {
        return {
          next: { status: "completed", currentStep: state.currentStep, nextDueDate: null, stopReason: "节奏走完，无回复" },
          cancelOpenTasks: false,
          followUps: [],
          accountStage: "已触达",
        }
      }
      return {
        next: {
          status: "active",
          currentStep: nextStep.stepNo,
          nextDueDate: addBusinessDays(ev.on, nextStep.offsetBusinessDays),
          stopReason: null,
        },
        cancelOpenTasks: false,
        followUps: state.currentStep === 1 ? ["channel_check"] : [],
        accountStage: "已触达",
      }
    }
    case "reply":
      return { next: stopped("stopped_reply", "客户已回复"), cancelOpenTasks: true, followUps: ["reply_sla"], accountStage: "需求确认" }
    case "unsubscribe":
      return { next: stopped("stopped_unsub", "客户退订"), cancelOpenTasks: true, followUps: [], markPoint: "unsubscribed" }
    case "bounce":
      return { next: stopped("stopped_bounce", "硬退信"), cancelOpenTasks: true, followUps: ["find_contact"], markPoint: "bounced" }
    case "pause":
      return { next: { ...state, status: "paused", nextDueDate: state.nextDueDate }, cancelOpenTasks: false, followUps: [] }
    case "resume":
      return {
        next: { ...state, status: "active", nextDueDate: state.nextDueDate && state.nextDueDate >= ev.on ? state.nextDueDate : ev.on },
        cancelOpenTasks: false,
        followUps: [],
      }
  }
}

export type GateInput = {
  point: Pick<PointLike, "confidence" | "isGeneric" | "deliveryStatus" | "doNotContact" | "kind">
  stockCheck: "pending" | "clear" | "existing"
  lintErrors: number
  overrideUnverified?: boolean
}

/** 审批闸门：返回阻断项（必须解决）与提醒项 */
export function approvalGate(g: GateInput): { blockers: string[]; warnings: string[] } {
  const blockers: string[] = []
  const warnings: string[] = []
  if (g.point.doNotContact || g.point.deliveryStatus === "unsubscribed") blockers.push("收件人已退订/禁止联系")
  if (g.point.deliveryStatus === "bounced" || g.point.deliveryStatus === "invalid") blockers.push("该联系点已退信/无效，请先补联系人")
  if (g.stockCheck === "pending") blockers.push("内部查重（CRM/历史触达/存量）尚未完成")
  if (g.stockCheck === "existing") blockers.push("已是存量客户：改走客户经理跟进，不发开发信")
  if (g.lintErrors > 0) blockers.push(`文案规则检查有 ${g.lintErrors} 个错误`)
  if (g.point.confidence !== "verified" && g.point.confidence !== "probable") blockers.push("联系点不是已核实或较可能，不能批准")
  if (g.point.isGeneric) warnings.push("公共邮箱/总机：正文需请求转给采购，不要称呼个人")
  if (g.point.confidence === "probable") warnings.push("联系点为“较可能”：未投递验证，发出后留意退信")
  return { blockers, warnings }
}

/** 这一步该走邮件还是 WhatsApp 复制稿。没有合格联系点时不建议发出。 */
export function suggestChannel(step: Pick<StepDef, "channel" | "label">, points: PointLike[]): { channel: "email" | "whatsapp" | null; reason: string } {
  const email = bestPoint(points, "email")
  const wa = bestPoint(points, "whatsapp")
  const ok = (point?: PointLike) => !!point && (point.confidence === "verified" || point.confidence === "probable")
  const wantsWa = step.channel === "whatsapp" || step.channel === "prefer_whatsapp" || step.label === "S2"
  if (wantsWa && ok(wa)) return { channel: "whatsapp", reason: "有已核实或较可能的 WhatsApp。这一步只复制稿，不发第二封邮件。" }
  if (wantsWa && ok(email)) return { channel: "email", reason: "没有可用 WhatsApp。S2 仍走邮件，发出前先打电话核对是否收到。" }
  if (ok(email)) return { channel: "email", reason: "有已核实或较可能的邮箱，建议走邮件。" }
  if (ok(wa)) return { channel: "whatsapp", reason: "没有合格邮箱，只有 WhatsApp。只复制，不自动发。" }
  return { channel: null, reason: "没有已核实或较可能的联系点，先补联系人，不能批准。" }
}
