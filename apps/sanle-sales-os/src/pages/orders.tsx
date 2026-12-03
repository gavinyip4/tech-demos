import { useQuery } from "@tanstack/react-query"
import { Link, useParams } from "react-router"
import { api } from "@/lib/api"
import { useOrigin } from "@/origin"

type Issue = { level: string; message: string }
type Row = { order: { id: string; piNo: string; status: string; accountId: string; incoterm: string | null; paymentTerms: string | null }; issues: Issue[]; accountName?: string }
type Detail = Row & { audit: { id: string; ts: string; action: string; actor: string; before: unknown; after: unknown }[] }

export function OrdersPage() {
  const { origin } = useOrigin()
  const { id } = useParams()
  const list = useQuery({ queryKey: ["orders", origin], queryFn: () => api<Row[]>(`/api/orders?origin=${origin}`) })
  const one = useQuery({ queryKey: ["order", id], queryFn: () => api<Detail>(`/api/orders/${id}`), enabled: !!id })
  if (id && one.data) return <OrderDetail row={one.data} />
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold">订单 / PI</h1>
        <p className="text-sm text-muted-foreground">数量对不上柜子、缺港口、没确认就写单价，都会亮出来。每次修改都有记录。</p>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        {list.data?.map((row) => {
          const errors = row.issues.filter((i) => i.level === "error").length
          return (
            <Link key={row.order.id} to={`/orders/${row.order.id}`} className="rounded-xl border bg-card p-4">
              <div className="flex items-center justify-between">
                <div className="font-medium">{row.order.piNo || "未编号"}</div>
                <span className={`text-xs ${errors ? "text-rose-600" : "text-emerald-700"}`}>{errors ? `${errors} 个错误` : "没有硬错误"}</span>
              </div>
              <div className="mt-1 text-sm text-muted-foreground">{row.accountName}</div>
              <div className="mt-2 text-xs">{row.order.incoterm || "条款空"} · {row.order.paymentTerms || "付款空"}</div>
            </Link>
          )
        })}
      </div>
      {list.data?.length === 0 && <p className="text-sm text-muted-foreground">还没有订单。</p>}
    </div>
  )
}

function OrderDetail({ row }: { row: Detail }) {
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <section className="rounded-xl border bg-card p-4">
        <h1 className="text-lg font-semibold">{row.order.piNo}</h1>
        <ul className="mt-3 space-y-2">
          {row.issues.map((issue, i) => (
            <li key={i} className={`rounded-lg px-3 py-2 text-sm ${issue.level === "error" ? "bg-rose-50 text-rose-700" : "bg-amber-50 text-amber-800"}`}>{issue.level === "error" ? "要改" : "看一下"} · {issue.message}</li>
          ))}
        </ul>
      </section>
      <section className="rounded-xl border bg-card p-4">
        <h2 className="text-sm font-medium">改动记录</h2>
        <ol className="mt-3 space-y-3">
          {row.audit.map((item) => (
            <li key={item.id} className="text-sm">
              <div className="text-xs text-muted-foreground">{item.ts.slice(0, 16).replace("T", " ")} · {item.actor} · {item.action}</div>
              <pre className="mt-1 overflow-auto rounded bg-muted p-2 text-xs">{JSON.stringify(item.after, null, 2)}</pre>
            </li>
          ))}
        </ol>
      </section>
    </div>
  )
}
