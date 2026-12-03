import type { AccountStats, Confidence, ContactKind, Light, Tier } from "../db/schema"

export type AccountIn = {
  importKey: string
  name: string
  legalId?: string | null
  legalIdType?: string | null
  entityType: string
  productRoute: string
  website?: string | null
  address?: string | null
  city?: string | null
  tier: Tier
  ratingRaw?: string | null
  tierLegacy?: string | null
  score?: number | null
  scoreComponents?: Record<string, number> | null
  light?: Light | null
  summary: string
  entryPoint: string
  warning: string
  tags: string[]
  stats?: AccountStats | null
}

export type PointIn = {
  accountKey: string
  roleTitle: string
  note: string
  kind: ContactKind
  value: string
  confidence: Confidence
  evidence: string
  isGeneric: boolean
  sourceUrl?: string | null
  sourceName?: string | null
  doNotContact: boolean
  checkedAt?: string | null
}

export type TradeIn = {
  importKey: string
  accountKey?: string | null
  importerName: string
  date?: string | null
  exporter?: string | null
  origin?: string | null
  description?: string | null
  hs?: string | null
  qty?: number | null
  unit?: string | null
  qtyM2?: number | null
  weightKg?: number | null
  amountUsd?: number | null
  unitPriceUsd?: number | null
  weightPriceUsd?: number | null
  tradeTerm?: string | null
  thicknessMm?: number | null
  lengthMm?: number | null
  widthMm?: number | null
  loadPort?: string | null
  dischargePort?: string | null
  category?: string | null
  isTarget: boolean
  isDuplicate: boolean
  anomaly?: string | null
  rawRow?: number | null
}

export type SourceIn = {
  url: string
  name: string
  level: string
  supports: string
  limits: string
  checkedAt?: string | null
}

export type IssueIn = {
  severity: "high" | "medium" | "low" | "info"
  kind: string
  detail: string
  accountKey?: string | null
}

export type MarketIn = {
  code: string
  nameZh: string
  nameEn: string
  region: string
  isoNumeric?: string | null
  language: string
  status: "active" | "planned"
  priority: number
}

export type Bundle = {
  market: MarketIn
  accounts: AccountIn[]
  points: PointIn[]
  trades: TradeIn[]
  sources: SourceIn[]
  issues: IssueIn[]
}
