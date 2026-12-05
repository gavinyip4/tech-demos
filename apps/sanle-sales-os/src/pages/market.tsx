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
type PriceRow = {
  date: string | null
  importer: string
  description: string | null
  thicknessMm: number | null
  lengthMm: number | null
  widthMm: number | null
  perKg: {
    usdPerKg: number | null
    usdPerM2: number | null
    basisLabel: string
    m2BasisLabel: string
    originalUnit: string | null
    originalPrice: number | null
    note: string
  }
}
type Overview = { market: { nameZh: string; nameEn: string } | null; accounts: number; tiers: Record<string, number>; ports: { name: string; usd: number }[]; origins: { name: string; usd: number }[]; years: { year: string; usd: number }[]; prices: PriceRow[] }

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
      {overview.data && (
        <section className="rounded-xl border bg-card p-4">
          <h2 className="text-sm font-medium">样本单价（原单位与美元/公斤）</h2>
          <p className="mt-1 text-xs text-muted-foreground">数量单位是张/片或平方米、净重又空着时，从品名读厚×宽×长，按纤维水泥板和硅酸钙板的 1.5 g/cm³ 算标准重量，再得到美元/公斤。申报的美元/㎡或美元/片留在旁边。缺厚度或缺尺寸标不能折算，不猜。</p>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead className="text-xs text-muted-foreground">
                <tr>
                  <th className="py-2 pr-3 font-medium">日期</th>
                  <th className="py-2 pr-3 font-medium">规格</th>
                  <th className="py-2 pr-3 font-medium">原单价</th>
                  <th className="py-2 pr-3 font-medium">美元/㎡</th>
                  <th className="py-2 pr-3 font-medium">美元/公斤</th>
                  <th className="py-2 font-medium">口径</th>
                </tr>
              </thead>
              <tbody>
                {overview.data.prices.map((row, index) => (
                  <tr key={`${row.date}-${index}`} className="border-t">
                    <td className="py-2 pr-3">{row.date ?? "无日期"}</td>
                    <td className="py-2 pr-3">{row.thicknessMm ? `${row.thicknessMm} mm` : "厚度空"}{row.lengthMm && row.widthMm ? ` · ${row.lengthMm}×${row.widthMm}` : ""}</td>
                    <td className="py-2 pr-3">{row.perKg.originalPrice?.toFixed(2)} 美元/{row.perKg.originalUnit || "单位空"}</td>
                    <td className="py-2 pr-3">{row.perKg.usdPerM2 != null ? row.perKg.usdPerM2.toFixed(2) : "—"}</td>
                    <td className="py-2 pr-3">{row.perKg.usdPerKg != null ? row.perKg.usdPerKg.toFixed(4) : "—"}</td>
                    <td className="py-2 text-xs text-muted-foreground">{row.perKg.m2BasisLabel} · {row.perKg.basisLabel}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {overview.data.prices.length === 0 && <p className="mt-3 text-sm">这个市场的样本里没有可展示的单价。</p>}
          </div>
        </section>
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
