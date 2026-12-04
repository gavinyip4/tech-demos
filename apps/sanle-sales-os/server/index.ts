import { DB_PATH, getDb } from "./db/client"
import { restoreSqliteSnapshot, saveSqliteSnapshot } from "./db/snapshot"
import { createApp } from "./routes"
import { ensureSeed } from "./seed"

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
    void saveSqliteSnapshot(DB_PATH, opened.sqlite)
  }, 1000)
}

export default {
  port: Number(process.env.PORT ?? 3101),
  hostname: process.env.PORT ? "0.0.0.0" : "127.0.0.1",
  fetch: async (request: Request) => {
    const response = await app.fetch(request)
    if (request.method !== "GET" && request.method !== "HEAD" && response.ok) scheduleSnapshot()
    return response
  },
}
