import { rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { isNotADatabase, isUnwritableDbError, openDb, sqlitePath } from "./db/client"
import { safeReason } from "./db/safe-log"
import { restoreSqliteSnapshot, saveSqliteSnapshot } from "./db/snapshot"
import { createApp } from "./routes"
import { ensureSeed } from "./seed"
import { applyVerifiedContacts } from "./importers/verified-contacts"

/** 秘鲁包多文件合计可到数十 MB；导入解析也可能超过默认空闲超时。 */
export const maxUpload = 100 * 1024 * 1024

type BunServer = { timeout?: (req: Request, seconds: number) => void }

type FetchHandler = (request: Request, server?: BunServer) => Promise<Response>

function jsonError(message: string, status: number): Response {
  return Response.json({ error: message }, { status, headers: { "content-type": "application/json; charset=utf-8" } })
}

function discardSqliteFiles(path: string) {
  rmSync(path, { force: true })
  rmSync(`${path}-wal`, { force: true })
  rmSync(`${path}-shm`, { force: true })
}

/** Open SQLite, apply Drizzle, seed, then snapshot. A restored file that is not a database is discarded once. */
async function bootAt(path: string) {
  await restoreSqliteSnapshot(path)
  try {
    const opened = openDb(path)
    finishBoot(opened.db)
    await saveSqliteSnapshot(path, opened.sqlite)
    return opened
  } catch (err) {
    if (!isNotADatabase(err)) throw err
    console.error("sqlite file rejected:", safeReason(err))
    discardSqliteFiles(path)
    const opened = openDb(path)
    finishBoot(opened.db)
    await saveSqliteSnapshot(path, opened.sqlite)
    return opened
  }
}

function finishBoot(db: Parameters<typeof ensureSeed>[0]) {
  ensureSeed(db)
  try {
    applyVerifiedContacts(db)
  } catch (err) {
    console.error("verified contacts skipped:", safeReason(err))
  }
}

/** Boot SQLite (+ optional Postgres snapshot) and return the request handler for Bun.serve. */
export async function createFetch(): Promise<FetchHandler> {
  try {
    const preferred = sqlitePath()
    let opened: Awaited<ReturnType<typeof bootAt>>
    try {
      opened = await bootAt(preferred)
    } catch (err) {
      const fallback = join(tmpdir(), "sanle-sales-os.db")
      if (process.env.DB_PATH?.trim() || !isUnwritableDbError(err) || resolve(fallback) === resolve(preferred)) throw err
      console.error("sqlite path not writable:", safeReason(err))
      opened = await bootAt(fallback)
    }
    const app = createApp(opened.db)
    const path = opened.path

    let pending: ReturnType<typeof setTimeout> | null = null
    function scheduleSnapshot() {
      if (pending) clearTimeout(pending)
      pending = setTimeout(() => {
        pending = null
        void saveSqliteSnapshot(path, opened.sqlite).catch((err) => {
          console.error("snapshot schedule failed:", safeReason(err))
        })
      }, 1000)
    }

    return async (request: Request, server?: BunServer) => {
      if (
        server?.timeout &&
        request.method === "POST" &&
        new URL(request.url).pathname.startsWith("/api/import/")
      ) {
        try {
          server.timeout(request, 255)
        } catch (err) {
          console.error("timeout extend failed:", safeReason(err))
        }
      }
      const response = await app.fetch(request)
      if (request.method !== "GET" && request.method !== "HEAD" && response.ok) scheduleSnapshot()
      return response
    }
  } catch (err) {
    console.error("createFetch boot failed:", safeReason(err))
    return async () => jsonError("服务启动失败，请稍后刷新重试", 503)
  }
}
