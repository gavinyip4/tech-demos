import { useMutation, useQuery } from "@tanstack/react-query"
import { useEffect, useMemo, useState, type ChangeEvent } from "react"
import { useSearchParams } from "react-router"
import { Button } from "@/components/ui/button"
import { Field, inputCls } from "@/components/bits"
import { ApiError, api, money } from "@/lib/api"
import { historyNote } from "@/lib/quote-history"
import { useOrigin } from "@/origin"

type Inputs = {
  thicknessMm: number | null
  lengthMm: number | null
  widthMm: number | null
  density: "mid" | "high"
  containerType: "20GP" | "40HQ"
  containers: number | null
  requestedSheets: number | null
  exwRmbPerSheet: number | null
  fxRate: number | null
  palletFlatRmb: number | null
  palletVertRmb: number | null
  singleContainerSurchargeRmb: number | null
  hqSurchargeRmb: number | null
  freightUsdPerContainer: number | null
  insuranceUsd: number | null
  otherRmb: number | null
  sellUsdPerM2: number | null
  marginFloorPct: number | null
  incoterm: string
  fobConfirmed: boolean
}

type PerKg = {
  usdPerKg: number | null
  usdPerM2: number | null
  basisLabel: string
  m2BasisLabel: string
  note: string
  m2Note: string
}
type Result = {
  assumptions: string[]
  hints: { level: string; text: string }[]
  sheetsPerContainer: number | null
  totalSheets: number | null
  netTons: number | null
  areaM2PerSheet: number | null
  cost: null | { totalRmb: number; totalUsd: number | null; usdPerM2: number | null; usdPerSheet: number | null; palletRmb: number; sheetRmb: number }
  margin: null | { pct: number; belowFloor: boolean }
  loading: null | { pallets: { flat: number; vertical: number; label: string } }
  competitor: null | { min: number; max: number; label: string; perKg: null | { min: number; max: number; basisLabel: string; note: string } }
  perKg: { sell: PerKg; cost: PerKg }
}

const empty = (floor: number): Inputs => ({
  thicknessMm: 6, lengthMm: 1220, widthMm: 2440, density: "mid", containerType: "20GP", containers: 2, requestedSheets: null,
  exwRmbPerSheet: null, fxRate: null, palletFlatRmb: null, palletVertRmb: null, singleContainerSurchargeRmb: null, hqSurchargeRmb: null,
  freightUsdPerContainer: null, insuranceUsd: null, otherRmb: null, sellUsdPerM2: null, marginFloorPct: floor, incoterm: "FOB", fobConfirmed: false,
})

type Account = { id: string; name: string; marketCode: string }
type PriceLine = {
  date: string | null
  exporter: string | null
  thicknessMm: number | null
  lengthMm: number | null
  widthMm: number | null
  qty: number | null
  unit: string | null
  amountUsd: number | null
  unitPriceUsd: number | null
  tradeTerm: string | null
  gaps: string[]
  showPrice: boolean
  perKg: PerKg
}
type History = { chinaPrices: { lines: PriceLine[]; note: string; withPrice: number; zeroAmount: number; noUnitPrice: number } }

