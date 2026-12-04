import { rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { isNotADatabase, isUnwritableDbError, openDb, sqlitePath } from "./db/client"
import { safeReason } from "./db/safe-log"
import { restoreSqliteSnapshot, saveSqliteSnapshot, type SnapshotRestore } from "./db/snapshot"
import { postgresUrl } from "./db/sql"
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

type Boot = { opened: ReturnType<typeof openDb>; durable: boolean }

/** Open SQLite, apply Drizzle, seed, then snapshot. Never replace a stored snapshot we could not read. */
async function bootAt(path: string): Promise<Boot> {
  const restored: SnapshotRestore = await restoreSqliteSnapshot(path)
  try {
    const opened = openDb(path)
    finishBoot(opened.db)
    if (restored === "protected") {
      console.error("snapshot protected: not overwriting stored database")
      return { opened, durable: false }
    }
    return { opened, durable: true }
  } catch (err) {
    if (!isNotADatabase(err)) throw err
    console.error("sqlite file rejected:", safeReason(err))
    discardSqliteFiles(path)
    const opened = openDb(path)
    finishBoot(opened.db)
    if (restored === "restored" || restored === "protected") {
      console.error("snapshot protected: restored file was not a database")
      return { opened, durable: false }
    }
    return { opened, durable: true }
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
    let booted: Boot
    try {
      booted = await bootAt(preferred)
    } catch (err) {
      const fallback = join(tmpdir(), "sanle-sales-os.db")
      if (process.env.DB_PATH?.trim() || !isUnwritableDbError(err) || resolve(fallback) === resolve(preferred)) throw err
      console.error("sqlite path not writable:", safeReason(err))
      booted = await bootAt(fallback)
    }
    const opened = booted.opened
    const durable = booted.durable
    const app = createApp(opened.db)
    const path = opened.path

    let chain: Promise<void> = Promise.resolve()
    function persist(): Promise<void> {
      if (!durable) return Promise.resolve()
      const run = chain.then(async () => {
        const ok = await saveSqliteSnapshot(path, opened.sqlite)
        if (!ok) console.error("snapshot save did not stick")
      })
      chain = run.then(
        () => undefined,
        () => undefined,
      )
      return run
    }

    // Restore already finished. Uploading the snapshot must not hold quote reads.
    if (postgresUrl()) void persist()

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
      if (request.method !== "GET" && request.method !== "HEAD" && response.ok) await persist()
      return response
    }
  } catch (err) {
    console.error("createFetch boot failed:", safeReason(err))
    return async () => jsonError("服务启动失败，请稍后刷新重试", 503)
  }
}
