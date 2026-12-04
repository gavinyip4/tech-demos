import { describe, expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import * as XLSX from "xlsx"
import { ensureBase } from "../server/actions"
import { openDb } from "../server/db/client"
import { accounts, contactPoints, tradeRecords } from "../server/db/schema"
import { importGlobalCrm, isGlobalCrmWorkbook } from "../server/importers/global-crm"
import { importPeruScorecard, isPeruScorecardWorkbook } from "../server/importers/peru-scorecard"
import { createApp } from "../server/routes"

describe("client workbook importers", () => {
  test("peru scorecard workbook maps A/B rows and public contacts only", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sanle-score-"))
    const file = join(dir, "秘鲁_模板重排版.xlsx")
    const wb = XLSX.utils.book_new()
    const rows = [
      ["标题"],
      ["说明"],
      ["推荐排序", "开发评分(满分100)", "开发优先级评级", "进口商名称(规范全称)", "主体类型", "三乐是否已出口(存量标注)", "三乐历史成交额(USD)", "目标平板样本金额(USD)", "统计期申报重量(KG)", "金额/申报重量(USD/KG)", "去重与数据质量核验", "去重明细行数", "目标平板来源国（去重明细行）", "官方网址 / RUC", "公开联系电话", "公开邮箱 / 联络指引", "采购决策人（未核验则留空）", "公开地址", "竞争对手分析", "进口商公开核验", "销售切入点与攻坚策略建议"],
      ["1", "76", "A级（优先开发）", "EXAMPLE PERU SAC", "建材分销", "待核", "0", "1000", "5000", "0.2", "ok", "2", "中国(2行)", "https://example.pe/ RUC: 20536557858", "+51 1 444 1170", "info@example.pe", "", "Lima", "竞品说明", "核验说明", "切入点"],
      ["2", "40", "C级（观察）", "OBSERVE PERU EIRL", "观察", "待核", "0", "100", "200", "0.5", "ok", "1", "智利(1行)", "RUC: 20607262978", "", "官网询价渠道", "", "Cusco", "", "观察", "观察"],
    ]
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), "2_秘鲁进口商开发评分总表")
    XLSX.writeFile(wb, file)
    expect(isPeruScorecardWorkbook(file)).toBe(true)
    const { db } = openDb(join(dir, "app.db"))
    ensureBase(db)
    const result = await importPeruScorecard(db, file)
    expect(result.accounts).toBe(2)
    expect(result.trades).toBe(0)
    expect(result.points).toBeGreaterThanOrEqual(2)
    const stored = db.select().from(accounts).all().filter((row) => row.marketCode === "PE" && row.dataOrigin === "real")
    expect(stored).toHaveLength(2)
    expect(stored.find((row) => row.name === "EXAMPLE PERU SAC")?.tier).toBe("A")
    expect(stored.find((row) => row.name === "EXAMPLE PERU SAC")?.legalId).toBe("20536557858")
    const mails = db.select().from(contactPoints).all().filter((p) => p.kind === "email")
    expect(mails.some((p) => p.value === "info@example.pe")).toBe(true)
    expect(mails.every((p) => p.confidence !== "verified")).toBe(true)
    rmSync(dir, { recursive: true, force: true })
  })

  test("global crm workbook imports GH/KE accounts and trade rows", () => {
    const dir = mkdtempSync(join(tmpdir(), "sanle-global-"))
    const file = join(dir, "三乐_全球客户_测试.xlsx")
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet([
        {
          客户ID: "GH-101",
          市场代码: "GH",
          "国家/地区": "加纳",
          公司名称: "GLOBAL SAMPLE GHANA LTD",
          "客户类型/主体": "建材",
          客户等级: "B级（高潜力）",
          综合评分: "60",
          背调灯号: "green",
          跟进阶段: "待开发",
          首批20: "True",
          进口票数: "2",
          进口重量KG: "1000",
          进口CIF金额USD: "200",
          最近采购日期: "2026-04-01",
          来源国与票数: "中国(2票)",
          "出口商/品牌/规格与竞品证据": "证据",
          公司与风险背调: "绿灯说明",
          开发切入点: "切入",
          邮箱: "desk@globalsample.gh",
          "电话/WhatsApp": "+233 201234567",
          "官网/税号": "https://globalsample.gh/",
          地址: "Accra",
          "Source Name": "测试",
          "Source URL": "",
          数据截止: "2026-10-31",
        },
        {
          客户ID: "KE-101",
          市场代码: "KE",
          "国家/地区": "肯尼亚",
          公司名称: "GLOBAL SAMPLE KENYA LTD",
          "客户类型/主体": "建材",
          客户等级: "D级（培育）",
          综合评分: "30",
          背调灯号: "yellow",
          跟进阶段: "待开发",
          首批20: "",
          进口票数: "1",
          进口重量KG: "500",
          进口CIF金额USD: "80",
          最近采购日期: "2026-05-01",
          来源国与票数: "泰国(1票)",
          "出口商/品牌/规格与竞品证据": "证据",
          公司与风险背调: "黄灯",
          开发切入点: "切入",
          邮箱: "info@globalsample.ke",
          "电话/WhatsApp": "",
          "官网/税号": "",
          地址: "Nairobi",
          "Source Name": "测试",
          "Source URL": "",
          数据截止: "2026-10-31",
        },
      ]),
      "客户总表",
    )
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet([
        {
          源行号: "3",
          日期: "2026-04-01",
          进口商: "GLOBAL SAMPLE GHANA LTD",
          出口商: "EXPORT CO",
          原产国: "中国",
          产品描述: "FIBER CEMENT BOARD 8MM 1200X2400",
          HS编码: "681182",
          数量: "100",
          数量单位: "KGM",
          重量: "1000",
          重量单位: "KGM",
          "金额(USD)": "200",
          数量单价: "2",
          重量单价: "0.2",
          起运港: "UNKNOWN",
          卸货港: "TEMA",
        },
      ]),
      "加纳交易明细",
    )
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet([]), "肯尼亚交易明细")
    XLSX.writeFile(wb, file)
    expect(isGlobalCrmWorkbook(file)).toBe(true)
    const { db } = openDb(join(dir, "app.db"))
    ensureBase(db)
    const result = importGlobalCrm(db, file)
    expect(result.markets.map((m) => m.code).sort()).toEqual(["GH", "KE"])
    const gh = result.markets.find((m) => m.code === "GH")
    expect(gh).toMatchObject({ accounts: 1, points: 2, trades: 1 })
    const keAccount = db.select().from(accounts).all().find((row) => row.importKey === "KE-101")
    expect(keAccount?.tier).toBe("C")
    expect(keAccount?.tags).toContain("原D级")
    expect(db.select().from(tradeRecords).all().length).toBe(1)
    expect(db.select().from(contactPoints).all().every((p) => p.confidence !== "verified")).toBe(true)
    rmSync(dir, { recursive: true, force: true })
  })

  test("upload routes accept synthetic scorecard and global workbooks", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sanle-http-xlsx-"))
    const score = join(dir, "秘鲁_模板重排版.xlsx")
    const global = join(dir, "三乐_全球客户_测试.xlsx")
    const scoreWb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(
      scoreWb,
      XLSX.utils.aoa_to_sheet([
        ["t"],
        ["s"],
        ["推荐排序", "开发评分(满分100)", "开发优先级评级", "进口商名称(规范全称)", "主体类型", "三乐是否已出口(存量标注)", "三乐历史成交额(USD)", "目标平板样本金额(USD)", "统计期申报重量(KG)", "金额/申报重量(USD/KG)", "去重与数据质量核验", "去重明细行数", "目标平板来源国（去重明细行）", "官方网址 / RUC", "公开联系电话", "公开邮箱 / 联络指引", "采购决策人（未核验则留空）", "公开地址", "竞争对手分析", "进口商公开核验", "销售切入点与攻坚策略建议"],
        ["1", "50", "B级（跟进开发）", "HTTP PERU SAC", "建材", "待核", "0", "10", "20", "0.5", "ok", "1", "中国(1行)", "RUC: 20123456789", "", "a@http.pe", "", "Lima", "", "", "试"],
      ]),
      "2_秘鲁进口商开发评分总表",
    )
    XLSX.writeFile(scoreWb, score)
    const globalWb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(
      globalWb,
      XLSX.utils.json_to_sheet([
        {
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
        },
      ]),
      "客户总表",
    )
    XLSX.writeFile(globalWb, global)

    const { db } = openDb(join(dir, "app.db"))
    const app = createApp(db)

    const peruBody = new FormData()
    peruBody.set("file", new File([Bun.file(score)], "秘鲁_模板重排版.xlsx"))
    const peruRes = await app.request("/api/import/peru", { method: "POST", body: peruBody })
    expect(peruRes.status).toBe(200)
    const peruJson = await peruRes.json() as { accounts: number; trades: number }
    expect(peruJson.accounts).toBe(1)
    expect(peruJson.trades).toBe(0)
    expect(JSON.stringify(peruJson)).not.toContain("a@http.pe")

    const globalBody = new FormData()
    globalBody.set("file", new File([Bun.file(global)], "三乐_全球客户_测试.xlsx"))
    const globalRes = await app.request("/api/import/global", { method: "POST", body: globalBody })
    expect(globalRes.status).toBe(200)
    const globalJson = await globalRes.json() as { markets: { code: string; accounts: number }[] }
    expect(globalJson.markets[0]).toMatchObject({ code: "GH", accounts: 1 })
    expect(JSON.stringify(globalJson)).not.toContain("http@example.gh")

    rmSync(dir, { recursive: true, force: true })
  })
})