export function QuotePage() {
  const { origin, customersOnly } = useOrigin()
  const [params] = useSearchParams()
  const accounts = useQuery({
    queryKey: ["accounts", origin, "quote"],
    retry: 0,
    queryFn: ({ signal }) => api<Account[]>(`/api/accounts?origin=${origin}`, { signal: AbortSignal.any([signal, AbortSignal.timeout(8_000)]) }),
  })
  const meta = useQuery({
    queryKey: ["meta", origin],
    retry: 0,
    queryFn: ({ signal }) => api<{ settings: { marginFloorPct?: number } }>(`/api/meta?origin=${origin}`, { signal: AbortSignal.any([signal, AbortSignal.timeout(8_000)]) }),
  })
  const floor = Number(meta.data?.settings.marginFloorPct ?? 10)
  const [accountId, setAccountId] = useState(params.get("account") ?? "")
  const [inputs, setInputs] = useState<Inputs>(empty(floor))
  const [result, setResult] = useState<Result | null>(null)
  const [msg, setMsg] = useState("")
  const account = accounts.data?.find((a) => a.id === accountId) ?? accounts.data?.[0]
  const history = useQuery({
    queryKey: ["account", account?.id, "prices"],
    enabled: !!account?.id,
    retry: 0,
    queryFn: async ({ signal }) => {
      try {
        return await api<History>(`/api/accounts/${account!.id}/prices`, { signal: AbortSignal.any([signal, AbortSignal.timeout(8_000)]) })
      } catch (err) {
        if (err instanceof ApiError && err.message === "读取超时，请稍后重试") throw new ApiError("读取导入记录超时，请稍后重试")
        throw err
      }
    },
  })
  const marketCode = account?.marketCode ?? "DEMO"

  useEffect(() => {
    if (!accountId && accounts.data?.[0]) setAccountId(accounts.data[0].id)
  }, [accounts.data, accountId])

  const preview = useMutation({
    mutationFn: (body: Inputs) => api<Result>("/api/quotes/preview", { method: "POST", body: JSON.stringify({ marketCode, inputs: body }) }),
    onSuccess: setResult,
  })
  useEffect(() => {
    const t = setTimeout(() => preview.mutate(inputs), 250)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(inputs), marketCode])

  const save = useMutation({
    mutationFn: () => api("/api/quotes", { method: "POST", body: JSON.stringify({ accountId: account?.id, inputs, note: origin === "sample" ? "演示试算" : "" }) }),
    onSuccess: () => setMsg("已保存为内部试算，没有发给客户。"),
    onError: (err) => setMsg((err as Error).message),
  })

  const num = (key: keyof Inputs) => (e: ChangeEvent<HTMLInputElement>) => {
    const v = e.target.value
    setInputs({ ...inputs, [key]: v === "" ? null : Number(v) })
  }
  const pallets = result?.loading?.pallets
  const blocks = useMemo(() => {
    if (!pallets) return []
    return [...Array(pallets.flat).fill("平"), ...Array(pallets.vertical).fill("竖")]
  }, [pallets])

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold">报价试算</h1>
        <p className="text-sm text-muted-foreground">装柜片数来自知识库。出厂价、汇率、海运费都要你自己填，空着就当没有。</p>
      </div>
      <section className="rounded-xl border bg-card p-4">
        <h2 className="text-sm font-medium">历史采购价与尺寸</h2>
        <p className={`mt-1 text-sm ${history.isError || accounts.isError ? "text-rose-700" : "text-muted-foreground"}`}>{historyNote(accounts, history, !!account)}</p>
        {(history.isError || accounts.isError) && (
          <Button variant="outline" className="mt-2" onClick={() => (history.isError ? history.refetch() : accounts.refetch())}>再读一次</Button>
        )}
        <div className="mt-3 grid gap-3 lg:grid-cols-2">
          {history.data?.chinaPrices.lines.slice(0, 6).map((line, index) => (
            <article key={`${line.date}-${index}`} className="rounded-lg border p-3">
              <div className="flex flex-wrap items-baseline gap-2">
                <span className="text-sm font-medium">{line.date ?? "无日期"}</span>
                <span className="text-xs text-muted-foreground">{line.exporter || "出口商空"} · {line.tradeTerm || "条款未写"}</span>
              </div>
              <p className="mt-2 text-sm">
                {line.thicknessMm ? `${line.thicknessMm} mm` : "厚度读不出"}
                {line.lengthMm && line.widthMm ? ` · ${line.lengthMm}×${line.widthMm}` : " · 尺寸读不出"}
                {line.qty != null ? ` · ${line.qty} ${line.unit ?? ""}` : ""}
              </p>
              {line.showPrice ? (
                <div className="mt-2 space-y-2">
                  <p className="text-xs text-muted-foreground">金额 {line.amountUsd}</p>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    <UnitSlot label="申报单价" value={declaredPrice(line.unitPriceUsd, line.unit)} hint="原单位" />
                    <UnitSlot label="美元/㎡" value={unitAmount(line.perKg?.usdPerM2, 2)} hint={line.perKg?.m2BasisLabel ?? "不能折算"} />
                    <UnitSlot label="美元/公斤" value={unitAmount(line.perKg?.usdPerKg, 4)} hint={line.perKg?.basisLabel ?? "不能折算"} />
                  </div>
                  {line.perKg?.note && <p className="text-xs text-muted-foreground">{line.perKg.note}</p>}
                  {line.perKg?.m2Note && line.perKg.m2Note !== line.perKg.note && <p className="text-xs text-muted-foreground">{line.perKg.m2Note}</p>}
                </div>
              ) : (
                <p className="mt-2 text-sm text-rose-700">没有可展示的单价</p>
              )}
              {line.gaps.length > 0 && <ul className="mt-2 space-y-1 text-xs text-amber-800">{line.gaps.map((gap) => <li key={gap}>{gap}</li>)}</ul>}
            </article>
          ))}
        </div>
        {history.data && history.data.chinaPrices.lines.length === 0 && <p className="mt-3 text-sm">这份客户没有中国原产记录。下面的试算不会自动填一个参考价。</p>}
      </section>
      <div className="grid gap-4 lg:grid-cols-[340px_1fr]">
        <div className="space-y-3 rounded-xl border bg-card p-4">
          <Field label="客户">
            <select className={inputCls} value={account?.id ?? ""} onChange={(e) => setAccountId(e.target.value)}>
              {accounts.data?.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label="厚度 mm"><input className={inputCls} type="number" value={inputs.thicknessMm ?? ""} onChange={num("thicknessMm")} /></Field>
            <Field label="密度">
              <select className={inputCls} value={inputs.density} onChange={(e) => setInputs({ ...inputs, density: e.target.value as "mid" | "high" })}>
                <option value="mid">中密度</option>
                <option value="high">高密度</option>
              </select>
            </Field>
            <Field label="长 mm"><input className={inputCls} type="number" value={inputs.lengthMm ?? ""} onChange={num("lengthMm")} /></Field>
            <Field label="宽 mm"><input className={inputCls} type="number" value={inputs.widthMm ?? ""} onChange={num("widthMm")} /></Field>
            <Field label="柜型">
              <select className={inputCls} value={inputs.containerType} onChange={(e) => setInputs({ ...inputs, containerType: e.target.value as "20GP" | "40HQ" })}>
                <option value="20GP">20尺</option>
                <option value="40HQ">40尺 HQ</option>
              </select>
            </Field>
            <Field label="柜数"><input className={inputCls} type="number" value={inputs.containers ?? ""} onChange={num("containers")} /></Field>
            <Field label="出厂价 元/片"><input className={inputCls} type="number" value={inputs.exwRmbPerSheet ?? ""} onChange={num("exwRmbPerSheet")} placeholder="不预填" /></Field>
            <Field label="汇率"><input className={inputCls} type="number" value={inputs.fxRate ?? ""} onChange={num("fxRate")} placeholder="自填" /></Field>
            <Field label="平托 元/个"><input className={inputCls} type="number" value={inputs.palletFlatRmb ?? ""} onChange={num("palletFlatRmb")} /></Field>
            <Field label="竖托 元/个"><input className={inputCls} type="number" value={inputs.palletVertRmb ?? ""} onChange={num("palletVertRmb")} /></Field>
            <Field label="条款">
              <select className={inputCls} value={inputs.incoterm} onChange={(e) => setInputs({ ...inputs, incoterm: e.target.value })}>
                {["FOB", "CFR", "CIF", "DDP"].map((t) => <option key={t}>{t}</option>)}
              </select>
            </Field>
            <Field label="售价 美元/㎡"><input className={inputCls} type="number" value={inputs.sellUsdPerM2 ?? ""} onChange={num("sellUsdPerM2")} placeholder="FOB 确认前不要外发" /></Field>
          </div>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={inputs.fobConfirmed} onChange={(e) => setInputs({ ...inputs, fobConfirmed: e.target.checked })} />真实 FOB 已向工厂确认</label>
          {!customersOnly && origin === "sample" && (
            <Button variant="outline" onClick={() => setInputs({ ...inputs, exwRmbPerSheet: 86.5, fxRate: 6.7, palletFlatRmb: 150, palletVertRmb: 300 })}>填入演示成本（不是三乐报价）</Button>
          )}
          <Button disabled={!account || (inputs.sellUsdPerM2 != null && !inputs.fobConfirmed)} onClick={() => save.mutate()}>保存内部试算</Button>
          {inputs.sellUsdPerM2 != null && !inputs.fobConfirmed && <p className="text-xs text-rose-600">售价填了，但 FOB 没确认，不能保存成可外发报价。</p>}
          {msg && <p className="text-xs text-muted-foreground">{msg}</p>}
        </div>
        <div className="space-y-4">
          <div className="rounded-xl border bg-card p-4">
            <div className="text-sm font-medium">装柜 {pallets?.label ?? "—"}</div>
            <div className="mt-3 flex flex-wrap gap-2">
              {blocks.map((label, i) => (
                <div key={i} className={`grid h-16 w-14 place-items-center rounded-md text-xs ${label === "平" ? "bg-emerald-100 text-emerald-900" : "bg-amber-100 text-amber-900"}`}>{label}托</div>
              ))}
            </div>
            <div className="mt-4 grid gap-3 sm:grid-cols-3">
              <Big label="每柜片数" value={result?.sheetsPerContainer ?? "—"} />
              <Big label="合计片数" value={result?.totalSheets ?? "—"} />
              <Big label="单柜净重" value={result?.netTons != null ? `${result.netTons.toFixed(1)} t` : "—"} />
            </div>
            <p className="mt-2 text-xs text-muted-foreground">限重 28 吨。40 尺高密度薄板如果超重，片数用的是知识库里压过限重的数字。</p>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <Big label="人民币成本" value={result?.cost ? money(result.cost.totalRmb) : "未计算"} />
            <Big label="美元成本" value={result?.cost?.totalUsd != null ? money(result.cost.totalUsd, 0) : "未计算"} />
            <Big label="毛利" value={result?.margin ? `${result.margin.pct.toFixed(1)}%` : "—"} hint={result?.margin?.belowFloor ? "低于底线" : undefined} />
            <Big label="成本 美元/片" value={result?.cost?.usdPerSheet != null ? result.cost.usdPerSheet.toFixed(2) : "未计算"} />
          </div>
          <div className="grid gap-3 lg:grid-cols-2">
            <Compare
              title="售价"
              m2={result?.perKg?.sell.usdPerM2}
              m2Hint={result?.perKg?.sell.m2BasisLabel ?? "未填写"}
              kg={result?.perKg?.sell.usdPerKg}
              kgHint={result?.perKg?.sell.basisLabel ?? "不能折算"}
              emptyM2="—"
            />
            <Compare
              title="成本"
              m2={result?.cost ? result.perKg?.cost.usdPerM2 : null}
              m2Hint={!result?.cost ? "未计算" : result.perKg?.cost.usdPerM2 != null ? result.perKg.cost.m2BasisLabel : "不能折算"}
              kg={result?.cost ? result.perKg?.cost.usdPerKg : null}
              kgHint={!result?.cost ? "未计算" : result.perKg?.cost.usdPerKg != null ? result.perKg.cost.basisLabel : (result.perKg?.cost.basisLabel ?? "不能折算")}
              emptyM2={result?.cost ? "不能折算" : "未计算"}
              emptyKg={result?.cost ? "不能折算" : "未计算"}
            />
          </div>
          {result?.competitor && (
            <p className="rounded-lg bg-muted p-3 text-sm">
              同厚度有你录入的区间 {result.competitor.min.toFixed(2)}–{result.competitor.max.toFixed(2)} 美元/㎡
              {result.competitor.perKg
                ? `，并排 ${result.competitor.perKg.min.toFixed(4)}–${result.competitor.perKg.max.toFixed(4)} 美元/公斤（${result.competitor.perKg.basisLabel}）`
                : "，美元/公斤 不能折算"}
              。{result.competitor.label}
            </p>
          )}
          <ul className="space-y-1 text-sm">
            {result?.hints.map((h) => <li key={h.text} className={h.level === "error" ? "text-rose-600" : h.level === "warn" ? "text-amber-700" : "text-muted-foreground"}>{h.text}</li>)}
          </ul>
          <div className="rounded-lg border border-dashed p-3 text-xs leading-5 text-muted-foreground">
            {result?.assumptions.map((a) => <p key={a}>假设 · {a}</p>)}
          </div>
        </div>
      </div>
    </div>
  )
}

