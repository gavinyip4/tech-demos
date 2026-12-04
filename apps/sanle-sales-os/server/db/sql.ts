import { readdir, readFile } from "node:fs/promises"
import pg from "pg"
import { safeReason } from "./safe-log"

let pool: pg.Pool | undefined
let poolUrl = ""
let local: Promise<{ query: <T>(text: string, params?: unknown[]) => Promise<{ rows: T[] }> }> | undefined

/** Direct URL when the host gives one. Read at call time so a late env value is not missed. */
export function postgresUrl(): string {
  return process.env.DATABASE_URL_UNPOOLED?.trim() || process.env.DATABASE_URL?.trim() || ""
}

/** Postgres when the published app has DATABASE_URL. Otherwise PGlite, and only if something actually queries. */
export async function sql<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
  const databaseUrl = postgresUrl()
  if (databaseUrl !== "") {
    if (!pool || poolUrl !== databaseUrl) {
      const previous = pool
      pool = undefined
      void previous?.end().catch(() => {})
      poolUrl = databaseUrl
      const next = new pg.Pool({
        connectionString: databaseUrl,
        max: 1,
        connectionTimeoutMillis: 10_000,
      })
      next.on("error", (err) => {
        console.error("postgres pool:", safeReason(err))
      })
      pool = next
    }
    return (await pool.query(text, params)).rows as T[]
  }
  local ??= startLocal().catch((error: unknown) => {
    local = undefined
    throw error
  })
  return (await (await local).query<T>(text, params)).rows
}

/** One short-lived connection for a multi-statement snapshot. The pool is autocommit, so it cannot hold a transaction. */
export async function withPgClient<T>(
  fn: (query: <R = Record<string, unknown>>(text: string, params?: unknown[]) => Promise<R[]>) => Promise<T>,
): Promise<T> {
  const databaseUrl = postgresUrl()
  if (databaseUrl === "") throw new Error("postgres url missing")
  const client = new pg.Client({
    connectionString: databaseUrl,
    connectionTimeoutMillis: 15_000,
  })
  client.on("error", (err) => {
    console.error("postgres client:", safeReason(err))
  })
  await client.connect()
  try {
    await client.query("set statement_timeout = '120s'")
    return await fn(async <R>(text: string, params: unknown[] = []) => (await client.query(text, params)).rows as R[])
  } finally {
    await client.end()
  }
}

async function startLocal() {
  const { PGlite } = await import("@electric-sql/pglite")
  const db = new PGlite()
  const files = (await readdir("migrations").catch(() => [])).filter((file) => file.endsWith(".sql")).sort()
  for (const file of files) await db.exec(await readFile(`migrations/${file}`, "utf8"))
  return db
}
