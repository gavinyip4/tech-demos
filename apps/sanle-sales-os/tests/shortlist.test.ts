import { execFileSync } from "node:child_process"
import { describe, expect, test } from "bun:test"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import * as XLSX from "xlsx"
import { ensureBase } from "../server/actions"
import { openDb } from "../server/db/client"
import { accounts, contactPoints, settings } from "../server/db/schema"
import { shortlistConfidence, importShortlist } from "../server/importers/shortlist"
import { createApp } from "../server/routes"

describe("shortlist confidence", () => {
  test("a public inbox is not a verified personal buyer", () => {
    const pub = shortlistConfidence("公司公共邮箱；非某人个人邮箱")
    const named = shortlistConfidence("具名工作邮箱；公开文件支持")
    const site = shortlistConfidence("官网公开具名工作邮箱")
    expect(pub).toEqual({ confidence: "probable", isGeneric: true })
    expect(named).toEqual({ confidence: "probable", isGeneric: false })
    expect(site).toEqual({ confidence: "probable", isGeneric: false })
    expect(pub.confidence).not.toBe("verified")
  })

  test("import keeps human approval and does not enable external send", () => {
    const dir = mkdtempSync(join(tmpdir(), "sanle-short-"))
    const file = join(dir, "开发信导入.xlsx")
    const wb = XLSX.utils.book_new()
    const sheet = XLSX.utils.json_to_sheet([
      row("GH-001", "Example Ghana", "加纳", "Ada Public", "Buyer", "desk@example.com", "公司公共邮箱；非 Ada 个人邮箱", "1"),
      row("GH-001", "Example Ghana", "加纳", "Bo Backup", "Manager", "bo@example.com", "具名工作邮箱；公开文件支持", "2"),
      row("KE-001", "Example Kenya", "肯尼亚", "Cia Named", "Buyer", "cia@example.com", "官网公开具名工作邮箱", "1"),
    ])
    XLSX.utils.book_append_sheet(wb, sheet, "开发信导入")
    XLSX.writeFile(wb, file)
    const { db } = openDb(join(dir, "app.db"))
    ensureBase(db)
    const result = importShortlist(db, file)
    expect(result.externalSendEnabled).toBe(false)
    expect(result.markets.map((item) => item.code).sort()).toEqual(["GH", "KE"])
    const gh = result.markets.find((item) => item.code === "GH")
    expect(gh).toMatchObject({ accounts: 1, points: 2, verified: 0, generic: 1, backupHeld: 1 })
    const stored = db.select().from(contactPoints).all()
    expect(stored.every((point) => point.confidence !== "verified")).toBe(true)
    expect(stored.find((point) => point.value === "desk@example.com")).toMatchObject({ confidence: "probable", isGeneric: true, doNotContact: false })
    expect(stored.find((point) => point.value === "bo@example.com")?.doNotContact).toBe(true)
    const account = db.select().from(accounts).all().find((item) => item.importKey === "GH-001")
    expect(account?.stockCheck).toBe("pending")
    expect(account?.warning).not.toContain("@")
    expect(db.select().from(settings).all().find((item) => item.key === "externalSendEnabled")?.value).toBe(false)
    rmSync(dir, { recursive: true, force: true })
  })

  test("upload route accepts the workbook and returns counts only", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sanle-http-"))
    const file = join(dir, "开发信导入.xlsx")
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet([
      row("GH-002", "Example Upload", "加纳", "Dana", "Buyer", "dana@example.com", "公司公共邮箱", "1"),
    ]), "开发信导入")
    XLSX.writeFile(wb, file)
    const { db } = openDb(join(dir, "app.db"))
    const app = createApp(db)
    const body = new FormData()
    body.set("file", new File([Bun.file(file)], "开发信导入.xlsx"))
    const res = await app.request("/api/import/shortlist", { method: "POST", body })
    expect(res.status).toBe(200)
    const json = await res.json() as { markets: { code: string; accounts: number; verified: number }[] }
    expect(json.markets[0]).toMatchObject({ code: "GH", accounts: 1, verified: 0 })
    expect(JSON.stringify(json)).not.toContain("dana@example.com")
    rmSync(dir, { recursive: true, force: true })
  })

  test("a shortlist zip uploads and a path escape is refused", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sanle-zip-"))
    const xlsx = join(dir, "开发信导入.xlsx")
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet([
      row("KE-009", "Example Zip", "肯尼亚", "Eve", "Buyer", "eve@example.com", "公司公共邮箱", "1"),
    ]), "开发信导入")
    XLSX.writeFile(wb, xlsx)
    const zip = join(dir, "pack.zip")
    execFileSync("zip", ["-j", zip, xlsx])
    const { db } = openDb(join(dir, "app.db"))
    const app = createApp(db)
    const body = new FormData()
    body.set("file", new File([Bun.file(zip)], "pack.zip"))
    const res = await app.request("/api/import/shortlist", { method: "POST", body })
    expect(res.status).toBe(200)
    const json = await res.json() as { markets: { code: string; verified: number }[] }
    expect(json.markets[0]).toMatchObject({ code: "KE", verified: 0 })

    const evil = join(dir, "evil.zip")
    writeFileSync(join(dir, "note.txt"), "nope")
    execFileSync("python3", ["-c", "import zipfile,sys; z=zipfile.ZipFile(sys.argv[1],'w'); z.write(sys.argv[2], '../note.txt')" , evil, join(dir, "note.txt")])
    const bad = new FormData()
    bad.set("file", new File([Bun.file(evil)], "evil.zip"))
    const refused = await app.request("/api/import/shortlist", { method: "POST", body: bad })
    expect(refused.status).toBe(400)
    rmSync(dir, { recursive: true, force: true })
  })

  test("unknown api routes return json 404 instead of plain text", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sanle-404-"))
    const { db } = openDb(join(dir, "app.db"))
    const res = await createApp(db).request("/api/import/missing", { method: "POST", body: new FormData() })
    expect(res.status).toBe(404)
    expect(res.headers.get("content-type") ?? "").toContain("application/json")
    expect(await res.json()).toEqual({ error: "找不到接口" })
    rmSync(dir, { recursive: true, force: true })
  })

  test("the server-path import is off when a database url is set", async () => {
    const previous = process.env.DATABASE_URL
    process.env.DATABASE_URL = "postgres://example.invalid/sanle"
    try {
      const dir = mkdtempSync(join(tmpdir(), "sanle-local-"))
      const { db } = openDb(join(dir, "app.db"))
      const res = await createApp(db).request("/api/import/local-pack", { method: "POST" })
      expect(res.status).toBe(404)
      rmSync(dir, { recursive: true, force: true })
    } finally {
      if (previous === undefined) delete process.env.DATABASE_URL
      else process.env.DATABASE_URL = previous
    }
  })
})

function row(id: string, company: string, country: string, name: string, title: string, email: string, recipient: string, order: string) {
  return {
    customerId: id,
    company,
    country,
    contact_name: name,
    contact_title: title,
    to: email,
    recipient_type: recipient,
    channel: "email",
    contact_order: order,
    record_status: "READY_FOR_DRAFT",
    approval_gate: "HUMAN_REQUIRED",
    external_send_enabled: "FALSE",
    role_angle: "Ask who buys boards.",
    existing_ai_hook: "Ask which thickness they reorder.",
    caution: "Do not treat the inbox as a person.",
    "Source Name": "Example site",
    "Source URL": "https://example.com/about",
    verified_on: "2026-12-02",
  }
}
