export function todayStr(): string {
  return process.env.TODAY ?? new Date().toISOString().slice(0, 10)
}

export function parseDate(s: string): Date {
  const [y, m, d] = s.slice(0, 10).split("-").map(Number)
  return new Date(Date.UTC(y, m - 1, d))
}

export function fmtDate(d: Date): string {
  return d.toISOString().slice(0, 10)
}

export function isWeekend(s: string): boolean {
  const day = parseDate(s).getUTCDay()
  return day === 0 || day === 6
}

export function addDays(s: string, n: number): string {
  const d = parseDate(s)
  d.setUTCDate(d.getUTCDate() + n)
  return fmtDate(d)
}

/** 向后推 n 个工作日（周末跳过）；n=0 时若落在周末则顺延到周一 */
export function addBusinessDays(s: string, n: number): string {
  let cur = s
  let left = n
  while (left > 0) {
    cur = addDays(cur, 1)
    if (!isWeekend(cur)) left--
  }
  while (isWeekend(cur)) cur = addDays(cur, 1)
  return cur
}

export function diffDays(a: string, b: string): number {
  return Math.round((parseDate(a).getTime() - parseDate(b).getTime()) / 86_400_000)
}
