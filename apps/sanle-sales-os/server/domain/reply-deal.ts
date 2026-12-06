export function replyDealMarker(taskId: string): string {
  return `待回复任务 ${taskId}`
}

export function orderRequirements(input: { spec?: string; quantity?: string; use?: string; port?: string }):
  | { ok: true; spec: string; quantity: string; use: string; port: string }
  | { ok: false; missing: string[] } {
  const spec = (input.spec ?? "").trim().slice(0, 500)
  const quantity = (input.quantity ?? "").trim().slice(0, 500)
  const use = (input.use ?? "").trim().slice(0, 500)
  const port = (input.port ?? "").trim().slice(0, 500)
  const missing = (
    [
      ["规格", spec],
      ["数量", quantity],
      ["用途", use],
      ["港口", port],
    ] as const
  )
    .filter(([, value]) => !value)
    .map(([label]) => label)
  if (missing.length) return { ok: false, missing }
  return { ok: true, spec, quantity, use, port }
}
