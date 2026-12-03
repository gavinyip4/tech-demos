import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Link, useParams } from "react-router"
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"
import { Button } from "@/components/ui/button"
import { Confidence, Light, STOCK, STAGES, Tier } from "@/components/bits"
import { api, usdWan } from "@/lib/api"

type Detail = {
  id: string
  name: string
  tier: string
  light: string | null
  stage: string
  score: number | null
  stockCheck: "pending" | "clear" | "existing"
  ownerId: string | null
  summary: string
  entryPoint: string
  warning: string
  notes: string
  website: string | null
  address: string | null
  legalId: string | null
  productRoute: string
  entityType: string
  priority: { score: number; nextAction: string; reasons: string[] }
  contactPoints: { id: string; kind: string; value: string; confidence: string; isGeneric: boolean; doNotContact: boolean; evidence: string; deliveryStatus: string; note: string }[]
  timeline: { id: string; occurredAt: string; summary: string; type: string }[]
  tradeYears: { year: string; usd: number }[]
  stats: { usd: number; kg: number; records: number; chinaRecords: number; origins: string[]; lastDate: string | null } | null
  research: { facts: { label: string; value: string }[]; narrative: string; gaps: string[] }
  hooks: { code: string; title: string; pain: string; evidence: string; confidence: string; sanle: string; question: string }[]
}

const KIND: Record<string, string> = { email: "邮箱", phone: "电话", whatsapp: "WhatsApp", web: "网页" }

