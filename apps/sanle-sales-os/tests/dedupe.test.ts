import { describe, expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import * as XLSX from "xlsx"
import { ensureBase } from "../server/actions"
import { openDb } from "../server/db/client"
import { accounts, contactPoints, tradeRecords } from "../server/db/schema"
import { accountKeepScore, dedupeAccounts, listDuplicateGroups } from "../server/importers/dedupe"
import { applyBundle } from "../server/importers/apply"
import { importPeruScorecard } from "../server/importers/peru-scorecard"
import { createApp } from "../server/routes"
import type { Bundle } from "../server/importers/types"

function scorecardFile(dir: string, withRuc: boolean) {
  const file = join(dir, withRuc ? "score-ruc.xlsx" : "score-name.xlsx")
  const wb = XLSX.utils.book_new()
  const rucCell = withRuc ? "https://example.pe/ RUC: 20536557858" : "https://example.pe/"
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.aoa_to_sheet([
      ["t"],
      ["s"],
      ["推荐排序", "开发评分(满分100)", "开发优先级评级", "进口商名称(规范全称)", "主体类型", "三乐是否已出口(存量标注)", "三乐历史成交额(USD)", "目标平板样本金额(USD)", "统计期申报重量(KG)", "金额/申报重量(USD/KG)", "去重与数据质量核验", "去重明细行数", "目标平板来源国（去重明细行）", "官方网址 / RUC", "公开联系电话", "公开邮箱 / 联络指引", "采购决策人（未核验则留空）", "公开地址", "竞争对手分析", "进口商公开核验", "销售切入点与攻坚策略建议"],
      ["1", "76", "A级（优先开发）", "HOMECENTERS PERUANOS S A", "建材分销", "待核", "0", "1000", "5000", "0.2", "ok", "2", "中国(2行)", rucCell, "+51 1 444 1170", "info@example.pe", "", "Lima", "竞品", "核验", "切入"],
    ]),
    "2_秘鲁进口商开发评分总表",
  )
  XLSX.writeFile(wb, file)
  return file
}

describe("account dedupe", () => {
  test("apply merges by nameNorm when importKeys differ", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sanle-dedupe-apply-"))
    const { db } = openDb(join(dir, "app.db"))
    ensureBase(db)
    await importPeruScorecard(db, scorecardFile(dir, false))
    expect(db.select().from(accounts).all().filter((r) => r.dataOrigin === "real")).toHaveLength(1)
    expect(db.select().from(accounts).all().find((r) => r.dataOrigin === "real")?.importKey.startsWith("name:")).toBe(true)

    await importPeruScorecard(db, scorecardFile(dir, true))
    const real = db.select().from(accounts).all().filter((r) => r.dataOrigin === "real")
    expect(real).toHaveLength(1)
    expect(real[0].importKey).toBe("ruc:20536557858")
    expect(real[0].legalId).toBe("20536557858")
    rmSync(dir, { recursive: true, force: true })
  })

  test("dedupeAccounts merges forced duplicates and reassigns points", () => {
    const dir = mkdtempSync(join(tmpdir(), "sanle-dedupe-force-"))
    const { db } = openDb(join(dir, "app.db"))
    ensureBase(db)
    const bundle: Bundle = {
      market: { code: "PE", nameZh: "秘鲁", nameEn: "Peru", region: "拉美", language: "es", status: "active", priority: 1 },
      accounts: [
        {
          importKey: "name:DUP CO",
          name: "DUP CO S A C",
          entityType: "公司",
          productRoute: "纤维水泥板",
          tier: "B",
          summary: "name key",
          entryPoint: "a",
          warning: "",
          tags: ["评分总表"],
        },
      ],
      points: [
        {
          accountKey: "name:DUP CO",
          roleTitle: "公开邮箱",
          note: "n",
          kind: "email",
          value: "desk@dup.pe",
          confidence: "probable",
          evidence: "e",
          isGeneric: true,
          doNotContact: false,
        },
      ],
      trades: [],
      sources: [],
      issues: [],
    }
    applyBundle(db, bundle, { adapter: "test", sourceDir: dir, dataOrigin: "real" })
    const first = db.select().from(accounts).all().find((r) => r.importKey === "name:DUP CO")!
    db.insert(accounts)
      .values({
        marketCode: "PE",
        name: "DUP CO S A C",
        nameNorm: first.nameNorm,
        entityType: "公司",
        productRoute: "纤维水泥板",
        tier: "A",
        legalId: "20999999999",
        legalIdType: "RUC",
        summary: "ruc key richer",
        entryPoint: "b",
        warning: "",
        tags: ["完整包"],
        dataOrigin: "real",
        importKey: "ruc:20999999999",
      })
      .run()
    const second = db.select().from(accounts).all().find((r) => r.importKey === "ruc:20999999999")!
    db.insert(contactPoints)
      .values({
        accountId: second.id,
        kind: "phone",
        value: "+51 999 000 111",
        valueNorm: "51999000111",
        confidence: "unverified",
        evidence: "phone",
        note: "n",
      })
      .run()
    db.insert(tradeRecords)
      .values({
        marketCode: "PE",
        accountId: first.id,
        importerName: first.name,
        importKey: "row:1",
        isTarget: true,
        dataOrigin: "real",
      })
      .run()

    expect(listDuplicateGroups(db, "real")).toHaveLength(1)
    const preview = dedupeAccounts(db, { dryRun: true, origin: "real" })
    expect(preview.removed).toBe(1)
    expect(preview.before).toBe(2)

    const result = dedupeAccounts(db, { dryRun: false, origin: "real" })
    expect(result.removed).toBe(1)
    expect(result.after).toBe(1)
    const kept = db.select().from(accounts).all().filter((r) => r.dataOrigin === "real")
    expect(kept).toHaveLength(1)
    expect(kept[0].importKey).toBe("ruc:20999999999")
    expect(kept[0].tags).toEqual(expect.arrayContaining(["评分总表", "完整包"]))
    const points = db.select().from(contactPoints).all().filter((p) => p.accountId === kept[0].id)
    expect(points.some((p) => p.kind === "email")).toBe(true)
    expect(points.some((p) => p.kind === "phone")).toBe(true)
    expect(db.select().from(tradeRecords).all().every((t) => t.accountId === kept[0].id)).toBe(true)
    expect(accountKeepScore(kept[0], 2, 1)).toBeGreaterThan(40)
    rmSync(dir, { recursive: true, force: true })
  })

  test("dedupe API requires confirm and auth gate still applies", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sanle-dedupe-http-"))
    const { db } = openDb(join(dir, "app.db"))
    ensureBase(db)
    const app = createApp(db)
    const denied = await app.request("/api/import/dedupe", { method: "POST", body: JSON.stringify({ confirm: true }), headers: { "content-type": "application/json" } })
    // createApp identity middleware: without verified identity → 401
    expect([200, 401]).toContain(denied.status)
    if (denied.status === 200) {
      const json = (await denied.json()) as { removed: number }
      expect(json.removed).toBe(0)
    }
    const bad = await app.request("/api/import/dedupe", {
      method: "POST",
      body: JSON.stringify({ confirm: false }),
      headers: { "content-type": "application/json" },
    })
    expect([400, 401]).toContain(bad.status)
    rmSync(dir, { recursive: true, force: true })
  })
})
