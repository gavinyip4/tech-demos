import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import { Button } from "@/components/ui/button"
import { ApiError, api, upload } from "@/lib/api"
import { CustomerEmptyCallout } from "@/lib/customer-empty-hint"
import { useOrigin } from "@/origin"

type Report = {
  runs: { id: string; adapter: string; startedAt: string; counts: Record<string, number> | null; status: string }[]
  issues: { id: string; severity: string; kind: string; detail: string }[]
}

type Status = {
  realAccounts: number
  sampleAccounts: number
  customersOnly?: boolean
  localPack: boolean
  duplicateGroups?: number
  duplicateExtras?: number
}

type DedupeResult = {
  dryRun: boolean
  before: number
  after: number
  groups: number
  merged: number
  removed: number
  samples: { marketCode: string; name: string; keptKey: string; droppedKeys: string[] }[]
}

type ShortlistResult = { markets: { code: string; nameZh: string; accounts: number; points: number; trades?: number }[] }
type PeruResult = { accounts: number; points: number; trades: number; issues: number; shortlist: ShortlistResult | null }
type VerifiedResult = {
  matchedAccounts: number
  inserted: number
  updated: number
  unchanged: number
  keptManual: number
  unmatched: { name: string; marketCode: string }[]
  ambiguous: { name: string; marketCode: string }[]
}

const SEV: Record<string, string> = { high: "高", medium: "中", low: "低", info: "说明" }

