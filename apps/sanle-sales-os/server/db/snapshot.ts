import { createHash, randomUUID } from "node:crypto"
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { Database } from "bun:sqlite"
import { safeReason } from "./safe-log"
import { postgresUrl, withPgClient } from "./sql"

const SNAPSHOT_ID = 1
const MAGIC = "SQLite format 3"
const CHUNK_BYTES = 48 * 1024
const LEGACY_MAX_BYTES = 512 * 1024

type SqliteLike = {
  run: (sql: string) => unknown
  serialize?: () => Uint8Array
}

const ENSURE_LEGACY =
  "create table if not exists app_snapshot (id integer primary key, bytes bytea not null, updated_at timestamptz not null default now())"
const ENSURE_PART =
  "create table if not exists app_snapshot_part (id integer not null, seq integer not null, bytes bytea not null, primary key (id, seq))"
const ENSURE_META =
  "create table if not exists app_snapshot_meta (id integer primary key, parts integer not null, nbytes integer not null, sha256 text not null, updated_at timestamptz not null default now())"

export type SnapshotRestore = "restored" | "absent" | "protected"

type Query = <R = Record<string, unknown>>(text: string, params?: unknown[]) => Promise<R[]>

function databaseConfigured() {
  return postgresUrl() !== ""
}

/** 线上配置了 Postgres 时，变更请求必须尝试写快照，即使这次启动没能还原旧库。 */
export function snapshotWritesEnabled(): boolean {
  return databaseConfigured()
}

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

function hexToBytes(hex: string): Buffer | null {
  if (hex.length % 2 !== 0) return null
  const bytes = Buffer.from(hex, "hex")
  if (bytes.length * 2 !== hex.length) return null
  return bytes
}

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex")
}

function openProbe(bytes: Uint8Array): Database | null {
  if (!coerceSnapshotBytes(bytes)) return null
  const probe = join(tmpdir(), `sanle-probe-${randomUUID()}.db`)
  try {
    writeFileSync(probe, bytes)
    return new Database(probe, { readonly: true })
  } catch {
    rmSync(probe, { force: true })
    rmSync(`${probe}-wal`, { force: true })
    rmSync(`${probe}-shm`, { force: true })
    return null
  }
}

function closeProbe(db: Database) {
  const filename = db.filename
  db.close()
  if (filename && filename !== ":memory:") {
    rmSync(filename, { force: true })
    rmSync(`${filename}-wal`, { force: true })
    rmSync(`${filename}-shm`, { force: true })
  }
}

function isSqliteDatabase(bytes: Uint8Array): boolean {
  const db = openProbe(bytes)
  if (!db) return false
  try {
    db.query("select count(*) as n from sqlite_master").get()
    return true
  } catch {
    return false
  } finally {
    closeProbe(db)
  }
}

/** 演示库没有真实客户，也没有手工联系人。用它覆盖已有快照会丢掉秘鲁/加纳/肯尼亚导入。 */
function customerMarks(bytes: Uint8Array): { real: number; manual: number } | null {
  const db = openProbe(bytes)
  if (!db) return null
  try {
    const count = (sql: string) => Number((db.query(sql).get() as { n: number } | null)?.n ?? 0)
    const real = count("select count(*) as n from accounts where data_origin = 'real'")
    const manualContacts = count("select count(*) as n from contacts where import_key like 'manual:%'")
    const manualPoints = count("select count(*) as n from contact_points where evidence in ('手工添加', '手工修改')")
    return { real, manual: manualContacts + manualPoints }
  } catch {
    return null
  } finally {
    closeProbe(db)
  }
}

function hasCustomerWorkBytes(bytes: Uint8Array): boolean {
  const marks = customerMarks(bytes)
  return Boolean(marks && (marks.real > 0 || marks.manual > 0))
}

function clearSidecars(path: string) {
  rmSync(`${path}-wal`, { force: true })
  rmSync(`${path}-shm`, { force: true })
}

