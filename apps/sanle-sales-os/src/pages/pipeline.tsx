import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Link } from "react-router"
import { DEAL_STAGES, Tier } from "@/components/bits"
import { api } from "@/lib/api"
import { useOrigin } from "@/origin"

type Deal = { id: string; title: string; stage: string; accountId: string; accountName: string; tier?: string; spec: string; incoterm: string | null; destPort: string | null; fobConfirmed: boolean }

export function PipelinePage() {
  const { origin } = useOrigin()
  const qc = useQueryClient()
  const list = useQuery({ queryKey: ["pipeline", origin], queryFn: () => api<Deal[]>(`/api/pipeline?origin=${origin}`) })
  const move = useMutation({
    mutationFn: (deal: Deal & { stage: string }) => api("/api/deals", { method: "POST", body: JSON.stringify({ id: deal.id, accountId: deal.accountId, title: deal.title, stage: deal.stage }) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["pipeline", origin] }),
  })
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold">商机看板</h1>
        <p className="text-sm text-muted-foreground">拖到下一列就会留下审计。FOB 没确认时，卡片上会标出来。</p>
      </div>
      <div className="flex gap-3 overflow-x-auto pb-2">
        {DEAL_STAGES.map((stage) => (
          <div key={stage} className="w-64 shrink-0 rounded-xl bg-muted/60 p-2" onDragOver={(e) => e.preventDefault()} onDrop={(e) => {
            const raw = e.dataTransfer.getData("application/json")
            if (!raw) return
            const deal = JSON.parse(raw) as Deal
            if (deal.stage !== stage) move.mutate({ ...deal, stage })
          }}>
            <div className="px-1 py-2 text-sm font-medium">{stage}<span className="ml-2 text-xs text-muted-foreground">{list.data?.filter((d) => d.stage === stage).length ?? 0}</span></div>
            <div className="space-y-2">
              {list.data?.filter((d) => d.stage === stage).map((deal) => (
                <article key={deal.id} draggable onDragStart={(e) => e.dataTransfer.setData("application/json", JSON.stringify(deal))} className="cursor-grab rounded-lg border bg-card p-3">
                  <div className="flex items-center gap-2">{deal.tier && <Tier tier={deal.tier} />}</div>
                  <Link to={`/accounts/${deal.accountId}`} className="mt-1 block text-sm font-medium">{deal.accountName}</Link>
                  <div className="text-xs text-muted-foreground">{deal.title}</div>
                  <div className="mt-2 text-xs">{deal.spec}</div>
                  <div className="mt-1 text-xs text-muted-foreground">{deal.incoterm || "条款未填"} · {deal.destPort || "港口未填"}</div>
                  {!deal.fobConfirmed && <div className="mt-2 text-xs text-amber-700">FOB 未确认，不能外发报价</div>}
                </article>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
