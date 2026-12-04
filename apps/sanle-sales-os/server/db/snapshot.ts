import { readFileSync, writeFileSync } from "node:fs"
import { sql } from "./sql"

const SNAPSHOT_ID = 1

type SqliteLike = {
  run: (sql: string) => unknown
  serialize?: () => Uint8Array
}

/** 发布环境把 SQLite 文件放进 Postgres，重启后还能找回。本机没设 DATABASE_URL 时什么都不做。 */
export async function restoreSqliteSnapshot(path: string): Promise<boolean> {
  const url = process.env.DATABASE_URL?.trim() ?? ""
  if (!url) return false
  try {
    await sql("create table if not exists app_snapshot (id integer primary key, bytes bytea not null, updated_at timestamptz not null default now())")
    const found = await sql<{ bytes: Buffer }>("select bytes from app_snapshot where id = $1", [SNAPSHOT_ID])
    const bytes = found[0]?.bytes
    if (!bytes || bytes.length === 0) return false
    writeFileSync(path, bytes)
    return true
  } catch (err) {
    logSafe(err)
    return false
  }
}

export async function saveSqliteSnapshot(path: string, sqlite: SqliteLike): Promise<boolean> {
  const url = process.env.DATABASE_URL?.trim() ?? ""
  if (!url) return false
  let bytes: Uint8Array
  try {
    sqlite.run("PRAGMA wal_checkpoint(TRUNCATE)")
    bytes = sqlite.serialize ? sqlite.serialize() : readFileSync(path)
  } catch (err) {
    logSafe(err)
    return false
  }
  try {
    await sql("create table if not exists app_snapshot (id integer primary key, bytes bytea not null, updated_at timestamptz not null default now())")
    await sql(
      "insert into app_snapshot (id, bytes, updated_at) values ($1, $2, now()) on conflict (id) do update set bytes = excluded.bytes, updated_at = now()",
      [SNAPSHOT_ID, Buffer.from(bytes)],
    )
    return true
  } catch (err) {
    logSafe(err)
    return false
  }
}

function logSafe(err: unknown) {
  const msg = err instanceof Error ? err.message : String(err)
  if (/postgres:\/\/|password|DATABASE_URL/i.test(msg)) console.error("snapshot failed")
  else console.error("snapshot failed:", msg.slice(0, 180))
}
