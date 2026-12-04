export class ApiError extends Error {
  body: Record<string, unknown>
  status: number
  constructor(message: string, body: Record<string, unknown> = {}, status = 0) {
    super(message)
    this.body = body
    this.status = status
  }
}

function mapErrorMessage(status: number, data: Record<string, unknown>, raw = ""): string {
  const err = data.error
  if (typeof err === "string" && err.trim()) {
    if (err === "sign_in_required" || err === "unauthorized") return "需要重新登录后再试"
    if (/^Internal Server Error$/i.test(err.trim())) return "服务器内部出错，请稍后重试"
    return err
  }
  if (status === 401) return "需要登录后才能继续"
  if (status === 403) return "当前账号不能执行这个操作"
  if (status === 404) return "接口不存在，应用可能还没重新发布"
  if (status === 413) return "文件太大，服务器拒绝了上传"
  if (status === 502 || status === 504) return "网关超时或中断，请拆小文件后重试"
  const snippet = raw.trim().slice(0, 200)
  if (/Internal Server Error/i.test(snippet) || /<title>\s*Internal Server Error/i.test(snippet)) {
    return "服务器内部出错，请稍后重试"
  }
  if (/^<!doctype html|<html/i.test(snippet)) {
    return status ? `服务器返回了网页而不是接口数据 (${status})` : "服务器返回了网页而不是接口数据"
  }
  if (status >= 500) return "服务器内部出错，请稍后重试"
  return status ? `请求失败 (${status})` : "请求失败"
}

async function readJson(res: Response): Promise<Record<string, unknown>> {
  const text = await res.text()
  if (!text) return {}
  try {
    return JSON.parse(text) as Record<string, unknown>
  } catch {
    throw new ApiError(mapErrorMessage(res.status, {}, text), { raw: text.slice(0, 240) }, res.status)
  }
}

export async function upload<T>(path: string, body: FormData): Promise<T> {
  let res: Response
  try {
    res = await fetch(path, { method: "POST", body, credentials: "include" })
  } catch {
    throw new ApiError("网络中断，上传没完成。请确认已登录后重试")
  }
  const data = await readJson(res)
  if (!res.ok) throw new ApiError(mapErrorMessage(res.status, data), data, res.status)
  return data as T
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response
  try {
    res = await fetch(path, {
      ...init,
      credentials: "include",
      headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
    })
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") throw err
    if (err instanceof Error && err.name === "TimeoutError") throw new ApiError("读取超时，请稍后重试")
    throw new ApiError("网络中断，请确认已登录后重试")
  }
  const data = await readJson(res)
  if (!res.ok) throw new ApiError(mapErrorMessage(res.status, data), data, res.status)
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
