import { Database } from "bun:sqlite"
import { existsSync, mkdirSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, isAbsolute, join, resolve } from "node:path"
import { drizzle } from "drizzle-orm/bun-sqlite"
import { migrate } from "drizzle-orm/bun-sqlite/migrator"
import * as schema from "./schema"

/** Project root that actually contains the Drizzle journal. cwd wins on the host bundle; the source path wins locally. */
export function projectRoot(): string {
  const fromFile = resolve(import.meta.dirname, "../..")
  for (const root of [process.cwd(), fromFile]) {
    if (existsSync(join(root, "server/db/migrations/meta/_journal.json"))) return root
  }
  return fromFile
}

export const ROOT = projectRoot()

export function hostedRuntime(): boolean {
  return Boolean(process.env.VERCEL?.trim() || process.env.CURSOR_APP_ID?.trim())
}

/** Writable SQLite file. The publish disk is read-only; /tmp is scratch. Postgres snapshot parts are the durable copy. */
export function sqlitePath(): string {
  const override = process.env.DB_PATH?.trim()
  if (override) return isAbsolute(override) ? override : resolve(ROOT, override)
  if (hostedRuntime()) return join(tmpdir(), "sanle-sales-os.db")
  return resolve(ROOT, "data/app.db")
}

export const DB_PATH = sqlitePath()

function durableJournal(): boolean {
  return hostedRuntime() || Boolean(process.env.DATABASE_URL?.trim() || process.env.DATABASE_URL_UNPOOLED?.trim())
}

export function openDb(path = sqlitePath()) {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true })
  const sqlite = new Database(path, { create: true })
  // DELETE keeps one file. WAL sidecars on a restored snapshot make the next open fail with SQLITE_NOTADB.
  sqlite.run(durableJournal() ? "PRAGMA journal_mode = DELETE" : "PRAGMA journal_mode = WAL")
  sqlite.run("PRAGMA foreign_keys = OFF")
  const db = drizzle(sqlite, { schema })
  migrate(db, { migrationsFolder: resolve(ROOT, "server/db/migrations") })
  return { db, sqlite, path }
}

export function isUnwritableDbError(err: unknown): boolean {
  const code = typeof err === "object" && err && "code" in err ? String((err as { code?: unknown }).code ?? "") : ""
  return code === "SQLITE_CANTOPEN" || code === "EROFS" || code === "EACCES" || code === "EPERM" || code === "ENOENT"
}

export function isNotADatabase(err: unknown): boolean {
  const code = typeof err === "object" && err && "code" in err ? String((err as { code?: unknown }).code ?? "") : ""
  if (code === "SQLITE_NOTADB") return true
  return /not a database/i.test(err instanceof Error ? err.message : String(err))
}

export type Db = ReturnType<typeof openDb>["db"]

let shared: ReturnType<typeof openDb> | null = null
export function getDb() {
  if (shared) return shared
  const preferred = sqlitePath()
  try {
    shared = openDb(preferred)
  } catch (err) {
    const fallback = join(tmpdir(), "sanle-sales-os.db")
    if (process.env.DB_PATH?.trim() || !isUnwritableDbError(err) || resolve(fallback) === resolve(preferred)) throw err
    shared = openDb(fallback)
  }
  return shared
}
export { schema }
