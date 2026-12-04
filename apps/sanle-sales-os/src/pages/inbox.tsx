import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import { Link } from "react-router"
import { Button } from "@/components/ui/button"
import { inputCls } from "@/components/bits"
import { api } from "@/lib/api"
import { useOrigin } from "@/origin"

type Opp = {
  id: string
  accountId: string | null
  accountName: string
  source: string
  title: string
  stage: string
  ownerId: string | null
  nextAction: string
  slaDue: string | null
  verdict: string
  hits: string[]
  slaState: string
}
type Msg = { id: string; opportunityId: string | null; channel: string; peer: string; subject: string; body: string; occurredAt: string; hits: string[] }
type Conn = { provider: string; label: string; configured: boolean; mode: string }
type Inbox = {
  today: string
  connections: { polling: boolean; email: Conn[]; whatsapp: { configured: boolean; verifyTokenSet: boolean; mode: string } }
  opportunities: Opp[]
  messages: Msg[]
}

const STAGES = ["新询盘", "待判断", "跟进中", "已转商机", "搁置", "不是询盘"]
const SOURCE: Record<string, string> = { email: "邮件", whatsapp: "WhatsApp", manual: "手工" }
const SLA: Record<string, string> = { overdue: "逾期", today: "今天", later: "未到期", none: "不计时" }

