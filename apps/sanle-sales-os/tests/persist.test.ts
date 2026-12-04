import { expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import pg from "pg"
import { eq } from "drizzle-orm"
import { addContactPoint } from "../server/actions"
import { openDb } from "../server/db/client"
import { accounts, contactPoints, settings } from "../server/db/schema"
import { createFetch } from "../server/runtime"
import { ensureSeed } from "../server/seed"

const persistUrl = process.env.PERSIST_DATABASE_URL?.trim() ?? ""

test("ensureSeed does not wipe real accounts or manual contacts", () => {
  const dir = mkdtempSync(join(tmpdir(), "sanle-seed-"))
  try {
    const { db } = openDb(join(dir, "app.db"))
    ensureSeed(db)
    const sample = db.select().from(accounts).all().find((row) => row.dataOrigin === "sample")
    if (!sample) throw new Error("missing sample account")
    addContactPoint(db, sample.id, {
      kind: "email",
      value: "keep-me@example.com",
      confidence: "verified",
      note: "手工",
    })
    db.insert(accounts)
      .values({
        marketCode: "PE",
        name: "Proof Cement SAC",
        nameNorm: "proof cement sac",
        importKey: "proof:cement",
        dataOrigin: "real",
      })
      .run()
    db.insert(settings)
      .values({ key: "demoBriefVersion", value: "" })
      .onConflictDoUpdate({ target: settings.key, set: { value: "" } })
      .run()
    ensureSeed(db)
    const real = db.select().from(accounts).all().find((row) => row.importKey === "proof:cement")
    const kept = db.select().from(contactPoints).all().find((row) => row.value === "keep-me@example.com")
    const version = db.select().from(settings).where(eq(settings.key, "demoBriefVersion")).get()
    expect(real?.dataOrigin).toBe("real")
    expect(kept?.evidence).toBe("手工添加")
    expect(version?.value).toBe("8")
    expect(db.select().from(accounts).all().filter((row) => row.dataOrigin === "sample").length).toBeGreaterThan(0)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test.skipIf(persistUrl === "")("a contact survives an immediate sqlite restart and a bad snapshot is not overwritten", async () => {
  const dir = mkdtempSync(join(tmpdir(), "sanle-persist-"))
  const dbPath = join(dir, "app.db")
  const prev = {
    DATABASE_URL: process.env.DATABASE_URL,
    DATABASE_URL_UNPOOLED: process.env.DATABASE_URL_UNPOOLED,
    DB_PATH: process.env.DB_PATH,
    VERCEL: process.env.VERCEL,
    CURSOR_APP_ID: process.env.CURSOR_APP_ID,
  }
  delete process.env.DATABASE_URL_UNPOOLED
  delete process.env.VERCEL
  delete process.env.CURSOR_APP_ID
  process.env.DATABASE_URL = persistUrl
  process.env.DB_PATH = dbPath
  const client = new pg.Client({ connectionString: persistUrl })
  try {
    await client.connect()
    await client.query("drop table if exists app_snapshot_part, app_snapshot_meta, app_snapshot")
    await client.end()

    const handler = await createFetch()
    const list = await handler(new Request("http://local/api/accounts?origin=sample"))
    expect(list.status).toBe(200)
    const rows = (await list.json()) as { id: string }[]
    expect(rows.length).toBeGreaterThan(0)
    const accountId = rows[0].id
    const post = await handler(
      new Request(`http://local/api/accounts/${accountId}/contacts`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind: "email", value: "persist-now@example.com", confidence: "verified", note: "restart" }),
      }),
    )
    expect(post.status).toBe(200)

    const look = new pg.Client({ connectionString: persistUrl })
    await look.connect()
    const parts = await look.query("select count(*)::int as n from app_snapshot_part")
    expect(Number(parts.rows[0].n)).toBeGreaterThan(1)
    await look.query("delete from app_snapshot")
    await look.end()

    rmSync(dbPath, { force: true })
    const restarted = await createFetch()
    const detail = await restarted(new Request(`http://local/api/accounts/${accountId}`))
    expect(detail.status).toBe(200)
    const body = (await detail.json()) as { contactPoints: { value: string }[] }
    expect(body.contactPoints.some((point) => point.value === "persist-now@example.com")).toBe(true)

    const corrupt = new pg.Client({ connectionString: persistUrl })
    await corrupt.connect()
    await corrupt.query("delete from app_snapshot_part")
    await corrupt.query("delete from app_snapshot_meta")
    await corrupt.query("delete from app_snapshot")
    await corrupt.query("insert into app_snapshot (id, bytes, updated_at) values (1, $1, now())", [Buffer.from("x".repeat(200))])
    await corrupt.end()
    rmSync(dbPath, { force: true })
    await createFetch()
    const after = new pg.Client({ connectionString: persistUrl })
    await after.connect()
    const size = await after.query("select octet_length(bytes) as n from app_snapshot where id = 1")
    const meta = await after.query("select count(*)::int as n from app_snapshot_meta")
    await after.end()
    expect(Number(size.rows[0].n)).toBe(200)
    expect(Number(meta.rows[0].n)).toBe(0)
  } finally {
    rmSync(dir, { recursive: true, force: true })
    for (const [key, value] of Object.entries(prev)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
}, 90_000)