async function ensureSnapshotTables(query: Query) {
  await query(ENSURE_LEGACY)
  await query(ENSURE_PART)
  await query(ENSURE_META)
}

async function readStoredBytes(query: Query): Promise<{ bytes: Uint8Array | null; stored: number }> {
  await ensureSnapshotTables(query)
  const meta = await query<{ parts: number | string; nbytes: number | string; sha256: string }>(
    "select parts, nbytes, sha256 from app_snapshot_meta where id = $1",
    [SNAPSHOT_ID],
  )
  let stored = 0
  const metaRow = meta[0]
  let chunkedFailed = false
  if (metaRow) {
    stored = Math.max(stored, Number(metaRow.nbytes) || 0)
    const expected = Number(metaRow.parts)
    const chunks: Buffer[] = []
    let intact = expected > 0
    // 一次把全部分块 encode 出来，结果可能有几十 MB。连接池把这条结果丢掉时，整库会被当成读失败。
    for (let start = 0; intact && start < expected; start += 4) {
      const rows = await query<{ seq: number | string; hex: string | null }>(
        "select seq, encode(bytes, 'hex') as hex from app_snapshot_part where id = $1 and seq >= $2 and seq < $3 order by seq",
        [SNAPSHOT_ID, start, start + 4],
      )
      for (let seq = start; seq < Math.min(expected, start + 4); seq++) {
        const row = rows.find((item) => Number(item.seq) === seq)
        const chunk = hexToBytes(row?.hex ?? "")
        if (!chunk) {
          intact = false
          break
        }
        chunks.push(chunk)
      }
    }
    if (intact) {
      const joined = Buffer.concat(chunks)
      const lengthOk = joined.length === Number(metaRow.nbytes)
      const headerOk = lengthOk && isSqliteDatabase(joined)
      if (headerOk && sha256(joined) === metaRow.sha256) return { bytes: joined, stored }
      // 校验和坏了，但拼出来的仍是能打开的 SQLite。不要改去读更小的演示库。
      if (headerOk && customerMarks(joined)) {
        console.error("snapshot checksum mismatch; restoring the stored sqlite because it still opens")
        return { bytes: joined, stored }
      }
    }
    chunkedFailed = true
  }
  const legacy = await query<{ hex: string | null; n: number | string | null }>(
    "select encode(bytes, 'hex') as hex, octet_length(bytes) as n from app_snapshot where id = $1",
    [SNAPSHOT_ID],
  )
  const legacyBytes = Number(legacy[0]?.n ?? 0) || 0
  stored = Math.max(stored, legacyBytes)
  const decoded = legacy[0]?.hex ? hexToBytes(legacy[0].hex) : null
  // 超过 512KB 的库不再回写单行 app_snapshot，里面会留下更早的演示库。
  // 分块校验失败时如果把这份更小的演示库当成还原成功，启动后的保存会盖掉已导入客户。
  const legacyIsStale = chunkedFailed && legacyBytes > 0 && legacyBytes < stored
  if (decoded && !legacyIsStale && isSqliteDatabase(decoded)) return { bytes: decoded, stored }
  return { bytes: null, stored }
}

function writeRestoredFile(path: string, bytes: Uint8Array) {
  mkdirSync(dirname(path), { recursive: true })
  const tmp = `${path}.restore`
  clearSidecars(path)
  writeFileSync(tmp, bytes)
  rmSync(path, { force: true })
  renameSync(tmp, path)
}

/** 发布环境把 SQLite 分块放进 Postgres。还原失败时调用方不得用演示库覆盖已有快照。 */
export async function restoreSqliteSnapshot(path: string): Promise<SnapshotRestore> {
  if (!databaseConfigured()) return "absent"
  try {
    const loaded = await withPgClient((query) => readStoredBytes(query))
    if (loaded.bytes) {
      writeRestoredFile(path, loaded.bytes)
      return "restored"
    }
    if (loaded.stored >= 100) {
      console.error("snapshot restore skipped: stored bytes are not a usable sqlite database")
      return "protected"
    }
    return "absent"
  } catch (err) {
    console.error("snapshot restore failed:", safeReason(err))
    return "protected"
  }
}

