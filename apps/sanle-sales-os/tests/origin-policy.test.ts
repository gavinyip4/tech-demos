import { afterEach, describe, expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { openDb } from "../server/db/client"
import { effectiveOrigin } from "../server/origin-policy"
import { ensureSeed } from "../server/seed"
import { accounts } from "../server/db/schema"
import { importBundleDir } from "../server/importers/bundle"
import { accountCards } from "../server/queries"
import { resolve } from "node:path"

const sampleDir = resolve(import.meta.dirname, "../sample-data/demo")

describe("customers-only hosted policy", () => {
  const env = { VERCEL: process.env.VERCEL, CURSOR_APP_ID: process.env.CURSOR_APP_ID }

  afterEach(() => {
    process.env.VERCEL = env.VERCEL
    process.env.CURSOR_APP_ID = env.CURSOR_APP_ID
  })

  test("effectiveOrigin ignores sample on hosted", () => {
    process.env.VERCEL = "1"
    delete process.env.CURSOR_APP_ID
    expect(effectiveOrigin("sample")).toBe("real")
    expect(effectiveOrigin("real")).toBe("real")
    expect(effectiveOrigin(undefined)).toBe("real")
  })

  test("effectiveOrigin respects query locally", () => {
    delete process.env.VERCEL
    delete process.env.CURSOR_APP_ID
    expect(effectiveOrigin("sample")).toBe("sample")
    expect(effectiveOrigin("real")).toBe("real")
  })

  test("hosted ensureSeed does not load demo bundle", () => {
    process.env.VERCEL = "1"
    const dir = mkdtempSync(join(tmpdir(), "sanle-hosted-seed-"))
    try {
      const { db } = openDb(join(dir, "app.db"))
      ensureSeed(db)
      expect(db.select().from(accounts).all().filter((row) => row.dataOrigin === "sample")).toHaveLength(0)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test("hosted listing ignores sample rows even when client sends origin=sample", () => {
    const dir = mkdtempSync(join(tmpdir(), "sanle-hosted-api-"))
    try {
      const { db } = openDb(join(dir, "app.db"))
      delete process.env.VERCEL
      delete process.env.CURSOR_APP_ID
      importBundleDir(db, sampleDir, "sample")
      expect(db.select().from(accounts).all().some((row) => row.dataOrigin === "sample")).toBe(true)
      expect(accountCards(db, effectiveOrigin("sample")).length).toBeGreaterThan(0)
      process.env.VERCEL = "1"
      expect(accountCards(db, effectiveOrigin("sample"))).toHaveLength(0)
    } finally {
      rmSync(dir, { recursive: true, force: true })
      process.env.VERCEL = env.VERCEL
      process.env.CURSOR_APP_ID = env.CURSOR_APP_ID
    }
  })
})