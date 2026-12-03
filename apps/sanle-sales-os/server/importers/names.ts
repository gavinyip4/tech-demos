const TAILS = ["SOCIEDAD ANONIMA CERRADA", "SOCIEDAD ANONIMA", "E I R L", "S A C", "S R L", "S A", "SAC", "EIRL", "SA"]

/** 去掉重音、标点和公司后缀，便于跨表对齐。括号里的“原名”不参与主键。 */
export function normName(input: string): string {
  let s = input.normalize("NFD").replace(/\p{M}/gu, "")
  s = s.toUpperCase().replace(/（[^）]*）|\([^)]*\)/g, " ")
  s = s.replace(/[^A-Z0-9]+/g, " ").replace(/\s+/g, " ").trim()
  let prev = ""
  while (s && prev !== s) {
    prev = s
    for (const tail of TAILS) {
      if (s === tail) break
      if (s.endsWith(` ${tail}`)) s = s.slice(0, -(tail.length + 1)).trim()
    }
  }
  return s
}

export function namesMatch(a: string, b: string): boolean {
  const na = normName(a)
  const nb = normName(b)
  if (!na || !nb) return false
  if (na === nb || na.includes(nb) || nb.includes(na)) return true
  const ta = na.split(" ").filter((w) => w.length > 2)
  const tb = new Set(nb.split(" ").filter((w) => w.length > 2))
  const inter = ta.filter((w) => tb.has(w))
  return inter.length >= 2
}

export function digits(value: string | null | undefined): string {
  return (value ?? "").replace(/\D/g, "")
}

export function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ""
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"'
          i++
        } else quoted = false
      } else cell += ch
    } else if (ch === '"') quoted = true
    else if (ch === ",") {
      row.push(cell)
      cell = ""
    } else if (ch === "\n") {
      row.push(cell.replace(/\r$/, ""))
      rows.push(row)
      row = []
      cell = ""
    } else cell += ch
  }
  if (cell.length || row.length) {
    row.push(cell.replace(/\r$/, ""))
    rows.push(row)
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ""))
}

export function csvObjects(text: string): Record<string, string>[] {
  const rows = parseCsv(text)
  const header = rows[0]?.map((h) => h.trim()) ?? []
  return rows.slice(1).map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ""])))
}
