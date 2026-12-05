import { readFileSync } from "node:fs"
import { join } from "node:path"
import type { Db } from "../db/client"
import type { AccountStats, Confidence, ContactKind, Light, Tier } from "../db/schema"
import { parseSpec } from "../domain/account-intel"
import { normalizeTradeUnit } from "./units"
import { applyBundle } from "./apply"
import { csvObjects } from "./names"
import type { Bundle } from "./types"

const TIERS = new Set(["A", "B", "C", "X"])
const LIGHTS = new Set(["绿", "黄", "红"])
const KINDS = new Set(["email", "phone", "whatsapp", "web"])
const CONF = new Set(["verified", "probable", "unverified"])

export function readBundle(dir: string): Bundle {
  const market = JSON.parse(readFileSync(join(dir, "market.json"), "utf8")) as Bundle["market"]
  const accounts = csvObjects(readFileSync(join(dir, "accounts.csv"), "utf8")).map((r) => {
    const tier = (TIERS.has(r.tier) ? r.tier : "C") as Tier
    const light = LIGHTS.has(r.light) ? (r.light as Light) : null
    const stats: AccountStats | null = r.records
      ? {
          records: Number(r.records) || 0,
          targetRecords: Number(r.records) || 0,
          usd: Number(r.usd) || 0,
          kg: Number(r.kg) || 0,
          lastDate: r.last_date || null,
          firstDate: r.first_date || null,
          chinaRecords: Number(r.china_records) || 0,
          origins: (r.origins || "").split(";").filter(Boolean),
          activeDays: Number(r.active_days) || 0,
        }
      : null
    return {
      importKey: r.import_key,
      name: r.name,
      legalId: r.legal_id || null,
      legalIdType: r.legal_id_type || null,
      entityType: r.entity_type || "",
      productRoute: r.product_route || "",
      website: r.website || null,
      address: r.address || null,
      city: r.city || null,
      tier,
      ratingRaw: r.rating_raw || null,
      tierLegacy: r.tier_legacy || null,
      score: r.score ? Number(r.score) : null,
      light,
      summary: r.summary || "",
      entryPoint: r.entry_point || "",
      warning: r.warning || "",
      tags: (r.tags || "").split(";").filter(Boolean),
      stats,
    }
  })
  const points = csvObjects(readFileSync(join(dir, "contacts.csv"), "utf8")).map((r) => ({
    accountKey: r.account_key,
    roleTitle: r.role || "公司入口",
    note: r.note || "",
    kind: (KINDS.has(r.kind) ? r.kind : "email") as ContactKind,
    value: r.value,
    confidence: (CONF.has(r.confidence) ? r.confidence : "unverified") as Confidence,
    evidence: r.evidence || "",
    isGeneric: r.is_generic === "1",
    sourceUrl: r.source_url || null,
    sourceName: r.source_name || null,
    doNotContact: r.do_not_contact === "1",
    checkedAt: r.checked_at || null,
  }))
  let trades: Bundle["trades"] = []
  try {
    trades = csvObjects(readFileSync(join(dir, "trade.csv"), "utf8")).map((r, i) => ({
      importKey: r.import_key || `row-${i + 1}`,
      accountKey: r.account_key || null,
      importerName: r.importer || "",
      date: r.date || null,
      exporter: r.exporter || null,
      origin: r.origin || null,
      description: r.description || null,
      hs: r.hs || null,
      qty: optionalNum(r.qty),
      unit: normalizeTradeUnit(r.unit),
      weightKg: optionalNum(r.weight_kg),
      amountUsd: optionalNum(r.amount_usd),
      unitPriceUsd: optionalNum(r.unit_price_usd),
      weightPriceUsd: optionalNum(r.weight_price_usd),
      tradeTerm: r.trade_term || null,
      ...filledSpec(r.description || "", r),
      dischargePort: r.discharge_port || null,
      category: r.category || null,
      isTarget: r.is_target !== "0",
      isDuplicate: r.is_duplicate === "1",
      anomaly: r.anomaly || null,
    }))
  } catch {
    trades = []
  }
  return { market, accounts, points, trades, sources: [], issues: [] }
}

function optionalNum(value: string | undefined): number | null {
  if (value == null || value.trim() === "") return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

function filledSpec(description: string, row: Record<string, string>) {
  const parsed = parseSpec(description)
  return {
    thicknessMm: optionalNum(row.thickness_mm) ?? parsed.thicknessMm,
    lengthMm: optionalNum(row.length_mm) ?? parsed.lengthMm,
    widthMm: optionalNum(row.width_mm) ?? parsed.widthMm,
  }
}

export function importBundleDir(db: Db, dir: string, dataOrigin: "real" | "sample" = "sample") {
  return applyBundle(db, readBundle(dir), { adapter: "bundle", sourceDir: dir, dataOrigin })
}
