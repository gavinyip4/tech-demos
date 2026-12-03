import * as XLSX from "xlsx"

function cellStr(value: unknown): string {
  if (value == null) return ""
  if (value instanceof Date) return value.toISOString().slice(0, 10)
  return String(value).trim()
}

/** 这些工作簿带图表，exceljs 读不了。SheetJS 只取单元格的值。 */
export async function loadSheet(file: string, pred: (title: string) => boolean): Promise<Record<string, string>[]> {
  const wb = XLSX.readFile(file, { cellDates: true })
  const name = wb.SheetNames.find(pred)
  if (!name) return []
  const matrix = XLSX.utils.sheet_to_json<(string | number | Date)[]>(wb.Sheets[name], {
    header: 1,
    defval: "",
    raw: false,
  })
  let header: string[] | null = null
  const out: Record<string, string>[] = []
  for (const row of matrix) {
    const cells = row.map(cellStr)
    if (!header) {
      const joined = cells.join("|")
      if (/进口商|公司 \/ 主体|Source URL|来源URL|冲突字段|原始行号/.test(joined) && cells.filter(Boolean).length >= 4) {
        header = cells
      }
      continue
    }
    if (cells.every((c) => !c)) continue
    const obj: Record<string, string> = {}
    header.forEach((h, i) => {
      if (h) obj[h] = cells[i] ?? ""
    })
    out.push(obj)
  }
  return out
}
