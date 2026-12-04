import { describe, expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { openDb } from "../server/db/client"
import { accounts } from "../server/db/schema"
import { accountCards, accountPriceHistory } from "../server/queries"
import { createApp } from "../server/routes"
import { historyNote } from "../src/lib/quote-history"

describe("quote price history", () => {
  test("reads one account without scanning the whole import table", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sanle-prices-"))
    try {
      const { db, sqlite } = openDb(join(dir, "app.db"))
      const buyer = db.insert(accounts).values({
        marketCode: "PE",
        name: "历史价客户",
        nameNorm: "历史价客户",
        importKey: "prices:buyer",
        dataOrigin: "real",
      }).returning().get()
      const other = db.insert(accounts).values({
        marketCode: "PE",
        name: "其他客户",
        nameNorm: "其他客户",
        importKey: "prices:other",
        dataOrigin: "real",
      }).returning().get()

      const insert = sqlite.prepare(
        `insert into trade_records (
          id, market_code, account_id, importer_name, date, exporter, origin, description,
          qty, unit, amount_usd, unit_price_usd, trade_term, thickness_mm, length_mm, width_mm,
          is_target, is_duplicate, data_origin, import_key
        ) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      const write = sqlite.transaction((extra: number) => {
        insert.run(
          "px-1", "PE", buyer.id, buyer.name, "2024-06-01", "MILL A", "中国", "fiber cement 6mm 1220x2440",
          100, "M2", 1200, 12, "FOB", 6, 2440, 1220, 1, 0, "real", "px-1",
        )
        insert.run(
          "px-2", "PE", buyer.id, buyer.name, "2024-08-01", "MILL B", "中国", "fiber cement 8mm 1220x2440",
          40, "M2", 800, 20, "CIF", 8, 2440, 1220, 1, 0, "real", "px-2",
        )
        insert.run(
          "px-0", "PE", buyer.id, buyer.name, "2024-01-01", "MILL C", "中国", "no money",
          10, "M2", 0, 0, null, 6, 2440, 1220, 1, 0, "real", "px-0",
        )
        insert.run(
          "px-dup", "PE", buyer.id, buyer.name, "2024-09-01", "MILL D", "中国", "duplicate",
          10, "M2", 500, 50, "FOB", 6, 2440, 1220, 1, 1, "real", "px-dup",
        )
        for (let i = 0; i < extra; i++) {
          insert.run(
            `noise-${i}`, "PE", other.id, other.name, "2023-01-01", "OTHER", "巴西", "noise row ".repeat(8),
            1, "KGM", 10, 10, "FOB", null, null, null, 1, 0, "real", `noise-${i}`,
          )
        }
      })
      write(20_000)

      const started = performance.now()
      const history = accountPriceHistory(db, buyer.id)
      const elapsed = performance.now() - started
      expect(history).not.toBeNull()
      expect(history!.chinaPrices.note.startsWith("中国原产 3 票")).toBe(true)
      expect(history!.chinaPrices.withPrice).toBe(2)
      expect(history!.chinaPrices.lines.some((line) => line.exporter === "OTHER")).toBe(false)
      expect(history!.chinaPrices.lines.some((line) => line.exporter === "MILL D")).toBe(false)
      expect(elapsed).toBeLessThan(1_500)

      const listStarted = performance.now()
      const cards = accountCards(db, "real")
      expect(cards.some((card) => card.id === buyer.id)).toBe(true)
      expect(performance.now() - listStarted).toBeLessThan(1_500)

      const app = createApp(db)
      const res = await app.request(`/api/accounts/${buyer.id}/prices`)
      expect(res.status).toBe(200)
      const body = await res.json() as { chinaPrices: { note: string } }
      expect(body.chinaPrices.note.startsWith("中国原产 3 票")).toBe(true)
      const missing = await app.request("/api/accounts/missing-account/prices")
      expect(missing.status).toBe(404)
      expect(await missing.json()).toEqual({ error: "找不到客户" })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test("a failed history read is not shown as still loading", () => {
    expect(historyNote(
      { isError: false, isPending: false, error: null },
      { isError: true, error: new Error("读取导入记录超时，请稍后重试") },
      true,
    )).toBe("读取导入记录超时，请稍后重试")
    expect(historyNote(
      { isError: false, isPending: true, error: null },
      { isError: false, error: null },
      false,
    )).toBe("正在读导入记录…")
    expect(historyNote(
      { isError: false, isPending: false, error: null },
      { isError: false, error: null, data: { chinaPrices: { note: "中国原产 3 票。" } } },
      true,
    )).toBe("中国原产 3 票。")
    expect(historyNote(
      { isError: false, isPending: false, error: null },
      { isError: false, error: null },
      false,
    )).toBe("没有可选客户，读不了历史采购价。")
  })
})
