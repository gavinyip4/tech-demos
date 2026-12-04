import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { dirname } from "node:path"
import { safeReason } from "./safe-log"
import { sql } from "./sql"

const SNAPSHOT_ID = 1
const MAGIC = "SQLite format 3"

type SqliteLike = {
  run: (sql: string) => unknown
  serialize?: () => Uint8Array
}

const ENSURE_TABLE =
  "create table if not exists app_snapshot (id integer primary key, bytes bytea not null, updated_at timestamptz not null default now())"

/** Accept a Buffer, a bytea hex string, and only when the payload is a SQLite file. */
export function coerceSnapshotBytes(value: unknown): Uint8Array | null {
  let bytes: Uint8Array | null = null
  if (typeof Buffer !== "undefined" && Buffer.isBuffer(value)) bytes = value
  else if (value instanceof Uint8Array) bytes = value
  else if (typeof value === "string" && value.startsWith("\\x")) bytes = Buffer.from(value.slice(2), "hex")
  if (!bytes || bytes.length < 16) return null
  if (Buffer.from(bytes.subarray(0, MAGIC.length)).toString("utf8") !== MAGIC) return null
  return bytes
}

function databaseConfigured() {
  return Boolean(process.env.DATABASE_URL?.trim() || process.env.DATABASE_URL_UNPOOLED?.trim())
}

function clearSidecars(path: string) {
  rmSync(`${path}-wal`, { force: true })
  rmSync(`${path}-shm`, { force: true })
}

/** 发布环境把 SQLite 文件放进 Postgres，重启后还能找回。本机没设 DATABASE_URL 时什么都不做。 */
export async function restoreSqliteSnapshot(path: string): Promise<boolean> {
  if (!databaseConfigured()) return false
  try {
    await sql(ENSURE_TABLE)
    const found = await sql<{ bytes: unknown }>("select bytes from app_snapshot where id = $1", [SNAPSHOT_ID])
    const raw = found[0]?.bytes
    const bytes = coerceSnapshotBytes(raw)
    if (!bytes) {
      if (raw != null && (typeof raw === "string" ? raw.length > 0 : true)) {
        console.error("snapshot restore skipped: stored bytes are not a sqlite database")
      }
      return false
    }
    mkdirSync(dirname(path), { recursive: true })
    clearSidecars(path)
    writeFileSync(path, bytes)
    return true
  } catch (err) {
    console.error("snapshot restore failed:", safeReason(err))
    return false
  }
}

export async function saveSqliteSnapshot(path: string, sqlite: SqliteLike): Promise<boolean> {
  if (!databaseConfigured()) return false
  let bytes: Uint8Array
  try {
    sqlite.run("PRAGMA wal_checkpoint(TRUNCATE)")
    bytes = sqlite.serialize ? sqlite.serialize() : readFileSync(path)
  } catch (err) {
    console.error("snapshot read failed:", safeReason(err))
    return false
  }
  if (!coerceSnapshotBytes(bytes)) {
    console.error("snapshot save skipped: sqlite bytes are not a database")
    return false
  }
  try {
    await sql(ENSURE_TABLE)
    await sql(
      "insert into app_snapshot (id, bytes, updated_at) values ($1, $2, now()) on conflict (id) do update set bytes = excluded.bytes, updated_at = now()",
      [SNAPSHOT_ID, Buffer.from(bytes)],
    )
    return true
  } catch (err) {
    console.error("snapshot save failed:", safeReason(err))
    return false
  }
}