function declaredPrice(price: number | null, unit: string | null) {
  if (price == null) return "—"
  return `${price.toFixed(4)} 美元/${unit || "单位空"}`
}

function unitAmount(n: number | null | undefined, digits: number) {
  return n == null ? "不能折算" : n.toFixed(digits)
}

function UnitSlot({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <div className="rounded-md bg-muted/50 p-2">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="text-sm font-semibold">{value}</div>
      <div className="text-xs text-muted-foreground">{hint}</div>
    </div>
  )
}

function Compare({ title, m2, m2Hint, kg, kgHint, emptyM2 = "—", emptyKg = "不能折算" }: {
  title: string
  m2: number | null | undefined
  m2Hint: string
  kg: number | null | undefined
  kgHint: string
  emptyM2?: string
  emptyKg?: string
}) {
  return (
    <div className="rounded-xl border bg-card p-3">
      <div className="text-sm font-medium">{title}</div>
      <div className="mt-2 grid grid-cols-2 gap-3">
        <div>
          <div className="text-xs text-muted-foreground">美元/㎡</div>
          <div className="text-xl font-semibold">{m2 == null ? emptyM2 : m2.toFixed(2)}</div>
          <div className="text-xs text-muted-foreground">{m2Hint}</div>
        </div>
        <div>
          <div className="text-xs text-muted-foreground">美元/公斤</div>
          <div className="text-xl font-semibold">{kg == null ? emptyKg : kg.toFixed(4)}</div>
          <div className="text-xs text-muted-foreground">{kgHint}</div>
        </div>
      </div>
    </div>
  )
}

function Big({ label, value, hint }: { label: string; value: string | number; hint?: string }) {
  return (
    <div className="rounded-xl border bg-card p-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="text-xl font-semibold">{value}</div>
      {hint && <div className="text-xs text-rose-600">{hint}</div>}
    </div>
  )
}
