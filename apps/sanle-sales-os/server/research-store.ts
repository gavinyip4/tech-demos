import { and, eq } from "drizzle-orm"
import { HttpError } from "./actions"
import type { Db } from "./db/client"
import { todayStr } from "./domain/dates"
import { fetchPublicText, knownWebsiteHosts, pinUrlToAddress } from "./domain/public-url"
import { countryNotes, missingSocial, type ResearchSeed } from "./domain/research"
import { accounts, researchItems } from "./db/schema"

export function saveResearch(db: Db, account: { id: string; marketCode: string; dataOrigin: "real" | "sample" }, items: ResearchSeed[]) {
  for (const item of items) {
    const existing = db.select().from(researchItems).where(and(eq(researchItems.accountId, account.id), eq(researchItems.importKey, item.importKey))).get()
    const row = {
      title: item.title,
      summary: item.summary,
      impact: item.impact,
      confidence: item.confidence,
      sourceLabel: item.sourceLabel,
      sourceUrl: item.sourceUrl,
      observedAt: item.observedAt,
      status: item.status,
    }
    if (existing) {
      db.update(researchItems).set(row).where(eq(researchItems.id, existing.id)).run()
    } else {
      db.insert(researchItems).values({ ...row, accountId: account.id, marketCode: account.marketCode, kind: item.kind, dataOrigin: account.dataOrigin, importKey: item.importKey }).run()
    }
  }
}

export function baseResearch(marketCode: string, today = todayStr()): ResearchSeed[] {
  return [...countryNotes(marketCode, today), ...missingSocial(today)]
}

/** 只打开客户自己的官网。社媒没有登录，打不开就记未找到。 */
export async function refreshResearch(db: Db, accountId: string) {
  const account = db.select().from(accounts).where(eq(accounts.id, accountId)).get()
  if (!account) throw new HttpError("找不到客户", 404)
  const today = todayStr()
  const items = baseResearch(account.marketCode, today)
  const site = account.website
  if (!site) {
    items.push(siteCard(today, "missing", "未找到官网地址，所以没有去抓页面。", null))
  } else if (/example\.(com|net)/i.test(site)) {
    items.push(siteCard(today, "found", "这是演示站，刷新时不访问外网。", site))
  } else {
    const allowHosts = knownWebsiteHosts(db.select().from(accounts).all().map((row) => row.website))
    items.push(await readSite(site, today, allowHosts))
  }
  saveResearch(db, account, items)
  return db.select().from(researchItems).where(eq(researchItems.accountId, accountId)).all()
}

function siteCard(today: string, status: "found" | "missing", summary: string, url: string | null): ResearchSeed {
  return {
    importKey: "social:website",
    kind: "social",
    title: "官网",
    summary,
    impact: null,
    confidence: status === "found" ? "参考" : "存疑",
    sourceLabel: url ? "客户档案里的网址" : "客户档案没有网址",
    sourceUrl: url,
    observedAt: today,
    status,
  }
}

async function readSite(url: string, today: string, allowHosts: string[]): Promise<ResearchSeed> {
  try {
    const result = await fetchPublicText(url, {
      allowHosts,
      request: async (target, addresses) => {
        const pinned = pinUrlToAddress(target, addresses[0]!)
        const response = await fetch(pinned.url, {
          signal: AbortSignal.timeout(5000),
          redirect: "manual",
          headers: pinned.headers,
          ...(pinned.tls ? { tls: pinned.tls } : {}),
        })
        return { status: response.status, location: response.headers.get("location"), text: () => response.text() }
      },
    })
    if (!result.ok) return siteCard(today, "missing", `未抓取：${result.reason}。`, url)
    const title = result.text.match(/<title>([^<]{1,120})/i)?.[1]?.replace(/\s+/g, " ").trim()
    if (!title) return siteCard(today, "missing", "未找到可用标题。", url)
    return siteCard(today, "found", title, url)
  } catch {
    return siteCard(today, "missing", "未找到。这次没有打开官网，不把失败写成「没有这家公司」。", url)
  }
}

export function nameInText(text: string, name: string): boolean {
  const needle = name.split("（")[0].replace(/[^A-Za-z0-9 ]/g, " ").replace(/\s+/g, " ").trim().toUpperCase()
  if (needle.length < 12) return false
  return text.toUpperCase().includes(needle)
}