async function writeSnapshot(bytes: Uint8Array): Promise<boolean> {
  const digest = sha256(bytes)
  const parts: string[] = []
  for (let offset = 0; offset < bytes.length; offset += CHUNK_BYTES) {
    parts.push(Buffer.from(bytes.subarray(offset, offset + CHUNK_BYTES)).toString("hex"))
  }
  await withPgClient(async (query) => {
    await query("begin")
    try {
      await ensureSnapshotTables(query)
      await query("select pg_advisory_xact_lock(7272742)")
      for (let seq = 0; seq < parts.length; seq++) {
        await query(
          "insert into app_snapshot_part (id, seq, bytes) values ($1, $2, decode($3, 'hex')) on conflict (id, seq) do update set bytes = excluded.bytes",
          [SNAPSHOT_ID, seq, parts[seq]],
        )
      }
      await query("delete from app_snapshot_part where id = $1 and seq >= $2", [SNAPSHOT_ID, parts.length])
      await query(
        "insert into app_snapshot_meta (id, parts, nbytes, sha256, updated_at) values ($1, $2, $3, $4, now()) on conflict (id) do update set parts = excluded.parts, nbytes = excluded.nbytes, sha256 = excluded.sha256, updated_at = now()",
        [SNAPSHOT_ID, parts.length, bytes.length, digest],
      )
      await query("commit")
    } catch (err) {
      await query("rollback").catch(() => undefined)
      throw err
    }
  })
  const check = await withPgClient((query) =>
    query<{ sha256: string; nbytes: number | string }>("select sha256, nbytes from app_snapshot_meta where id = $1", [SNAPSHOT_ID]),
  )
  const row = check[0]
  if (!row || row.sha256 !== digest || Number(row.nbytes) !== bytes.length) return false
  if (bytes.length <= LEGACY_MAX_BYTES) {
    try {
      const hex = Buffer.from(bytes).toString("hex")
      await withPgClient((query) =>
        query(
          "insert into app_snapshot (id, bytes, updated_at) values ($1, decode($2, 'hex'), now()) on conflict (id) do update set bytes = excluded.bytes, updated_at = now()",
          [SNAPSHOT_ID, hex],
        ),
      )
    } catch (err) {
      console.error("snapshot legacy copy skipped:", safeReason(err))
    }
  }
  return true
}

export async function saveSqliteSnapshot(path: string, sqlite: SqliteLike): Promise<boolean> {
  if (!databaseConfigured()) return false
  let bytes: Uint8Array
  try {
    sqlite.run("PRAGMA wal_checkpoint(TRUNCATE)")
    const raw = sqlite.serialize ? sqlite.serialize() : readFileSync(path)
    bytes = Buffer.from(raw)
  } catch (err) {
    console.error("snapshot read failed:", safeReason(err))
    return false
  }
  if (!isSqliteDatabase(bytes)) {
    console.error("snapshot save skipped: sqlite bytes are not a database")
    return false
  }
  if (!hasCustomerWorkBytes(bytes)) {
    try {
      const existing = await withPgClient((query) => readStoredBytes(query))
      if (existing.bytes) {
        const kept = customerMarks(existing.bytes)
        if (!kept || kept.real > 0 || kept.manual > 0) {
          console.error("snapshot save refused: would replace imported customers with a demo database")
          return false
        }
      } else if (existing.stored >= 100) {
        console.error("snapshot save refused: stored snapshot is not readable")
        return false
      }
    } catch (err) {
      console.error("snapshot save refused:", safeReason(err))
      return false
    }
  }
  try {
    return await writeSnapshot(bytes)
  } catch (err) {
    console.error("snapshot save failed:", safeReason(err))
    return false
  }
}
