import { afterAll, describe, expect, test } from "bun:test"
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { openDb } from "../server/db/client"
import { createApp } from "../server/routes"

const appRoot = resolve(import.meta.dirname, "..")

describe("production hosting routes", () => {
  const dir = mkdtempSync(join(tmpdir(), "sanle-host-"))
  const { db } = openDb(join(dir, "app.db"))
  const app = createApp(db)

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  test("GET /api/health is public JSON", async () => {
    const res = await app.request("/api/health")
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
  })

  test("GET /api/import/status exists (not a bare 404)", async () => {
    const res = await app.request("/api/import/status")
    expect(res.status).not.toBe(404)
    const body = await res.json() as Record<string, unknown>
    expect(body.error === "找不到接口").toBe(false)
    expect("realAccounts" in body || body.error === "需要登录后才能查看客户资料").toBe(true)
  })

  test("POST /api/import/peru exists (not a bare 404)", async () => {
    const res = await app.request("/api/import/peru", { method: "POST", body: new FormData() })
    expect(res.status).not.toBe(404)
    const body = await res.json() as Record<string, unknown>
    expect(typeof body.error === "string" || typeof body.accounts === "number").toBe(true)
  })

  test("unknown /api path returns JSON 404, not SPA HTML", async () => {
    const res = await app.request("/api/does-not-exist")
    expect(res.status).toBe(404)
    expect(res.headers.get("content-type") ?? "").toContain("application/json")
    expect(await res.json()).toEqual({ error: "找不到接口" })
  })

  test("GET / serves the Vite index when dist exists", async () => {
    const res = await app.request("/")
    // Local `bun test` may run without a fresh dist; production build always has one.
    if (res.status === 404) {
      expect(await res.text()).toBe("Not Found")
      return
    }
    expect(res.status).toBe(200)
    expect(res.headers.get("content-type") ?? "").toContain("text/html")
    expect(await res.text()).toContain("<div id=\"root\"></div>")
  })

  test("GET /data SPA-falls-back to index.html when dist exists", async () => {
    const res = await app.request("/data")
    if (res.status === 404) {
      expect(await res.text()).toBe("Not Found")
      return
    }
    expect(res.status).toBe(200)
    expect(await res.text()).toContain("<div id=\"root\"></div>")
  })

  test("host entry is root server.ts + vercel bun framework (not Vite-static)", () => {
    expect(existsSync(join(appRoot, "server.ts"))).toBe(true)
    const entry = readFileSync(join(appRoot, "server.ts"), "utf8")
    expect(entry.includes("Bun.serve")).toBe(true)
    // publish-app requires a direct hono import in the entry file (transitive does not count).
    expect(/from\s+["']hono["']/.test(entry)).toBe(true)
    // Bun.serve must run at load, not only after top-level await, or the host may miss the preset.
    expect(entry.includes("await createFetch()")).toBe(false)
    expect(entry.includes("const ready = createFetch()")).toBe(true)
    // Hosted and local both need body/timeout limits; otherwise Bun HTML「Internal Server Error」/drops.
    expect(entry.includes("idleTimeout")).toBe(true)
    expect(entry.includes("maxRequestBodySize")).toBe(true)
    expect(entry.includes("服务器内部出错")).toBe(true)
    const vercel = JSON.parse(readFileSync(join(appRoot, "vercel.json"), "utf8")) as {
      bunVersion?: string
      framework?: string
    }
    expect(vercel.bunVersion).toBe("1.4.x")
    expect(vercel.framework).toBe("bun")
    const pkg = JSON.parse(readFileSync(join(appRoot, "package.json"), "utf8")) as { scripts: { start: string } }
    expect(pkg.scripts.start).toBe("bun server.ts")
  })

  test("API failures stay Chinese JSON, never bare Internal Server Error HTML", async () => {
    const boomDir = mkdtempSync(join(tmpdir(), "sanle-boom-"))
    const { db: boomDb } = openDb(join(boomDir, "app.db"))
    const boomApp = createApp(boomDb)
    const missing = await boomApp.request("/api/accounts/missing/research/refresh", { method: "POST" })
    expect(missing.status).toBe(404)
    expect(missing.headers.get("content-type") ?? "").toContain("application/json")
    expect(await missing.json()).toEqual({ error: "找不到客户" })

    const badDedupe = await boomApp.request("/api/import/dedupe", {
      method: "POST",
      body: JSON.stringify({ confirm: false }),
      headers: { "content-type": "application/json" },
    })
    expect([400, 401]).toContain(badDedupe.status)
    expect(badDedupe.headers.get("content-type") ?? "").toContain("application/json")
    const body = (await badDedupe.json()) as { error: string }
    expect(typeof body.error).toBe("string")
    expect(body.error.includes("Internal Server Error")).toBe(false)
    rmSync(boomDir, { recursive: true, force: true })
  })
})
