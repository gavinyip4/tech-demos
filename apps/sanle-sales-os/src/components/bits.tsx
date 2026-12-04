import type { ReactNode } from "react"

const TIER: Record<string, string> = {
  A: "bg-emerald-700 text-white",
  B: "bg-amber-600 text-white",
  C: "bg-slate-500 text-white",
  X: "bg-rose-700 text-white",
}

export function Tier({ tier }: { tier: string }) {
  return <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${TIER[tier] ?? "bg-muted"}`}>{tier === "X" ? "隔离" : `${tier} 类`}</span>
}

export function Light({ light }: { light: string | null }) {
  const color = light === "绿" ? "bg-emerald-500" : light === "红" ? "bg-rose-500" : "bg-amber-400"
  return (
    <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
      <span className={`size-2 rounded-full ${color}`} />
      {light ?? "未标"}灯
    </span>
  )
}

const CONF: Record<string, string> = { verified: "已核实", probable: "较可能", unverified: "未核实" }
const CONF_CLS: Record<string, string> = {
  verified: "bg-emerald-100 text-emerald-800",
  probable: "bg-amber-100 text-amber-800",
  unverified: "bg-slate-100 text-slate-600",
}

export function Confidence({ value }: { value: string }) {
  return <span className={`rounded-full px-2 py-0.5 text-xs ${CONF_CLS[value] ?? "bg-muted"}`}>{CONF[value] ?? value}</span>
}

export function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <div className="rounded-xl border bg-card p-4">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="mt-1 text-2xl font-semibold tracking-tight">{value}</div>
      {hint && <div className="mt-1 text-xs text-muted-foreground">{hint}</div>}
    </div>
  )
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block text-sm">
      <span className="mb-1 block text-xs text-muted-foreground">{label}</span>
      {children}
    </label>
  )
}

export const inputCls = "h-8 w-full rounded-lg border bg-background px-2 text-sm outline-none focus:ring-2 focus:ring-ring/40"
export const STAGES = ["待开发", "已触达", "需求确认", "报价中", "样品测试", "已成交", "暂缓", "存量复盘"]
export const DEAL_STAGES = ["询盘确认", "报价中", "样品", "PI确认", "定金到账", "生产发运", "已收款", "丢单"]
export const STOCK: Record<string, string> = { pending: "查重待做", clear: "查重已清", existing: "存量客户" }
