import { getDb } from "./db/client"
import { createApp } from "./routes"
import { ensureSeed } from "./seed"

const { db } = getDb()
ensureSeed(db)
const app = createApp(db)

export default {
  port: Number(process.env.PORT ?? 3101),
  hostname: "127.0.0.1",
  fetch: app.fetch,
}
