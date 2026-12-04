import { useQuery } from "@tanstack/react-query"
import { feature } from "topojson-client"
import { geoNaturalEarth1, geoPath } from "d3-geo"
import { useMemo } from "react"
import { Link } from "react-router"
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"
import world from "world-atlas/countries-110m.json"
import { api, usdWan } from "@/lib/api"
import { useOrigin } from "@/origin"

type Market = { code: string; nameZh: string; isoNumeric: string | null; accounts: number }
type Overview = { market: { nameZh: string; nameEn: string } | null; accounts: number; tiers: Record<string, number>; ports: { name: string; usd: number }[]; origins: { name: string; usd: number }[]; years: { year: string; usd: number }[] }

export function MarketPage() {
  const { origin } = useOrigin()
  const markets = useQuery({ queryKey: ["markets", origin], queryFn: () => api<Market[]>(`/api/markets?origin=${origin}`) })
  const active = markets.data?.filter((m) => m.accounts > 0) ?? []
  const code = active[0]?.code
  const overview = useQuery({ queryKey: ["market", code, origin], queryFn: () => api<Overview>(`/api/markets/${code}?origin=${origin}`), enabled: !!code })
  const ids = new Set((markets.data ?? []).filter((m) => m.accounts > 0 && m.isoNumeric).map((m) => m.isoNumeric))
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold">市场</h1>
        <p className="text-sm text-muted-foreground">一个国家一条记录。演示数据不落在真实国家上；导入之后秘鲁会在地图上亮起来。</p>
      </div>
      <WorldMap ids={ids} />
      <div className="flex gap-2">
        {markets.data?.map((m) => (
          <Link key={m.code} to={`/accounts?market=${m.code}`} className="rounded-full bg-card px-3 py-1 text-sm ring-1 ring-foreground/10">{m.nameZh} · {m.accounts}</Link>
        ))}
      </div>
      {overview.data && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Chart title="卸货港（样本金额）" data={overview.data.ports.map((p) => ({ name: p.name, usd: Math.round(p.usd) }))} />
          <Chart title="来源国（样本金额）" data={overview.data.origins.map((p) => ({ name: p.name, usd: Math.round(p.usd) }))} />
          <Chart title="年份（不把进行中的年份年化）" data={overview.data.years.map((p) => ({ name: p.year, usd: Math.round(p.usd) }))} />
          <div className="rounded-xl border bg-card p-4 text-sm">
            <div className="font-medium">{overview.data.market?.nameZh} 分层</div>
            <div className="mt-3 flex gap-4">
              {Object.entries(overview.data.tiers).map(([k, v]) => <div key={k}><div className="text-2xl font-semibold">{v}</div><div className="text-xs text-muted-foreground">{k === "X" ? "隔离" : `${k} 类`}</div></div>)}
            </div>
            <p className="mt-3 text-xs text-muted-foreground">金额是去重后的目标平板样本，不是这个国家的官方进口总额。{usdWan(overview.data.ports.reduce((s, p) => s + p.usd, 0))} 只是样本里看得到的部分。</p>
          </div>
        </div>
      )}
    </div>
  )
}

function Chart({ title, data }: { title: string; data: { name: string; usd: number }[] }) {
  return (
    <div className="h-64 rounded-xl border bg-card p-3">
      <div className="mb-2 text-sm font-medium">{title}</div>
      <ResponsiveContainer width="100%" height={180}>
        <BarChart data={data} layout="vertical" margin={{ left: 24 }}>
          <XAxis type="number" hide />
          <YAxis type="category" dataKey="name" width={110} fontSize={11} />
          <Tooltip formatter={(v) => usdWan(Number(v))} />
          <Bar dataKey="usd" fill="var(--color-chart-2)" radius={4} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
}

function WorldMap({ ids }: { ids: Set<string | null> }) {
  const picture = useMemo(() => {
    const topology = world as unknown as { objects: { countries: never } }
    const collection = feature(topology as never, topology.objects.countries) as unknown as { features: { id?: string | number; geometry: never }[] }
    const projection = geoNaturalEarth1().fitSize([800, 420], collection as never)
    const path = geoPath(projection)
    return collection.features.map((feat) => ({ id: String(feat.id ?? ""), d: path(feat as never) ?? "" }))
  }, [])
  return (
    <svg viewBox="0 0 800 420" className="w-full rounded-xl border bg-card">
      {picture.map((feat, i) => (
        <path key={`${feat.id}-${i}`} d={feat.d} className={ids.has(feat.id) ? "fill-emerald-600" : "fill-muted-foreground/20"} stroke="white" strokeWidth={0.4} />
      ))}
    </svg>
  )
}
