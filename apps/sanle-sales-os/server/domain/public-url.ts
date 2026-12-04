import { lookup } from "node:dns/promises"

const BLOCKED_HOSTS = new Set([
  "localhost",
  "localhost.localdomain",
  "metadata",
  "metadata.google.internal",
  "metadata.google.com",
])

export type UrlVerdict =
  | { ok: true; url: URL; addresses: string[] }
  | { ok: false; reason: string }

export type PinnedRequest = {
  url: URL
  headers: Record<string, string>
  tls?: { serverName: string }
}

/** 只允许 http(s) 公网地址。allowHosts 有内容时，主机名必须在这份客户官网名单里。 */
export async function assessPublicUrl(raw: string, options?: {
  allowHosts?: string[]
  lookupHost?: (host: string) => Promise<string[]>
}): Promise<UrlVerdict> {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return { ok: false, reason: "网址无法解析" }
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return { ok: false, reason: "只允许 http 或 https" }
  if (url.username || url.password) return { ok: false, reason: "网址里不能带账号" }
  const host = url.hostname.toLowerCase().replace(/\.$/, "").replace(/^\[|\]$/g, "")
  if (!host || BLOCKED_HOSTS.has(host) || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
    return { ok: false, reason: "这个主机名不能抓" }
  }
  if (/^\d+$/.test(host)) return { ok: false, reason: "不接受十进制 IP" }
  if (isBlockedAddress(host)) return { ok: false, reason: "内网或元数据地址不能抓" }
  const allow = (options?.allowHosts ?? []).map((item) => item.toLowerCase().replace(/\.$/, ""))
  if (allow.length > 0 && !allow.includes(host)) return { ok: false, reason: "不在已知客户官网里" }

  let addresses: string[]
  if (isIpLiteral(host)) {
    addresses = [host]
  } else {
    const lookupHost = options?.lookupHost ?? defaultLookup
    try {
      addresses = await lookupHost(host)
    } catch {
      return { ok: false, reason: "域名没有解析到公网地址" }
    }
  }
  if (addresses.length === 0 || addresses.some((ip) => isBlockedAddress(ip))) {
    return { ok: false, reason: "域名指向内网或元数据地址" }
  }
  return { ok: true, url, addresses }
}

/** 把已评估过的 URL 钉到当时解析出的公网 IP，避免 DNS 重绑定。HTTPS 仍带原 Host/SNI。 */
export function pinUrlToAddress(url: URL, address: string): PinnedRequest {
  const pinned = new URL(url.toString())
  const originalHost = url.hostname
  if (address.includes(":") && !address.startsWith("[")) pinned.hostname = `[${address}]`
  else pinned.hostname = address
  const headers: Record<string, string> = { Host: url.host }
  if (url.protocol === "https:") {
    return { url: pinned, headers, tls: { serverName: originalHost } }
  }
  return { url: pinned, headers }
}

export async function fetchPublicText(start: string, options: {
  allowHosts?: string[]
  lookupHost?: (host: string) => Promise<string[]>
  request: (
    url: URL,
    addresses: string[],
  ) => Promise<{ status: number; location: string | null; text: () => Promise<string> }>
}): Promise<{ ok: true; text: string; finalUrl: string } | { ok: false; reason: string }> {
  let current = start
  for (let hop = 0; hop < 3; hop++) {
    const verdict = await assessPublicUrl(current, options)
    if (!verdict.ok) return verdict
    const response = await options.request(verdict.url, verdict.addresses)
    if (response.status >= 300 && response.status < 400) {
      if (!response.location) return { ok: false, reason: "跳转没有目标" }
      current = new URL(response.location, verdict.url).toString()
      continue
    }
    if (response.status < 200 || response.status >= 300) return { ok: false, reason: `返回 ${response.status}` }
    return { ok: true, text: (await response.text()).slice(0, 8000), finalUrl: verdict.url.toString() }
  }
  return { ok: false, reason: "跳转次数过多" }
}

export function isBlockedAddress(raw: string): boolean {
  const ip = raw.toLowerCase().replace(/^\[|\]$/g, "").split("%")[0]
  if (ip.includes(":")) return isBlockedV6(ip)
  const v4 = ipv4ToInt(ip)
  if (v4 == null) return false
  return isBlockedV4(v4)
}

export function knownWebsiteHosts(websites: (string | null | undefined)[]): string[] {
  const hosts = new Set<string>()
  for (const site of websites) {
    if (!site) continue
    try {
      const url = new URL(site)
      const host = url.hostname.toLowerCase().replace(/\.$/, "")
      if ((url.protocol === "http:" || url.protocol === "https:") && host && !isBlockedAddress(host) && !BLOCKED_HOSTS.has(host)) hosts.add(host)
    } catch {
      /* skip */
    }
  }
  return [...hosts]
}

async function defaultLookup(host: string): Promise<string[]> {
  const rows = await lookup(host, { all: true, verbatim: true })
  return rows.map((row) => row.address)
}

function isIpLiteral(host: string): boolean {
  return ipv4ToInt(host) != null || host.includes(":")
}

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split(".")
  if (parts.length !== 4) return null
  let value = 0
  for (const part of parts) {
    if (!/^[0-9]{1,3}$/.test(part)) return null
    const n = Number(part)
    if (n > 255) return null
    value = (value << 8) + n
  }
  return value >>> 0
}

function isBlockedV4(n: number): boolean {
  const a = n >>> 24
  const b = (n >>> 16) & 255
  if (a === 0 || a === 10 || a === 127) return true
  if (a === 169 && b === 254) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  if (a === 192 && b === 168) return true
  if (a === 100 && b >= 64 && b <= 127) return true
  if (a >= 224) return true
  return false
}

function isBlockedV6(ip: string): boolean {
  if (ip === "::1" || ip === "::") return true
  if (ip.startsWith("::ffff:")) {
    const mapped = ip.slice("::ffff:".length)
    const v4 = ipv4ToInt(mapped)
    if (v4 != null) return isBlockedV4(v4)
    return true
  }
  const first = Number.parseInt(ip.split(":")[0] || "0", 16)
  if (Number.isNaN(first)) return true
  if (first >= 0xfe80 && first <= 0xfebf) return true
  if (first >= 0xfc00 && first <= 0xfdff) return true
  if (first >= 0xff00) return true
  return false
}
