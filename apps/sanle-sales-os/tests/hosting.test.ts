import { afterAll, describe, expect, test } from "bun:test"
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { projectRoot, sqlitePath, openDb } from "../server/db/client"
import { safeReason } from "../server/db/safe-log"
import { coerceSnapshotBytes } from "../server/db/snapshot"
import { createApp } from "../server/routes"
import { createFetch } from "../server/runtime"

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
      functions?: { "server.ts"?: { includeFiles?: string } }
    }
    expect(vercel.bunVersion).toBe("1.4.x")
    expect(vercel.framework).toBe("bun")
    const includeFiles = vercel.functions?.["server.ts"]?.includeFiles ?? ""
    expect(includeFiles.includes("server/db/migrations/**")).toBe(true)
    expect(includeFiles.includes("sample-data/**")).toBe(true)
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

  test("sqlite path stays in data/ locally and moves to tmp when hosted", () => {
    const prev = { VERCEL: process.env.VERCEL, CURSOR_APP_ID: process.env.CURSOR_APP_ID, DB_PATH: process.env.DB_PATH }
    delete process.env.VERCEL
    delete process.env.CURSOR_APP_ID
    delete process.env.DB_PATH
    try {
      expect(sqlitePath()).toBe(resolve(projectRoot(), "data/app.db"))
      process.env.VERCEL = "1"
      expect(sqlitePath().startsWith(tmpdir())).toBe(true)
      expect(sqlitePath().includes("data/app.db")).toBe(false)
    } finally {
      restoreEnv(prev)
    }
  })

  test("logs keep a short reason and drop database urls", () => {
    const reason = safeReason(new Error("connect failed postgres://user:secret@db.internal/sanle password=hunter2"))
    expect(reason.includes("postgres://")).toBe(false)
    expect(reason.includes("hunter2")).toBe(false)
    expect(reason.includes("[redacted]")).toBe(true)
  })

  test("snapshot bytes must be a sqlite file", () => {
    expect(coerceSnapshotBytes(Buffer.from("hello"))).toBeNull()
    expect(coerceSnapshotBytes("\\x68656c6c6f")).toBeNull()
    const header = Buffer.from("SQLite format 3\0ok")
    expect(coerceSnapshotBytes(header)?.byteLength).toBe(header.length)
    expect(coerceSnapshotBytes(`\\x${header.toString("hex")}`)?.byteLength).toBe(header.length)
  })

  test("createFetch boots a writable sqlite file and returns JSON", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sanle-boot-"))
    const prev = { VERCEL: process.env.VERCEL, CURSOR_APP_ID: process.env.CURSOR_APP_ID, DB_PATH: process.env.DB_PATH, DATABASE_URL: process.env.DATABASE_URL, DATABASE_URL_UNPOOLED: process.env.DATABASE_URL_UNPOOLED }
    delete process.env.VERCEL
    delete process.env.CURSOR_APP_ID
    delete process.env.DATABASE_URL
    delete process.env.DATABASE_URL_UNPOOLED
    process.env.DB_PATH = join(dir, "app.db")
    try {
      const handler = await createFetch()
      const health = await handler(new Request("http://local/api/health"))
      expect(health.status).toBe(200)
      expect(await health.json()).toEqual({ ok: true })
      const status = await handler(new Request("http://local/api/import/status"))
      expect(status.status).toBe(200)
      const body = await status.json() as Record<string, unknown>
      expect(typeof body.realAccounts).toBe("number")
      expect(body.error).toBeUndefined()
    } finally {
      restoreEnv(prev)
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test("a not-a-database file is replaced and boot still returns JSON", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sanle-notadb-"))
    const prev = { VERCEL: process.env.VERCEL, DB_PATH: process.env.DB_PATH, DATABASE_URL: process.env.DATABASE_URL, DATABASE_URL_UNPOOLED: process.env.DATABASE_URL_UNPOOLED }
    delete process.env.VERCEL
    delete process.env.DATABASE_URL
    delete process.env.DATABASE_URL_UNPOOLED
    const path = join(dir, "app.db")
    writeFileSync(path, Buffer.from("SQLite format 3\0not-a-database"))
    process.env.DB_PATH = path
    try {
      const handler = await createFetch()
      const health = await handler(new Request("http://local/api/health"))
      expect(health.status).toBe(200)
      expect(await health.json()).toEqual({ ok: true })
    } finally {
      restoreEnv(prev)
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test("read-only data directory boots from tmp instead of the Chinese boot error", async () => {
    const dataDir = join(projectRoot(), "data")
    mkdirSync(dataDir, { recursive: true })
    chmodSync(dataDir, 0o555)
    const prev = { VERCEL: process.env.VERCEL, CURSOR_APP_ID: process.env.CURSOR_APP_ID, DB_PATH: process.env.DB_PATH, DATABASE_URL: process.env.DATABASE_URL, DATABASE_URL_UNPOOLED: process.env.DATABASE_URL_UNPOOLED }
    delete process.env.VERCEL
    delete process.env.CURSOR_APP_ID
    delete process.env.DB_PATH
    delete process.env.DATABASE_URL
    delete process.env.DATABASE_URL_UNPOOLED
    try {
      const handler = await createFetch()
      const health = await handler(new Request("http://local/api/health"))
      expect(health.status).toBe(200)
      expect(await health.json()).toEqual({ ok: true })
    } finally {
      chmodSync(dataDir, 0o755)
      restoreEnv(prev)
    }
  })

  test("an explicit unwritable DB_PATH is a real boot failure", async () => {
    const locked = join(tmpdir(), "sanle-ro-db")
    mkdirSync(locked, { recursive: true })
    chmodSync(locked, 0o555)
    const prev = { DB_PATH: process.env.DB_PATH, DATABASE_URL: process.env.DATABASE_URL, DATABASE_URL_UNPOOLED: process.env.DATABASE_URL_UNPOOLED }
    delete process.env.DATABASE_URL
    delete process.env.DATABASE_URL_UNPOOLED
    process.env.DB_PATH = join(locked, "app.db")
    try {
      const handler = await createFetch()
      const health = await handler(new Request("http://local/api/health"))
      expect(health.status).toBe(503)
      expect(await health.json()).toEqual({ error: "服务启动失败，请稍后刷新重试" })
    } finally {
      chmodSync(locked, 0o755)
      restoreEnv(prev)
    }
  })
})

function restoreEnv(prev: Record<string, string | undefined>) {
  for (const [key, value] of Object.entries(prev)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
}
