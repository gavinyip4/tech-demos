import { lookupLoading, type ContainerType, type Density } from "./quote"

export type OrderLine = {
  thickness: number | null
  length: number | null
  width: number | null
  density: Density
  qty: number | null
  unitPrice: number | null
}

export type OrderDraft = {
  piNo: string
  incoterm: string | null
  destPort: string | null
  paymentTerms: string | null
  containerType: ContainerType | null
  containers: number | null
  consignee: string | null
  hsCode: string | null
  lines: OrderLine[]
  docs: { ciQty?: number | null; plQty?: number | null; blQty?: number | null; plNw?: number | null }
  checklist: Record<string, boolean>
  fobConfirmed: boolean
  quoteValidUntil: string | null
  today: string
}

export type OrderIssue = { level: "error" | "warn"; code: string; message: string }

const CHECKS: [string, string][] = [
  ["spec", "规格"],
  ["qty", "数量"],
  ["port", "港口"],
  ["payment", "付款"],
  ["docs", "单证"],
]

export function validateOrder(order: OrderDraft): OrderIssue[] {
  const issues: OrderIssue[] = []
  const need = (ok: unknown, code: string, message: string) => {
    if (!ok) issues.push({ level: "error", code, message })
  }
  need(order.piNo.trim(), "pi", "缺少 PI 编号")
  need(order.destPort?.trim(), "port", "缺少目的港")
  need(order.paymentTerms?.trim(), "payment", "缺少付款条款")
  need(order.incoterm?.trim(), "incoterm", "缺少贸易条款")
  need(order.consignee?.trim(), "consignee", "缺少收货人")
  need(order.containerType, "container", "缺少柜型")
  need(order.containers && order.containers > 0, "containers", "柜数至少 1")
  need(order.lines.length > 0, "lines", "没有产品行")
  if (!order.hsCode?.trim()) issues.push({ level: "warn", code: "hs", "message": "未填 HS。纤维水泥板常用 6811.82，下单前仍要跟客户确认" })

  if (/DDP/i.test(order.incoterm ?? "")) issues.push({ level: "warn", code: "ddp", message: "DDP：知识库建议新手慎接" })
  if (/OA|账期|credit|赊/i.test(order.paymentTerms ?? "")) {
    issues.push({ level: "warn", code: "credit", message: "含账期。知识库口径：新客户为 30% 定金 + 70% 见提单副本（此条是提示，不是禁令）" })
  }
  if (order.quoteValidUntil && order.quoteValidUntil < order.today) {
    issues.push({ level: "warn", code: "expired", message: `关联报价已于 ${order.quoteValidUntil} 过期` })
  }

  let qtySum = 0
  let fill = 0
  let weight = 0
  let weightKnown = true
  const lengths = new Set<number>()

  for (const [i, line] of order.lines.entries()) {
    const label = `第 ${i + 1} 行`
    if (!line.thickness || !line.length || !line.width || !line.qty || line.qty <= 0) {
      issues.push({ level: "error", code: "line", message: `${label} 规格或数量不完整` })
      weightKnown = false
      continue
    }
    qtySum += line.qty
    lengths.add(Math.round(line.length))
    if (line.unitPrice != null && !order.fobConfirmed) {
      issues.push({ level: "error", code: "price_gate", message: `${label} 写了单价，但真实 FOB 未确认` })
    }
    if (!order.containerType) continue
    const load = lookupLoading(line.length, line.width, line.thickness, line.density, order.containerType)
    if (load.status !== "ok") {
      issues.push({ level: load.status === "wrong_container" ? "error" : "warn", code: "fit", message: `${label}：${load.reason}` })
      weightKnown = false
      continue
    }
    fill += line.qty / load.cell.sheets
    if (load.cell.kgPerSheet == null) weightKnown = false
    else weight += line.qty * load.cell.kgPerSheet
  }

  if (lengths.size > 1) issues.push({ level: "warn", code: "mix", message: "同一单有不同长度，混装需要工厂确认能否整托拼柜" })

  if (order.containers && order.containers > 0 && fill > order.containers + 0.02) {
    issues.push({
      level: "error",
      code: "fit",
      message: `数量大约需要 ${fill.toFixed(2)} 个柜，订单只写了 ${order.containers} 个`,
    })
  }
  if (weightKnown && order.containers && weight > 28000 * order.containers) {
    issues.push({
      level: "error",
      code: "weight",
      message: `净重约 ${(weight / 1000).toFixed(1)}t，超过 ${order.containers} 柜 × 28t`,
    })
  } else if (weightKnown && order.containers && weight > 27000 * order.containers) {
    issues.push({ level: "warn", code: "weight", message: "净重接近 28t，还没加托盘毛重（知识库：8 托约 0.3t）" })
  }

  const doc = (name: string, value: number | null | undefined) => {
    if (value == null) return
    if (qtySum && value !== qtySum) issues.push({ level: "error", code: "docs", message: `${name} 数量 ${value} 与明细合计 ${qtySum} 不一致` })
  }
  doc("CI", order.docs.ciQty)
  doc("装箱单", order.docs.plQty)
  doc("提单", order.docs.blQty)

  for (const [key, label] of CHECKS) {
    if (!order.checklist[key]) issues.push({ level: "warn", code: "check", message: `清单未勾选：${label}` })
  }
  return issues
}

export const errorCount = (issues: OrderIssue[]) => issues.filter((i) => i.level === "error").length
