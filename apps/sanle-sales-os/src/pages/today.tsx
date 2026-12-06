import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import { Link } from "react-router"
import { Stat, Tier } from "@/components/bits"
import { ApiError, api } from "@/lib/api"
import { useOrigin } from "@/origin"
import { Button } from "@/components/ui/button"

type Task = {
  id: string
  type: string
  title: string
  accountId: string
  accountName: string
  tier: string
  channel: string
  dueDate: string
  status: string
  subject: string | null
  body: string | null
  label: string | null
  bucket: string
  checklist: Record<string, boolean> | null
  lint: { level: string; message: string }[] | null
  contactPointId: string | null
  confidence: string | null
  channelReason: string
  hookTitle: string | null
  hookConfidence: string | null
  hookEvidence: string | null
  priceClear: boolean
  noReply: boolean
  inquiryDealId: string | null
}

type Today = { today: string; counts: Record<string, number>; items: Task[] }
type Dash = { totals: { accounts: number; unassigned: number; stockPending: number; noContact: number }; tiers: { name: string; value: number }[]; stages: { name: string; value: number }[] }

const CONF: Record<string, string> = { verified: "已核实", probable: "较可能", unverified: "未核实" }

const STATUS: Record<string, string> = {
  pending_approval: "待审批",
  approved: "已批准",
  copied: "已复制",
  open: "待处理",
  sent: "已手工发出",
}