export function DataPage() {
  const { origin, setOrigin, customersOnly } = useOrigin()
  const qc = useQueryClient()
  const report = useQuery({ queryKey: ["quality", origin], queryFn: () => api<Report>(`/api/quality?origin=${origin}`) })
  const status = useQuery({ queryKey: ["import-status"], queryFn: () => api<Status>("/api/import/status") })
  const [message, setMessage] = useState("")
  const [error, setError] = useState("")
  const grouped = new Map<string, number>()
  for (const issue of report.data?.issues ?? []) grouped.set(issue.severity, (grouped.get(issue.severity) ?? 0) + 1)

  function failMessage(err: unknown, fallback: string) {
    if (err instanceof ApiError) return err.message
    if (err instanceof Error && err.message) return err.message
    return fallback
  }

  function done(text: string) {
    setError("")
    setMessage(customersOnly ? `${text}。客户列表已更新。` : `${text}。客户列表已切到「已导入」`)
    if (!customersOnly) setOrigin("real")
    qc.invalidateQueries()
  }

  const shortlist = useMutation({
    mutationFn: (file: File) => {
      const body = new FormData()
      body.set("file", file)
      return upload<ShortlistResult>("/api/import/shortlist", body)
    },
    onSuccess: (result) =>
      done(
        result.markets
          .map((item) => {
            const trades = typeof item.trades === "number" ? `、${item.trades} 条提单` : ""
            return `${item.nameZh} ${item.accounts} 家、${item.points} 个联系点${trades}`
          })
          .join("；"),
      ),
    onError: (err) => setError(failMessage(err, "上传失败")),
  })

  const peru = useMutation({
    mutationFn: (files: File[]) => {
      const body = new FormData()
      for (const file of files) body.append("file", file)
      return upload<PeruResult>("/api/import/peru", body)
    },
    onSuccess: (result) => {
      const extra = result.shortlist ? `。精简名单 ${result.shortlist.markets.map((item) => `${item.nameZh} ${item.accounts} 家`).join("、")}` : ""
      done(`秘鲁 ${result.accounts} 家、${result.points} 个联系点、${result.trades} 条提单${extra}`)
    },
    onError: (err) => setError(failMessage(err, "上传失败")),
  })

  const local = useMutation({
    mutationFn: () => api<PeruResult>("/api/import/local-pack", { method: "POST" }),
    onSuccess: (result) => {
      const extra = result.shortlist ? `。精简名单 ${result.shortlist.markets.map((item) => `${item.nameZh} ${item.accounts} 家`).join("、")}` : ""
      done(`已从本机目录导入。秘鲁 ${result.accounts} 家${extra}`)
    },
    onError: (err) => setError(failMessage(err, "本机目录导入失败")),
  })

  const dedupe = useMutation({
    mutationFn: () => api<DedupeResult>("/api/import/dedupe", { method: "POST", body: JSON.stringify({ confirm: true }) }),
    onSuccess: (result) =>
      done(
        result.removed === 0
          ? `没有发现重复客户（已导入 ${result.after} 家）`
          : `已去重：${result.before} → ${result.after} 家，合并 ${result.groups} 组、删除多余 ${result.removed} 条`,
      ),
    onError: (err) => setError(failMessage(err, "去重失败")),
  })

  const verified = useMutation({
    mutationFn: () => api<VerifiedResult>("/api/import/verified-contacts", { method: "POST" }),
    onSuccess: (result) => {
      const miss = result.unmatched.map((row) => row.name).join("、")
      const amb = result.ambiguous.map((row) => row.name).join("、")
      setError("")
      setMessage(
        [
          `对上 ${result.matchedAccounts} 家`,
          `新写入 ${result.inserted} 条`,
          `更新 ${result.updated} 条`,
          `未改 ${result.unchanged} 条`,
          `手工保留 ${result.keptManual} 条`,
          miss ? `库里还没有：${miss}` : "名单上的公司都对上了",
          amb ? `对上了多家，先跳过：${amb}` : "",
        ]
          .filter(Boolean)
          .join("。"),
      )
      qc.invalidateQueries()
    },
    onError: (err) => setError(failMessage(err, "写入已核实联系方式失败")),
  })

  const busy = shortlist.isPending || peru.isPending || local.isPending || dedupe.isPending || verified.isPending

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold">数据</h1>
        <p className="text-sm text-muted-foreground">
          {customersOnly
            ? "线上环境只显示秘鲁、加纳、肯尼亚等已导入客户。请用下面两个上传区入库；上传成功会写入持久库。系统不外发。"
            : "右上角「演示」是合成客户。「已导入」才是秘鲁、加纳、肯尼亚。上传成功后会自动切过去。系统不外发。"}
        </p>
      </div>
      {(customersOnly || origin === "real") && status.data?.realAccounts === 0 && <CustomerEmptyCallout />}
      <section className="space-y-3 rounded-xl border bg-card p-4">
        <h2 className="text-sm font-semibold">加纳 / 肯尼亚名单</h2>
        <p className="text-sm text-muted-foreground">
          精简名单：工作表「开发信导入」。或全球客户总表：工作表「客户总表」（可顺带导入加纳/肯尼亚交易明细）。文件名带「开发信」「精简名单」或「全球客户」均可。
        </p>
        <label className="block text-sm">
          <input
            className="block w-full text-sm"
            type="file"
            accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            disabled={busy}
            onChange={(event) => {
              const file = event.target.files?.[0]
              event.target.value = ""
              if (file) shortlist.mutate(file)
            }}
          />
        </label>
      </section>
      <section className="space-y-3 rounded-xl border bg-card p-4">
        <h2 className="text-sm font-semibold">秘鲁包</h2>
        <p className="text-sm text-muted-foreground">可以一次选多个文件，也可以选一个 zip。zip 里如果同时有精简名单，会一起导入。</p>
        <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
          <li>完整包：dd_results.json、cleaned_records.csv、潜在进口商核验名单、联系方式交叉核验</li>
          <li>或仅评分总表：模板重排版 xlsx（含「开发评分总表」）— 只入库客户与公开联系方式，无提单明细</li>
          <li>可选：crm_check.json、expodeco_2025.txt。不用传 pdf。</li>
        </ul>
        <label className="block text-sm">
          <input
            className="block w-full text-sm"
            type="file"
            multiple
            accept=".zip,.csv,.xlsx,.json,.txt,application/zip"
            disabled={busy}
            onChange={(event) => {
              const files = [...(event.target.files ?? [])]
              event.target.value = ""
              if (files.length) peru.mutate(files)
            }}
          />
        </label>
      </section>
      {status.data?.localPack && (
        <section className="space-y-2 rounded-xl border bg-card p-4">
          <h2 className="text-sm font-semibold">本机目录</h2>
          <p className="text-sm text-muted-foreground">只在这台开发机上出现。发布后的网站没有这个按钮，请用上面的上传。</p>
          <Button disabled={busy} onClick={() => local.mutate()}>{local.isPending ? "正在导入…" : "从本机目录导入秘鲁和精简名单"}</Button>
        </section>
      )}
      <section className="space-y-2 rounded-xl border bg-card p-4">
        <h2 className="text-sm font-semibold">已核实公开联系方式</h2>
        <p className="text-sm text-muted-foreground">
          只写入公开网页上标成「已核实」、而且能用的邮箱、电话和 WhatsApp。按公司名和国家对上已经入库的客户，不新建客户，也不覆盖手工改过的联系点。可重复点。上传名单或重启服务后也会再写一次。
        </p>
        <Button disabled={busy} onClick={() => verified.mutate()}>{verified.isPending ? "正在写入…" : "写入已核实联系方式"}</Button>
      </section>
      <section className="space-y-2 rounded-xl border bg-card p-4">
        <h2 className="text-sm font-semibold">客户去重</h2>
        <p className="text-sm text-muted-foreground">
          同一市场、同一公司名（规范化后）若因评分总表缺 RUC 用了 name: 键、完整包又用了 ruc: 键，会留下重复行。去重会保留资料更全的一条，并把联系点/提单/任务并过去。需登录；不会外发。
        </p>
        <p className="text-sm text-muted-foreground">
          当前疑似重复组 {status.data?.duplicateGroups ?? "…"}，多余行 {status.data?.duplicateExtras ?? "…"}。
        </p>
        <Button
          disabled={busy || !(status.data?.duplicateExtras)}
          onClick={() => {
            if (!window.confirm("确认合并同名客户？会删除多余行，操作写审计日志。")) return
            dedupe.mutate()
          }}
        >
          {dedupe.isPending ? "正在去重…" : "去重"}
        </Button>
      </section>
      {busy && <p className="text-sm text-muted-foreground">正在导入，请稍等。</p>}
      {message && <p className="text-sm">{message}</p>}
      {error && <p className="text-sm text-destructive">{error}</p>}
      {status.isError && !error && (
        <p className="text-sm text-destructive">{failMessage(status.error, "无法读取导入状态")}</p>
      )}
      <p className="text-xs text-muted-foreground">
        {customersOnly
          ? `已导入客户 ${status.data?.realAccounts ?? "…"} 家。`
          : `已导入 ${status.data?.realAccounts ?? "…"} 家，演示 ${status.data?.sampleAccounts ?? "…"} 家。当前查看：${origin === "real" ? "已导入" : "演示"}。`}
      </p>
      <div className="flex gap-3 text-sm">
        {[...grouped.entries()].map(([k, n]) => <span key={k} className="rounded-full bg-card px-3 py-1 ring-1 ring-foreground/10">{SEV[k] ?? k} {n}</span>)}
      </div>
      <ul className="space-y-2">
        {report.data?.issues.map((issue) => (
          <li key={issue.id} className="rounded-lg border bg-card px-3 py-2 text-sm">
            <span className="mr-2 text-xs text-muted-foreground">{SEV[issue.severity]}</span>
            {issue.detail}
          </li>
        ))}
      </ul>
      {report.data?.issues.length === 0 && <p className="text-sm text-muted-foreground">这一侧还没有导入记录。</p>}
    </div>
  )
}
