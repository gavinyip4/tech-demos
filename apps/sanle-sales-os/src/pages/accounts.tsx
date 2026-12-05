import { useQuery } from "@tanstack/react-query"
import { useMemo, useState } from "react"
import { Link, useSearchParams } from "react-router"
import { Confidence, Light, Tier } from "@/components/bits"
import { api, usdWan } from "@/lib/api"
import { CustomerEmptyCallout, CUSTOMER_UPLOAD_HINT } from "@/lib/customer-empty-hint"
import { useOrigin } from "@/origin"
import { inputCls, STAGES } from "@/components/bits"

type Card = {
  id: string
  name: string
  marketCode: string
  tier: string
  score: number | null
  light: string | null
  stage: string
  productRoute: string
  city: string | null
  entityType: string
  stockCheck: string
  priority: { score: number; nextAction: string; reasons: string[]; contactability: string }
  points: { kind: string; confidence: string; usable: boolean }[]
  stats: { usd: number; lastDate: string | null; chinaRecords: number } | null
}

export function AccountsPage() {
  const { origin, customersOnly } = useOrigin()
  const [params, setParams] = useSearchParams()
  const [q, setQ] = useState(params.get("q") ?? "")
  const query = useMemo(() => {
    const sp = new URLSearchParams({ origin })
    for (const key of ["tier", "stage", "market", "action", "light"]) {
      const value = params.get(key)
      if (value) sp.set(key, value)
    }
    if (q) sp.set("q", q)
    return sp.toString()
  }, [origin, params, q])
  const list = useQuery({ queryKey: ["accounts", query], queryFn: () => api<Card[]>(`/api/accounts?${query}`) })
  const status = useQuery({ queryKey: ["import-status"], queryFn: () => api<{ realAccounts: number }>("/api/import/status") })
  const filteredEmpty = (list.data?.length ?? 0) === 0 && !list.isLoading
  const realTotal = status.data?.realAccounts ?? 0
  const hasActiveFilters = Boolean(q || params.get("tier") || params.get("stage") || params.get("market") || params.get("action") || params.get("light"))
  const set = (key: string, value: string) => {
    const next = new URLSearchParams(params)
    if (value) next.set(key, value)
    else next.delete(key)
    setParams(next)
  }
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">客户</h1>
          <p className="text-sm text-muted-foreground">按「先联系谁」排序。分数看采购信号、联系点把握和近期活跃，不是授信。</p>
        </div>
        <input className={`${inputCls} w-full sm:max-w-xs`} placeholder="搜索公司" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <div className="flex flex-wrap gap-2">
        <select className={inputCls + " w-full sm:w-auto"} value={params.get("tier") ?? ""} onChange={(e) => set("tier", e.target.value)}>
          <option value="">全部分层</option>
          {["A", "B", "C", "X"].map((t) => <option key={t}>{t}</option>)}
        </select>
        <select className={inputCls + " w-full sm:w-auto"} value={params.get("stage") ?? ""} onChange={(e) => set("stage", e.target.value)}>
          <option value="">全部阶段</option>
          {STAGES.map((s) => <option key={s}>{s}</option>)}
        </select>
        <select className={inputCls + " w-full sm:w-auto"} value={params.get("action") ?? ""} onChange={(e) => set("action", e.target.value)}>
          <option value="">全部下一步</option>
          {["发 S1 邮件", "先做内部查重", "补联系人", "核实联系点", "已有节奏", "排除"].map((s) => <option key={s}>{s}</option>)}
        </select>
        <button className="text-xs text-muted-foreground underline" onClick={() => { setParams(new URLSearchParams({ tier: "A" })); }}>只看 A 类</button>
      </div>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {list.data?.map((card) => (
          <Link key={card.id} to={`/accounts/${card.id}`} className="rounded-xl border bg-card p-4 hover:ring-2 hover:ring-primary/40">
            <div className="flex items-center gap-2">
              <Tier tier={card.tier} />
              <Light light={card.light} />
              <span className="ml-auto text-xs text-muted-foreground">{card.marketCode}</span>
            </div>
            <div className="mt-2 break-words font-medium leading-snug">{card.name}</div>
            <div className="mt-1 text-xs text-muted-foreground">{card.entityType} · {card.productRoute || "路线未标"}</div>
            <div className="mt-3 flex items-end justify-between">
              <div>
                <div className="text-xs text-muted-foreground">先联系</div>
                <div className="text-lg font-semibold">{card.priority.score}</div>
              </div>
              <div className="text-right text-xs">
                <div>{usdWan(card.stats?.usd)}</div>
                <div className="text-muted-foreground">最近 {card.stats?.lastDate ?? "无记录"}</div>
              </div>
            </div>
            <div className="mt-3 flex flex-wrap gap-1">
              <span className="rounded-full bg-muted px-2 py-0.5 text-xs">{card.priority.nextAction}</span>
              {best(card) && <Confidence value={best(card)!} />}
            </div>
          </Link>
        ))}
      </div>
      {filteredEmpty && realTotal === 0 && (customersOnly || origin === "real") && <CustomerEmptyCallout />}
      {filteredEmpty && !(realTotal === 0 && (customersOnly || origin === "real")) && (
        <p className="text-sm text-muted-foreground">
          {origin === "sample"
            ? "演示里没有符合条件的客户。真实客户在右上角「已导入」，没有的话先到「数据」页上传。"
            : realTotal > 0 && hasActiveFilters
              ? `已导入共有 ${realTotal} 家客户，当前筛选下没有结果。请放宽分层、阶段等条件，或清空搜索框。`
              : realTotal > 0
                ? `已导入共有 ${realTotal} 家客户，但当前列表为空。若刚上传完，请刷新页面；也可到「数据」页确认导入是否成功。`
                : CUSTOMER_UPLOAD_HINT}
        </p>
      )}
    </div>
  )
}

function best(card: Card) {
  const usable = card.points.filter((p) => p.usable)
  if (!usable.length) return null
  return usable.sort((a, b) => rank(b.confidence) - rank(a.confidence))[0].confidence
}
const rank = (c: string) => (c === "verified" ? 3 : c === "probable" ? 2 : 1)
