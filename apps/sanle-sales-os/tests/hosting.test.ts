import { afterAll, describe, expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { openDb } from "../server/db/client"
import { createApp } from "../server/routes"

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
})
