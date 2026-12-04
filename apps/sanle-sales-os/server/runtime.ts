import { DB_PATH, getDb } from "./db/client"
import { restoreSqliteSnapshot, saveSqliteSnapshot } from "./db/snapshot"
import { createApp } from "./routes"
import { ensureSeed } from "./seed"

/** 秘鲁包多文件合计可到数十 MB；导入解析也可能超过默认空闲超时。 */
export const maxUpload = 100 * 1024 * 1024

type BunServer = { timeout?: (req: Request, seconds: number) => void }

type FetchHandler = (request: Request, server?: BunServer) => Promise<Response>

function jsonError(message: string, status: number): Response {
  return Response.json({ error: message }, { status, headers: { "content-type": "application/json; charset=utf-8" } })
}

/** Boot SQLite (+ optional Postgres snapshot) and return the request handler for Bun.serve. */
export async function createFetch(): Promise<FetchHandler> {
  try {
    await restoreSqliteSnapshot(DB_PATH)
    const opened = getDb()
    ensureSeed(opened.db)
    await saveSqliteSnapshot(DB_PATH, opened.sqlite)
    const app = createApp(opened.db)

    let pending: ReturnType<typeof setTimeout> | null = null
    function scheduleSnapshot() {
      if (pending) clearTimeout(pending)
      pending = setTimeout(() => {
        pending = null
        void saveSqliteSnapshot(DB_PATH, opened.sqlite).catch((err) => {
          const msg = err instanceof Error ? err.message : String(err)
          console.error("snapshot schedule failed:", msg.slice(0, 180))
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
          console.error("timeout extend failed:", err instanceof Error ? err.message : err)
        }
      }
      const response = await app.fetch(request)
      if (request.method !== "GET" && request.method !== "HEAD" && response.ok) scheduleSnapshot()
      return response
    }
  } catch (err) {
    console.error("createFetch boot failed:", err)
    return async () => jsonError("服务启动失败，请稍后刷新重试", 503)
  }
}