export function TodayPage() {
  const { origin } = useOrigin()
  const qc = useQueryClient()
  const today = useQuery({ queryKey: ["today", origin], queryFn: () => api<Today>(`/api/today?origin=${origin}`) })
  const dash = useQuery({ queryKey: ["dash", origin], queryFn: () => api<Dash>(`/api/dashboard?origin=${origin}`) })
  const [id, setId] = useState<string | null>(null)
  const task = today.data?.items.find((t) => t.id === id) ?? today.data?.items[0]
  const counts = today.data?.counts

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold">今日工作</h1>
        <p className="text-sm text-muted-foreground">{today.data?.today} · 逾期排在前面。批准之前，复制和邮件草稿都打不开。</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="逾期" value={counts?.overdue ?? "—"} hint="超过到期日还没处理" />
        <Stat label="今天到期" value={counts?.today ?? "—"} />
        <Stat label="待审批" value={counts?.pending ?? "—"} hint="不过闸门就不能发出" />
        <Stat label="待回复" value={counts?.reply ?? "—"} hint="回复后节奏已停" />
      </div>
      {dash.data && (
        <div className="flex flex-wrap gap-2 text-xs">
          {dash.data.tiers.map((t) => (
            <span key={t.name} className="rounded-full bg-card px-3 py-1 ring-1 ring-foreground/10">{t.name === "X" ? "隔离" : `${t.name} 类`} {t.value}</span>
          ))}
          <span className="rounded-full bg-card px-3 py-1 ring-1 ring-foreground/10">未分配 {dash.data.totals.unassigned}</span>
          <span className="rounded-full bg-card px-3 py-1 ring-1 ring-foreground/10">查重待做 {dash.data.totals.stockPending}</span>
          <span className="rounded-full bg-card px-3 py-1 ring-1 ring-foreground/10">缺联系人 {dash.data.totals.noContact}</span>
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-[320px_1fr]">
        <div className="order-2 space-y-2 lg:order-1">
          {today.data?.items.length === 0 && <p className="text-sm text-muted-foreground">这个数据集里今天没有待办。</p>}
          {today.data?.items.map((item) => (
            <button key={item.id} onClick={() => setId(item.id)} className={`w-full rounded-xl border bg-card p-3 text-left ${task?.id === item.id ? "ring-2 ring-primary" : ""}`}>
              <div className="flex items-center gap-2">
                <Tier tier={item.tier} />
                <span className={`text-xs ${item.bucket === "overdue" ? "text-rose-600" : "text-muted-foreground"}`}>{item.bucket === "overdue" ? "逾期" : item.bucket === "later" ? "稍后" : "今天"} · {item.dueDate}</span>
              </div>
              <div className="mt-2 text-sm font-medium">{item.accountName}</div>
              <div className="text-xs text-muted-foreground">{item.title} · {STATUS[item.status] ?? item.status}</div>
            </button>
          ))}
        </div>
        {task && <div className="order-1 min-w-0 lg:order-2"><TaskPane key={task.id} task={task} onChanged={() => qc.invalidateQueries({ queryKey: ["today", origin] })} /></div>}
      </div>
    </div>
  )
}

function InstructionBox(props: { value: string; onChange: (value: string) => void; onSubmit: () => void; pending: boolean }) {
  return (
    <div className="rounded-lg border p-3">
      <label className="block text-xs text-muted-foreground">按指令改这一封
        <textarea
          className="mt-1 min-h-20 w-full rounded-lg border bg-background p-2 text-base leading-6 sm:text-sm"
          value={props.value}
          onChange={(e) => props.onChange(e.target.value)}
          placeholder="写你要改的一点。空着不能提交。例如：先问墙板还是地板，不要写价格。"
        />
      </label>
      <Button className="mt-2" type="button" disabled={!props.value.trim() || props.pending} onClick={props.onSubmit}>按指令改这一封</Button>
      <p className="mt-2 text-xs text-muted-foreground">只替换上面的正文。不会自动发送。没有模型密钥时，指令记在草稿里，不改写句子，也不写入价格、FOB 或交期。</p>
    </div>
  )
}

function TaskPane({ task, onChanged }: { task: Task; onChanged: () => void }) {
  const [subject, setSubject] = useState(task.subject ?? "")
  const [body, setBody] = useState(task.body ?? "")
  const [checklist, setChecklist] = useState(task.checklist ?? {})
  const [note, setNote] = useState("")
  const [instruction, setInstruction] = useState("")
  const [mailto, setMailto] = useState<string | null>(null)
  const [blockers, setBlockers] = useState<string[]>([])
  return <PaneInner task={task} subject={subject} body={body} checklist={checklist} setSubject={setSubject} setBody={setBody} setChecklist={setChecklist} note={note} setNote={setNote} instruction={instruction} setInstruction={setInstruction} mailto={mailto} setMailto={setMailto} blockers={blockers} setBlockers={setBlockers} onChanged={onChanged} />
}

function PaneInner(props: {
  task: Task
  subject: string
  body: string
  checklist: Record<string, boolean>
  setSubject: (s: string) => void
  setBody: (s: string) => void
  setChecklist: (c: Record<string, boolean>) => void
  note: string
  setNote: (s: string) => void
  instruction: string
  setInstruction: (s: string) => void
  mailto: string | null
  setMailto: (s: string | null) => void
  blockers: string[]
  setBlockers: (b: string[]) => void
  onChanged: () => void
}) {
  const { task } = props
  const [spec, setSpec] = useState("")
  const [quantity, setQuantity] = useState("")
  const [purpose, setPurpose] = useState("")
  const [port, setPort] = useState("")
  const [dealId, setDealId] = useState<string | null>(task.inquiryDealId ?? null)
  const requirementsReady = Boolean(spec.trim() && quantity.trim() && purpose.trim() && port.trim())
  const save = useMutation({
    mutationFn: () => api(`/api/tasks/${task.id}`, { method: "PATCH", body: JSON.stringify({ subject: props.subject, body: props.body, checklist: props.checklist }) }),
    onSuccess: () => { props.setNote("已保存"); props.onChanged() },
  })
  const act = useMutation({
    mutationFn: async (action: { path: string; payload?: unknown }) => {
      props.setBlockers([])
      if (task.type === "outreach") {
        await api(`/api/tasks/${task.id}`, { method: "PATCH", body: JSON.stringify({ subject: props.subject, body: props.body, checklist: props.checklist }) })
      }
      return api<{ mailto?: string; subject?: string; body?: string; warnings?: string[] }>(action.path, { method: "POST", body: JSON.stringify(action.payload ?? {}) })
    },
    onSuccess: async (data, path) => {
      props.setNote(data.warnings?.join(" ") || "完成")
      if (path.path.endsWith("copy")) {
        const text = `${data.subject ? data.subject + "\n\n" : ""}${data.body ?? ""}`
        await navigator.clipboard.writeText(text).catch(() => {})
        props.setMailto(data.mailto ?? null)
        props.setNote("已复制到剪贴板。不会自动打开邮箱。")
      }
      props.onChanged()
    },
    onError: (err) => {
      if (err instanceof ApiError) {
        props.setBlockers((err.body.blockers as string[]) ?? [err.message])
        props.setNote(err.message)
      }
    },
  })
  const rewrite = useMutation({
    mutationFn: () => api<{ subject: string | null; body: string | null; notice: string }>(`/api/tasks/${task.id}/rewrite`, {
      method: "POST",
      body: JSON.stringify({ instruction: props.instruction }),
    }),
    onSuccess: (data) => {
      props.setSubject(data.subject ?? "")
      props.setBody(data.body ?? "")
      props.setNote(data.notice)
      props.onChanged()
    },
    onError: (err) => props.setNote(err instanceof ApiError ? err.message : "没有改成"),
  })
  const makeDeal = useMutation({
    mutationFn: () => api<{ deal: { id: string }; created: boolean }>(`/api/tasks/${task.id}/inquiry-deal`, {
      method: "POST",
      body: JSON.stringify({ spec, quantity, use: purpose, port }),
    }),
    onSuccess: (data) => {
      setDealId(data.deal.id)
      props.setNote(data.created ? "已建成一张询盘确认商机。回复仍留在今日。" : "这张待回复已经有一张询盘确认商机。")
      props.onChanged()
    },
    onError: (err) => props.setNote(err instanceof ApiError ? err.message : "没有建成"),
  })

  return (
    <section className="rounded-xl border bg-card p-4">
      <div className="flex flex-wrap items-center gap-2">
        <Tier tier={task.tier} />
        <span className="text-sm font-medium">{task.accountName}</span>
        <Link className="text-xs text-primary underline" to={`/accounts/${task.accountId}`}>客户档案</Link>
        <span className="ml-auto text-xs text-muted-foreground">{STATUS[task.status] ?? task.status}</span>
      </div>
      {task.type === "outreach" ? (
        <div className="mt-4 space-y-3">
          {task.channel === "email" && <input className="h-8 w-full rounded-lg border px-2 text-sm" value={props.subject} onChange={(e) => props.setSubject(e.target.value)} />}
          <textarea className="max-h-[55vh] min-h-56 w-full overflow-y-auto rounded-lg border p-3 text-base leading-6 sm:text-sm" value={props.body} onChange={(e) => props.setBody(e.target.value)} />
          {task.label === "S1" && (
            <InstructionBox value={props.instruction} onChange={props.setInstruction} pending={rewrite.isPending} onSubmit={() => rewrite.mutate()} />
          )}
          <div className="rounded-lg bg-muted p-3 text-sm">
            <div className="font-medium">发出前检查清单</div>
            <ul className="mt-2 space-y-1">
              <li>联系点：{CONF[task.confidence ?? ""] ?? "没有联系点"}。只有已核实或较可能才能批准。</li>
              <li>渠道：{task.channelReason}</li>
              <li>钩子：{task.hookTitle ? `内部钩子是「${task.hookTitle}」（${task.hookConfidence ?? "未标"}）。信里只留一句，不提提单。` : "没有可写进信的钩子，只问一个问题。"}</li>
              {task.hookEvidence && <li>证据：{task.hookEvidence}</li>}
              <li>价格：{task.priceClear ? "规则检查没有看到价格、FOB 或交期。" : "文案里还有价格或条款，不能批准。"}</li>
              {task.noReply && <li>无回复：这一步是 S1 之后的跟进。先核对是否收到，再考虑下一封。逾期会留在队列里。</li>}
            </ul>
            <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
              <label className="flex items-center gap-2"><input type="checkbox" checked={!!props.checklist.hook} onChange={(e) => props.setChecklist({ ...props.checklist, hook: e.target.checked })} />只用了一个钩子</label>
              <label className="flex items-center gap-2"><input type="checkbox" checked={!!props.checklist.question} onChange={(e) => props.setChecklist({ ...props.checklist, question: e.target.checked })} />只有一个明确问题</label>
              <label className="flex items-center gap-2"><input type="checkbox" checked={!!props.checklist.address} onChange={(e) => props.setChecklist({ ...props.checklist, address: e.target.checked })} />已复核收件人</label>
              <label className="flex items-center gap-2"><input type="checkbox" checked={!!props.checklist.kb} onChange={(e) => props.setChecklist({ ...props.checklist, kb: e.target.checked })} />知识版本已确认</label>
            </div>
          </div>
          {(task.lint ?? []).length > 0 && (
            <ul className="space-y-1 text-xs">
              {task.lint!.map((item, i) => (
                <li key={i} className={item.level === "error" ? "text-rose-600" : "text-amber-700"}>{item.level === "error" ? "阻断" : "提醒"} · {item.message}</li>
              ))}
            </ul>
          )}
        </div>
      ) : task.type === "reply" ? (
        <div className="mt-4 space-y-3">
          <p className="text-sm text-muted-foreground">客户已回复。先回规格、数量、用途和港口，先不要报价。四项写齐后点一次，才会在商机看板出现「询盘确认」。登记回复本身不会建商机。</p>
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="text-xs text-muted-foreground">规格
              <input className="mt-1 h-8 w-full rounded-lg border px-2 text-sm" value={spec} onChange={(e) => setSpec(e.target.value)} />
            </label>
            <label className="text-xs text-muted-foreground">数量
              <input className="mt-1 h-8 w-full rounded-lg border px-2 text-sm" value={quantity} onChange={(e) => setQuantity(e.target.value)} />
            </label>
            <label className="text-xs text-muted-foreground">用途
              <input className="mt-1 h-8 w-full rounded-lg border px-2 text-sm" value={purpose} onChange={(e) => setPurpose(e.target.value)} />
            </label>
            <label className="text-xs text-muted-foreground">港口
              <input className="mt-1 h-8 w-full rounded-lg border px-2 text-sm" value={port} onChange={(e) => setPort(e.target.value)} />
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" disabled={!requirementsReady || !!dealId || makeDeal.isPending} onClick={() => makeDeal.mutate()}>{dealId ? "已建成商机" : "建成商机"}</Button>
            {dealId && <Link className="text-sm text-primary underline" to="/pipeline">去商机看板</Link>}
          </div>
          <textarea className="max-h-[55vh] min-h-40 w-full overflow-y-auto rounded-lg border p-3 text-base leading-6 sm:text-sm" value={props.body} onChange={(e) => props.setBody(e.target.value)} placeholder="回信正文。按指令改这一封会替换这里。" />
          <InstructionBox value={props.instruction} onChange={props.setInstruction} pending={rewrite.isPending} onSubmit={() => rewrite.mutate()} />
        </div>
      ) : (
        <p className="mt-4 text-sm text-muted-foreground">{task.type === "channel_check" ? task.body : "还没有可用联系人。补上之后再生成开发信。"}</p>
      )}
      {props.blockers.length > 0 && (
        <ul className="mt-3 space-y-1 rounded-lg bg-rose-50 p-3 text-sm text-rose-700">
          {props.blockers.map((b) => <li key={b}>{b}</li>)}
        </ul>
      )}
      <div className="mt-4 flex flex-wrap gap-2">
        <Button variant="outline" onClick={() => save.mutate()}>保存修改</Button>
        {task.type === "outreach" && <Button onClick={() => act.mutate({ path: `/api/tasks/${task.id}/approve`, payload: { overrideUnverified: false } })}>批准</Button>}
        {task.type === "outreach" && <Button variant="secondary" disabled={task.status !== "approved" && task.status !== "copied"} onClick={() => act.mutate({ path: `/api/tasks/${task.id}/copy` })}>复制 / 打开草稿</Button>}
        {task.type === "outreach" && <Button variant="secondary" disabled={task.status !== "approved" && task.status !== "copied"} onClick={() => act.mutate({ path: `/api/tasks/${task.id}/sent` })}>登记为已手工发出</Button>}
        {task.type === "outreach" && <Button variant="outline" onClick={() => act.mutate({ path: `/api/tasks/${task.id}/stop`, payload: { type: "reply" } })}>登记回复</Button>}
        {task.type === "outreach" && <Button variant="outline" onClick={() => act.mutate({ path: `/api/tasks/${task.id}/stop`, payload: { type: "unsubscribe" } })}>退订</Button>}
        {task.type === "outreach" && <Button variant="outline" onClick={() => act.mutate({ path: `/api/tasks/${task.id}/stop`, payload: { type: "bounce" } })}>硬退信</Button>}
        {task.type !== "outreach" && <Button onClick={() => act.mutate({ path: `/api/tasks/${task.id}/done` })}>完成</Button>}
      </div>
      {props.note && <p className="mt-3 text-xs text-muted-foreground">{props.note}</p>}
      {props.mailto && <a className="mt-2 block text-sm text-primary underline" href={props.mailto}>用邮件客户端打开这份草稿</a>}
      <p className="mt-3 text-xs text-muted-foreground">「登记为已手工发出」只是记账。系统没有邮箱，也不会发 WhatsApp。</p>
    </section>
  )
}
