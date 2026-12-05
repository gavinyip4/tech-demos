import { describe, expect, test } from "bun:test"
import { Database } from "bun:sqlite"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import pg from "pg"
import * as XLSX from "xlsx"
import { eq } from "drizzle-orm"
import { addContactPoint } from "../server/actions"
import { openDb } from "../server/db/client"
import { accounts, contactPoints, settings } from "../server/db/schema"
import { saveSqliteSnapshot } from "../server/db/snapshot"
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

    db.insert(accounts)
      .values({
        marketCode: "GH",
        name: "Accra Boards",
        nameNorm: "accra boards",
        importKey: "upload:accra",
        dataOrigin: "sample",
      })
      .run()
    db.insert(settings)
      .values({ key: "demoBriefVersion", value: "" })
      .onConflictDoUpdate({ target: settings.key, set: { value: "" } })
      .run()
    ensureSeed(db)
    expect(db.select().from(accounts).all().some((row) => row.importKey === "upload:accra")).toBe(true)
    expect(db.select().from(accounts).all().some((row) => row.importKey === "proof:cement")).toBe(true)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

describe.serial("postgres snapshot republish", () => {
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

test.skipIf(persistUrl === "")("seed on disk does not replace imported accounts, and a bad chunk checksum cannot save the demo over them", async () => {
  const dir = mkdtempSync(join(tmpdir(), "sanle-wipe-"))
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

    const opened = openDb(dbPath)
    ensureSeed(opened.db)
    expect(await saveSqliteSnapshot(dbPath, opened.sqlite)).toBe(true)
    for (const [marketCode, name] of [
      ["PE", "Proof Cement SAC"],
      ["GH", "Accra Board Ltd"],
      ["KE", "Nairobi Panels Ltd"],
    ] as const) {
      opened.db.insert(accounts).values({
        marketCode,
        name,
        nameNorm: name.toLowerCase(),
        importKey: `proof:${marketCode}`,
        dataOrigin: "real",
      }).run()
    }
    const peru = opened.db.select().from(accounts).all().find((row) => row.importKey === "proof:PE")
    if (!peru) throw new Error("missing peru account")
    addContactPoint(opened.db, peru.id, { kind: "email", value: "buyer@proof.example", confidence: "verified", note: "手工" })
    opened.db.insert(settings).values({ key: "pad", value: "x".repeat(600_000) }).run()
    expect(await saveSqliteSnapshot(dbPath, opened.sqlite)).toBe(true)
    opened.sqlite.close()

    const before = new pg.Client({ connectionString: persistUrl })
    await before.connect()
    const metaBefore = await before.query<{ nbytes: string; sha256: string; parts: number }>("select parts, nbytes::text, sha256 from app_snapshot_meta where id = 1")
    const legacyBefore = await before.query<{ n: string }>("select octet_length(bytes)::text as n from app_snapshot where id = 1")
    await before.end()
    const importedBytes = Number(metaBefore.rows[0].nbytes)
    const seedBytes = Number(legacyBefore.rows[0].n)
    expect(importedBytes).toBeGreaterThan(seedBytes)
    expect(seedBytes).toBeGreaterThan(0)

    rmSync(dbPath, { force: true })
    const seedFile = openDb(dbPath)
    ensureSeed(seedFile.db)
    expect(seedFile.db.select().from(accounts).all().some((row) => row.dataOrigin === "real")).toBe(false)
    seedFile.sqlite.close()

    const handler = await createFetch()
    const status = await handler(new Request("http://local/api/import/status"))
    expect(status.status).toBe(200)
    const counts = (await status.json()) as { realAccounts: number }
    expect(counts.realAccounts).toBe(3)
    const listed = await handler(new Request("http://local/api/accounts?origin=real"))
    const names = ((await listed.json()) as { name: string; marketCode: string }[]).map((row) => `${row.marketCode}:${row.name}`).sort()
    expect(names).toEqual(["GH:Accra Board Ltd", "KE:Nairobi Panels Ltd", "PE:Proof Cement SAC"])
    const peruId = ((await (await handler(new Request("http://local/api/accounts?origin=real"))).json()) as { id: string; marketCode: string }[]).find((row) => row.marketCode === "PE")?.id
    const detail = await handler(new Request(`http://local/api/accounts/${peruId}`))
    const detailBody = (await detail.json()) as { contactPoints: { value: string }[] }
    expect(detailBody.contactPoints.some((point) => point.value === "buyer@proof.example")).toBe(true)

    rmSync(dbPath, { force: true })
    const again = await createFetch()
    const againStatus = (await (await again(new Request("http://local/api/import/status"))).json()) as { realAccounts: number }
    expect(againStatus.realAccounts).toBe(3)

    const corrupt = new pg.Client({ connectionString: persistUrl })
    await corrupt.connect()
    await corrupt.query("update app_snapshot_meta set sha256 = 'deadbeef' where id = 1")
    await corrupt.end()
    rmSync(dbPath, { force: true })
    const wipedBoot = await createFetch()
    const served = (await (await wipedBoot(new Request("http://local/api/import/status"))).json()) as { realAccounts: number }
    expect(served.realAccounts).toBe(3)
    const beforePost = new pg.Client({ connectionString: persistUrl })
    await beforePost.connect()
    const metaProtected = await beforePost.query<{ sha256: string }>("select sha256 from app_snapshot_meta where id = 1")
    await beforePost.end()
    expect(metaProtected.rows[0].sha256).toBe("deadbeef")
    const post = await wipedBoot(new Request("http://local/api/views", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "boot-should-not-save", page: "accounts", filters: { tier: "A" } }),
    }))
    expect(post.status).toBe(200)
    await Bun.sleep(300)

    const after = new pg.Client({ connectionString: persistUrl })
    await after.connect()
    const metaAfter = await after.query<{ nbytes: string; sha256: string }>("select nbytes::text, sha256 from app_snapshot_meta where id = 1")
    const parts = await after.query<{ seq: number; hex: string }>("select seq, encode(bytes, 'hex') as hex from app_snapshot_part where id = 1 order by seq")
    await after.end()
    expect(metaAfter.rows[0].sha256).not.toBe("deadbeef")
    expect(Number(metaAfter.rows[0].nbytes)).toBeGreaterThan(seedBytes)
    const joined = Buffer.concat(parts.rows.map((row) => Buffer.from(row.hex, "hex")))
    const checkPath = join(dir, "kept.db")
    writeFileSync(checkPath, joined)
    const check = new Database(checkPath, { readonly: true })
    const kept = check.query("select market_code || ':' || name as name from accounts where data_origin = 'real' order by market_code").all() as { name: string }[]
    const email = check.query("select value from contact_points where value = 'buyer@proof.example'").get() as { value: string } | null
    check.close()
    expect(kept.map((row) => row.name)).toEqual(["GH:Accra Board Ltd", "KE:Nairobi Panels Ltd", "PE:Proof Cement SAC"])
    expect(email?.value).toBe("buyer@proof.example")
  } finally {
    rmSync(dir, { recursive: true, force: true })
    for (const [key, value] of Object.entries(prev)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
}, 90_000)

