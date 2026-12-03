export type LintIssue = { level: "error" | "warn"; code: string; message: string }

const PRICE_PATTERNS: [RegExp, string][] = [
  [/\bFOB\b|\bCIF\b|\bCFR\b|\bEXW\b|\bDDP\b/i, "出现贸易术语/价格条款（FOB 确认前不得报价）"],
  [/(US\$|USD|RMB|CNY|¥|\$|€)\s?\d|\d\s?(USD|RMB|CNY|dollars?)\b/i, "出现具体金额"],
  [/\bper\s+(m2|m²|sqm|square meter|sheet|piece|pc|container)\b/i, "出现单价口径"],
  [/\b(price list|quotation|quote|unit price|best price|discount)\b/i, "出现报价/折扣措辞"],
  [/\b(credit terms?|payment terms?|open account|\bOA\b|\bT\/T\b|\bL\/C\b|deposit|net\s?\d+)\b/i, "出现账期/付款条款"],
  [/\b(lead time|delivery time|ready in|within\s+\d+\s+days|\d+\s+days\s+(delivery|lead))\b/i, "出现交期承诺"],
]

const AI_FLAVOR: [RegExp, string][] = [
  [/hope this (email|message) finds you/i, "AI/模板味：hope this email finds you well"],
  [/came across (your|the)/i, "空泛开场：came across"],
  [/looks? relevant|thought it would be relevant|thought (this|it) might be of interest/i, "空泛钩子：looks relevant"],
  [/assess(ing)? a small number of/i, "旧模板开场：assessing a small number of…"],
  [/\b(delve|leverage|synergy|cutting-edge|state-of-the-art|game[- ]changer|seamless|robust solution|unlock)\b/i, "AI 常用词"],
  [/\b(I am writing to|I would like to introduce|we are pleased to)\b/i, "公文腔开场"],
]

const RISKY_CLAIMS: [RegExp, string][] = [
  [/\b(ASTM|SASO|SNI|ETA\b|UL\b|ICC-ES)/i, "涉及未取得/未核实的认证（ASTM/SASO/SNI/ETA…）：不得承诺"],
  [/hatchek/i, "拼写错误：应为 Hatschek"],
  [/import records|customs data|bill of lading|\bB\/L\b/i, "不得在正文提海关/提单情报（只进内部背调）"],
  [/\b(guarantee|guaranteed|best quality|lowest)\b/i, "绝对化承诺"],
]

export function openingOf(body: string): string {
  return body
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(1, 2)
    .join(" ")
    .toLowerCase()
    .slice(0, 60)
}

export function lintOutreach(input: { subject?: string | null; body: string; channel: "email" | "whatsapp" | "other"; otherOpenings?: string[] }): LintIssue[] {
  const issues: LintIssue[] = []
  const text = `${input.subject ?? ""}\n${input.body}`
  for (const [re, msg] of PRICE_PATTERNS) if (re.test(text)) issues.push({ level: "error", code: "price_gate", message: msg })
  for (const [re, msg] of RISKY_CLAIMS) if (re.test(text)) issues.push({ level: "error", code: "risky_claim", message: msg })
  for (const [re, msg] of AI_FLAVOR) if (re.test(text)) issues.push({ level: "warn", code: "ai_flavor", message: msg })

  const words = input.body.trim().split(/\s+/).filter(Boolean).length
  const limit = input.channel === "whatsapp" ? 60 : 130
  if (words > limit) issues.push({ level: "warn", code: "too_long", message: `偏长：${words} 词（建议 ≤ ${limit}）` })

  const questions = (input.body.match(/^\s*\d[\).]\s/gm) ?? []).length
  if (questions > 4) issues.push({ level: "warn", code: "too_many_questions", message: `问题 ${questions} 个（建议 ≤ 4）` })

  if (/\*\*|^\s*\*\s|^#+\s/m.test(input.body)) issues.push({ level: "warn", code: "markdown", message: "含 Markdown 符号（* # **），签名请用纯文本" })
  if ((input.body.match(/—|–/g) ?? []).length > 2) issues.push({ level: "warn", code: "dashes", message: "破折号偏多，读起来像机器写的" })
  if (/\{\{.*?\}\}/.test(text)) issues.push({ level: "error", code: "placeholder", message: "还有未替换的占位符 {{…}}" })
  if (input.channel === "email" && !input.subject?.trim()) issues.push({ level: "error", code: "no_subject", message: "缺少主题" })

  const opening = openingOf(input.body)
  if (opening && input.otherOpenings?.some((o) => o === opening)) {
    issues.push({ level: "warn", code: "same_opening", message: "与其他草稿开场句相同（避免批量群发感）" })
  }
  return issues
}

export const hasErrors = (issues: LintIssue[]) => issues.filter((i) => i.level === "error").length