export function AccountPage() {
  const { id = "" } = useParams()
  const qc = useQueryClient()
  const detail = useQuery({ queryKey: ["account", id], queryFn: () => api<Detail>(`/api/accounts/${id}`) })
  const patch = useMutation({
    mutationFn: (body: unknown) => api(`/api/accounts/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["account", id] }),
  })
  const enroll = useMutation({
    mutationFn: () => api(`/api/accounts/${id}/enroll`, { method: "POST" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["account", id] }),
  })
  const row = detail.data
  if (!row) return <p className="text-sm text-muted-foreground">正在读取客户…</p>
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Tier tier={row.tier} />
            <Light light={row.light} />
            <span className="text-xs text-muted-foreground">优先级 {row.priority.score} · {row.priority.nextAction}</span>
          </div>
          <h1 className="mt-2 text-xl font-semibold">{row.name}</h1>
          <p className="text-sm text-muted-foreground">{row.entityType} · {row.productRoute || "未标产品路线"} {row.legalId ? `· ${row.legalId}` : ""}</p>
        </div>
        <div className="ml-auto flex flex-wrap gap-2">
          <Button onClick={() => enroll.mutate()} disabled={row.tier === "X"}>加入跟进节奏</Button>
          <Link className="inline-flex h-8 items-center rounded-lg border px-2.5 text-sm" to={`/quotes?account=${row.id}`}>去做报价试算</Link>
        </div>
      </div>
      {enroll.error && <p className="text-sm text-rose-600">{(enroll.error as Error).message}</p>}
      <div className="grid gap-4 lg:grid-cols-3">
        <section className="space-y-3 rounded-xl border bg-card p-4 lg:col-span-2">
          <h2 className="text-sm font-medium">为什么排在这里</h2>
          <ul className="list-disc space-y-1 pl-4 text-sm">{row.priority.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
          <p className="text-sm leading-6">{row.summary}</p>
          <p className="rounded-lg bg-muted p-3 text-sm">切入：{row.entryPoint || "还没有"}</p>
          {row.warning && <p className="text-sm text-amber-700">注意：{row.warning}</p>}
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="text-xs text-muted-foreground">阶段
              <select className="mt-1 h-8 w-full rounded-lg border bg-background px-2 text-sm" value={row.stage} onChange={(e) => patch.mutate({ stage: e.target.value })}>
                {STAGES.map((s) => <option key={s}>{s}</option>)}
              </select>
            </label>
            <label className="text-xs text-muted-foreground">内部查重
              <select className="mt-1 h-8 w-full rounded-lg border bg-background px-2 text-sm" value={row.stockCheck} onChange={(e) => patch.mutate({ stockCheck: e.target.value })}>
                {Object.entries(STOCK).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </label>
            <label className="text-xs text-muted-foreground">负责人
              <select className="mt-1 h-8 w-full rounded-lg border bg-background px-2 text-sm" value={row.ownerId ?? ""} onChange={(e) => patch.mutate({ ownerId: e.target.value || null })}>
                <option value="">未分配</option>
                <option value="owner-gavin">Gavin</option>
              </select>
            </label>
          </div>
          <div className="h-44">
            <ResponsiveContainer width="100%" height={160}>
              <BarChart data={row.tradeYears}>
                <XAxis dataKey="year" fontSize={12} />
                <YAxis fontSize={12} />
                <Tooltip formatter={(v) => usdWan(Number(v))} />
                <Bar dataKey="usd" fill="var(--color-chart-1)" radius={4} />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <p className="text-xs text-muted-foreground">样本金额 {usdWan(row.stats?.usd)} · 中国货源 {row.stats?.chinaRecords ?? 0} 票 · 来源 {row.stats?.origins.join("、") || "—"}。这是提单样本，不是全国进口盘子。</p>
        </section>
        <section className="rounded-xl border bg-card p-4">
          <h2 className="text-sm font-medium">联系点</h2>
          <p className="mt-1 text-xs text-muted-foreground">公共入口不等于采购直邮。已核实名采购：0。</p>
          <ul className="mt-3 space-y-3">
            {row.contactPoints.map((p) => (
              <li key={p.id} className="border-b pb-2 text-sm">
                <div className="flex items-center gap-2">
                  <span className="text-xs text-muted-foreground">{KIND[p.kind] ?? p.kind}</span>
                  <Confidence value={p.confidence} />
                  {p.isGeneric && <span className="text-xs text-muted-foreground">公共</span>}
                  {p.doNotContact && <span className="text-xs text-rose-600">不要联系</span>}
                </div>
                <div className="mt-1 break-all">{p.value}</div>
                <div className="text-xs text-muted-foreground">{p.evidence} · {p.deliveryStatus === "unknown" ? "未投递" : p.deliveryStatus}</div>
              </li>
            ))}
            {row.contactPoints.length === 0 && <li className="text-sm text-muted-foreground">还没有联系点。</li>}
          </ul>
        </section>
      </div>
      <section className="rounded-xl border bg-card p-4">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-sm font-medium">背调</h2>
          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-900">待核实</span>
        </div>
        <p className="mt-1 text-xs text-muted-foreground">只按已导入的提单字段归纳。没有写成事实的句子，都是假设。</p>
        <p className="mt-3 text-sm leading-6">{row.research.narrative}</p>
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          {row.research.facts.map((fact) => (
            <div key={fact.label} className="rounded-lg bg-muted p-3">
              <div className="text-xs text-muted-foreground">{fact.label}</div>
              <div className="text-sm">{fact.value}</div>
            </div>
          ))}
        </div>
        {row.research.gaps.length > 0 && (
          <ul className="mt-3 space-y-1 text-sm text-amber-800">
            {row.research.gaps.map((gap) => <li key={gap}>缺口 · {gap}</li>)}
          </ul>
        )}
      </section>
      <section className="rounded-xl border bg-card p-4">
        <h2 className="text-sm font-medium">痛点与开发钩子</h2>
        <p className="mt-1 text-xs text-muted-foreground">最多三条。存疑的不写进开发信。交期和包装如果还没确认，卡片上会标待业务确认。</p>
        <div className="mt-3 grid gap-3 lg:grid-cols-3">
          {row.hooks.map((hook) => (
            <article key={hook.code} className="rounded-lg border p-3">
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-medium">{hook.title}</h3>
                <span className={`rounded-full px-2 py-0.5 text-xs ${hook.confidence === "可引" ? "bg-emerald-100 text-emerald-900" : hook.confidence === "参考" ? "bg-amber-100 text-amber-900" : "bg-muted text-muted-foreground"}`}>{hook.confidence}</span>
              </div>
              <p className="mt-2 text-sm">{hook.pain}</p>
              <p className="mt-2 text-xs text-muted-foreground">证据 · {hook.evidence}</p>
              <p className="mt-2 text-xs">三乐能接的 · {hook.sanle}</p>
              <p className="mt-2 text-sm">问这一句：{hook.question}</p>
            </article>
          ))}
          {row.hooks.length === 0 && <p className="text-sm text-muted-foreground">没有够格的钩子。开发信只问厚度，不编痛点。</p>}
        </div>
      </section>
      <section className="rounded-xl border bg-card p-4">
        <h2 className="text-sm font-medium">时间线</h2>
        <ol className="mt-3 space-y-3 border-l pl-4">
          {row.timeline.map((item) => (
            <li key={item.id}>
              <div className="text-xs text-muted-foreground">{item.occurredAt.slice(0, 16).replace("T", " ")}</div>
              <div className="text-sm">{item.summary}</div>
            </li>
          ))}
          {row.timeline.length === 0 && <li className="text-sm text-muted-foreground">还没有跟进记录。</li>}
        </ol>
      </section>
    </div>
  )
}
