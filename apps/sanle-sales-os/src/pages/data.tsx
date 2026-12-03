import { useQuery } from "@tanstack/react-query"
import { api } from "@/lib/api"
import { useOrigin } from "@/origin"

type Report = {
  runs: { id: string; adapter: string; startedAt: string; counts: Record<string, number> | null; status: string }[]
  issues: { id: string; severity: string; kind: string; detail: string }[]
}

const SEV: Record<string, string> = { high: "高", medium: "中", low: "低", info: "说明" }

export function DataPage() {
  const { origin } = useOrigin()
  const report = useQuery({ queryKey: ["quality", origin], queryFn: () => api<Report>(`/api/quality?origin=${origin}`) })
  const grouped = new Map<string, number>()
  for (const issue of report.data?.issues ?? []) grouped.set(issue.severity, (grouped.get(issue.severity) ?? 0) + 1)
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold">数据</h1>
        <p className="text-sm text-muted-foreground">真实客户文件只留在本机 data/ 目录，不进 git。换一个国家，就再跑一次导入。</p>
      </div>
      <pre className="overflow-auto rounded-xl bg-card p-4 text-xs leading-5 ring-1 ring-foreground/10">{`cd apps/sanle-sales-os
bun run import -- peru <上传目录>
bun run import -- bundle <标准包目录>`}</pre>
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
