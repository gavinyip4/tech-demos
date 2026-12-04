export class ApiError extends Error {
  body: Record<string, unknown>
  constructor(message: string, body: Record<string, unknown>) {
    super(message)
    this.body = body
  }
}

export async function upload<T>(path: string, body: FormData): Promise<T> {
  const res = await fetch(path, { method: "POST", body })
  const text = await res.text()
  const data = text ? JSON.parse(text) : {}
  if (!res.ok) throw new ApiError(data.error || "请求失败", data)
  return data as T
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
  })
  const text = await res.text()
  const data = text ? JSON.parse(text) : {}
  if (!res.ok) throw new ApiError(data.error || "请求失败", data)
  return data as T
}

export function money(n: number | null | undefined, digits = 0) {
  if (n == null || Number.isNaN(n)) return "—"
  return n.toLocaleString("zh-CN", { maximumFractionDigits: digits, minimumFractionDigits: digits })
}

export function usdWan(n: number | null | undefined) {
  if (n == null) return "—"
  if (Math.abs(n) >= 10000) return `${(n / 10000).toFixed(1)} 万美元`
  return `${money(n)} 美元`
}