export function InboxPage() {
  const { origin } = useOrigin()
  const qc = useQueryClient()
  const inbox = useQuery({ queryKey: ["inbox", origin], queryFn: () => api<Inbox>(`/api/inbox?origin=${origin}`) })
  const [id, setId] = useState<string | null>(null)
  const [peer, setPeer] = useState("")
  const [text, setText] = useState("")
  const [channel, setChannel] = useState<"email" | "whatsapp">("whatsapp")
  const [title, setTitle] = useState("")
  const selected = inbox.data?.opportunities.find((row) => row.id === id) ?? inbox.data?.opportunities[0]
  const thread = inbox.data?.messages.filter((row) => row.opportunityId === selected?.id) ?? []
  const loose = inbox.data?.messages.filter((row) => !row.opportunityId) ?? []
  const refresh = () => qc.invalidateQueries({ queryKey: ["inbox", origin] })
  const paste = useMutation({
    mutationFn: () => api(`/api/inbox/paste`, { method: "POST", body: JSON.stringify({ channel, peer, body: text, subject: channel === "email" ? text.slice(0, 60) : "", origin }) }),
    onSuccess: () => { setText(""); setPeer(""); refresh() },
  })
  const manual = useMutation({
    mutationFn: () => api(`/api/inbox/manual`, { method: "POST", body: JSON.stringify({ title, note: text, origin }) }),
    onSuccess: () => { setTitle(""); setText(""); refresh() },
  })
  const save = useMutation({
    mutationFn: (patch: Record<string, string>) => api(`/api/opportunities/${selected?.id}`, { method: "PATCH", body: JSON.stringify(patch) }),
    onSuccess: refresh,
  })
  const data = inbox.data
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold">询盘</h1>
        <p className="text-sm text-muted-foreground">进来的邮件和 WhatsApp 先记在这里。规则命中只标「待核实」。不会自动回复。</p>
      </div>
      {data && (
        <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
          {data.connections.email.map((item) => (
            <article key={item.provider} className="rounded-xl border bg-card p-3">
              <div className="text-sm font-medium">{item.label}</div>
              <p className="mt-1 text-xs text-muted-foreground">{item.mode === "sample" ? "密钥未配置，下面是演示线程。" : item.mode === "placeholder" ? "占位。还没接线上拉取。" : "密钥已设置。正式拉取还没接上，不会假装在监控。"}</p>
            </article>
          ))}
          <article className="rounded-xl border bg-card p-3">
            <div className="text-sm font-medium">WhatsApp 企业号</div>
            <p className="mt-1 text-xs text-muted-foreground">{data.connections.whatsapp.mode === "sample" ? "密钥未配置。可以粘贴对话，或打本地回调桩。不会发出去。" : "密钥已设置。回调还不会主动拉历史，也不会代发。"}</p>
          </article>
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,320px)_minmax(0,1fr)]">
        <div className="order-2 space-y-2 lg:order-1">
          {data?.opportunities.map((row) => (
            <button key={row.id} onClick={() => setId(row.id)} className={`w-full rounded-xl border bg-card p-3 text-left ${selected?.id === row.id ? "ring-2 ring-primary" : ""}`}>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="rounded-full bg-muted px-2 py-0.5">{SOURCE[row.source] ?? row.source}</span>
                <span className={row.slaState === "overdue" ? "text-rose-600" : "text-muted-foreground"}>{SLA[row.slaState] ?? row.slaState}{row.slaDue ? ` · ${row.slaDue}` : ""}</span>
              </div>
              <div className="mt-2 break-words text-sm font-medium">{row.accountName || "未关联客户"}</div>
              <div className="break-words text-xs text-muted-foreground">{row.title}</div>
            </button>
          ))}
          {data?.opportunities.length === 0 && <p className="text-sm text-muted-foreground">这个数据集里还没有询盘。演示数据在「演示」开关下。</p>}
        </div>
        <div className="order-1 min-w-0 space-y-3 lg:order-2">
          {selected && (
            <section className="rounded-xl border bg-card p-4">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="break-words text-base font-medium">{selected.title}</h2>
                <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-900">{selected.verdict}</span>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">命中：{selected.hits.join("、") || "无"} · 负责人 {selected.ownerId ? "Gavin" : "未分配"}</p>
              {selected.accountId && <Link className="mt-2 inline-block text-sm text-primary underline" to={`/accounts/${selected.accountId}`}>{selected.accountName || "客户档案"}</Link>}
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                <label className="text-xs text-muted-foreground">阶段
                  <select className={`${inputCls} mt-1`} value={selected.stage} onChange={(e) => save.mutate({ stage: e.target.value })}>
                    {STAGES.map((stage) => <option key={stage}>{stage}</option>)}
                  </select>
                </label>
                <label className="text-xs text-muted-foreground">下一步
                  <input className={`${inputCls} mt-1`} defaultValue={selected.nextAction} key={selected.nextAction} onBlur={(e) => { if (e.target.value !== selected.nextAction) save.mutate({ nextAction: e.target.value }) }} />
                </label>
              </div>
              <ol className="mt-4 space-y-3 border-l pl-3">
                {thread.map((msg) => (
                  <li key={msg.id}>
                    <div className="text-xs text-muted-foreground">{msg.occurredAt.slice(0, 16).replace("T", " ")} · {SOURCE[msg.channel] ?? msg.channel} · {msg.peer}</div>
                    {msg.subject && <div className="text-sm font-medium">{msg.subject}</div>}
                    <p className="whitespace-pre-wrap break-words text-sm">{msg.body}</p>
                  </li>
                ))}
              </ol>
            </section>
          )}
          {loose.length > 0 && (
            <section className="rounded-xl border bg-card p-4">
              <h2 className="text-sm font-medium">没有当成询盘</h2>
              <ul className="mt-2 space-y-2">
                {loose.map((msg) => (
                  <li key={msg.id} className="text-sm">
                    <span className="text-xs text-muted-foreground">{SOURCE[msg.channel]} · {msg.peer} · </span>{msg.body}
                  </li>
                ))}
              </ul>
            </section>
          )}
          <section className="rounded-xl border bg-card p-4">
            <h2 className="text-sm font-medium">粘贴一段对话</h2>
            <p className="mt-1 text-xs text-muted-foreground">本地导入。WhatsApp 回调桩是 POST /api/inbound/whatsapp，只入库，不回复。</p>
            <div className="mt-3 grid gap-2">
              <select className={inputCls} value={channel} onChange={(e) => setChannel(e.target.value as "email" | "whatsapp")}>
                <option value="whatsapp">WhatsApp</option>
                <option value="email">邮件</option>
              </select>
              <input className={inputCls} placeholder={channel === "email" ? "对方邮箱" : "对方称呼"} value={peer} onChange={(e) => setPeer(e.target.value)} />
              <textarea className="min-h-24 w-full rounded-lg border p-2 text-base sm:text-sm" placeholder="贴上对方原话" value={text} onChange={(e) => setText(e.target.value)} />
              <div className="flex flex-col gap-2 sm:flex-row">
                <Button disabled={!peer || !text || paste.isPending} onClick={() => paste.mutate()}>按规则判断并入库</Button>
                <Button variant="outline" disabled={!title || manual.isPending} onClick={() => manual.mutate()}>记成手工询盘</Button>
              </div>
              <input className={inputCls} placeholder="手工询盘标题" value={title} onChange={(e) => setTitle(e.target.value)} />
            </div>
          </section>
        </div>
      </div>
    </div>
  )
}
