import { Database } from "bun:sqlite"
import { mkdirSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { drizzle } from "drizzle-orm/bun-sqlite"
import { migrate } from "drizzle-orm/bun-sqlite/migrator"
import * as schema from "./schema"

export const ROOT = resolve(import.meta.dirname, "../..")
export const DB_PATH = resolve(ROOT, process.env.DB_PATH ?? "data/app.db")

export function openDb(path = DB_PATH) {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true })
  const sqlite = new Database(path, { create: true })
  sqlite.run("PRAGMA journal_mode = WAL")
  sqlite.run("PRAGMA foreign_keys = OFF")
  const db = drizzle(sqlite, { schema })
  migrate(db, { migrationsFolder: resolve(ROOT, "server/db/migrations") })
  return { db, sqlite }
}

export type Db = ReturnType<typeof openDb>["db"]

let shared: ReturnType<typeof openDb> | null = null
export function getDb() {
  shared ??= openDb()
  return shared
}
export { schema }