test.skipIf(persistUrl === "")("an import still sticks when the stored snapshot cannot be opened", async () => {
  const dir = mkdtempSync(join(tmpdir(), "sanle-import-stick-"))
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
  try {
    const client = new pg.Client({ connectionString: persistUrl })
    await client.connect()
    await client.query("drop table if exists app_snapshot_part, app_snapshot_meta, app_snapshot")
    await client.end()

    const opened = openDb(dbPath)
    ensureSeed(opened.db)
    opened.db.insert(accounts).values({
      marketCode: "PE",
      name: "Unreadable Peru SAC",
      nameNorm: "unreadable peru sac",
      importKey: "proof:unreadable",
      dataOrigin: "real",
    }).run()
    opened.db.insert(settings).values({ key: "pad", value: "y".repeat(600_000) }).run()
    expect(await saveSqliteSnapshot(dbPath, opened.sqlite)).toBe(true)
    opened.sqlite.close()

    const corrupt = new pg.Client({ connectionString: persistUrl })
    await corrupt.connect()
    await corrupt.query("update app_snapshot_part set bytes = decode('787878', 'hex') where id = 1 and seq = 0")
    await corrupt.query("update app_snapshot_meta set sha256 = 'deadbeef' where id = 1")
    const before = await corrupt.query<{ sha256: string; nbytes: string }>("select sha256, nbytes::text from app_snapshot_meta where id = 1")
    await corrupt.end()
    expect(before.rows[0].sha256).toBe("deadbeef")

    rmSync(dbPath, { force: true })
    const handler = await createFetch()
    const empty = (await (await handler(new Request("http://local/api/import/status"))).json()) as { realAccounts: number }
    expect(empty.realAccounts).toBe(0)
    const view = await handler(new Request("http://local/api/views", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "must-not-replace", page: "accounts", filters: {} }),
    }))
    expect(view.status).toBe(200)
    const held = new pg.Client({ connectionString: persistUrl })
    await held.connect()
    const heldMeta = await held.query<{ sha256: string }>("select sha256 from app_snapshot_meta where id = 1")
    await held.end()
    expect(heldMeta.rows[0].sha256).toBe("deadbeef")

    const sheet = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(sheet, XLSX.utils.json_to_sheet([{
      客户ID: "GH-202",
      市场代码: "GH",
      "国家/地区": "加纳",
      公司名称: "HTTP GLOBAL GH",
      "客户类型/主体": "建材",
      客户等级: "C级",
      综合评分: "40",
      背调灯号: "yellow",
      跟进阶段: "待开发",
      邮箱: "http@example.gh",
    }]), "客户总表")
    const file = join(dir, "三乐_全球客户_测试.xlsx")
    XLSX.writeFile(sheet, file)
    const body = new FormData()
    body.set("file", new File([Bun.file(file)], "三乐_全球客户_测试.xlsx"))
    const uploaded = await handler(new Request("http://local/api/import/global", { method: "POST", body }))
    expect(uploaded.status).toBe(200)
    const sameProcess = (await (await handler(new Request("http://local/api/import/status"))).json()) as { realAccounts: number }
    expect(sameProcess.realAccounts).toBeGreaterThan(0)

    rmSync(dbPath, { force: true })
    const again = await createFetch()
    const listed = (await (await again(new Request("http://local/api/accounts?origin=real"))).json()) as { name: string }[]
    expect(listed.map((row) => row.name)).toContain("HTTP GLOBAL GH")
    const after = new pg.Client({ connectionString: persistUrl })
    await after.connect()
    const meta = await after.query<{ sha256: string }>("select sha256 from app_snapshot_meta where id = 1")
    await after.end()
    expect(meta.rows[0].sha256).not.toBe("deadbeef")
  } finally {
    rmSync(dir, { recursive: true, force: true })
    for (const [key, value] of Object.entries(prev)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
}, 90_000)
})
