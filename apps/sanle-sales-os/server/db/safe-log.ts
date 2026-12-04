/** Short log text. Strips connection strings and secret-looking assignments. */
export function safeReason(err: unknown): string {
  const code = typeof err === "object" && err && "code" in err ? String((err as { code?: unknown }).code ?? "") : ""
  const message = err instanceof Error ? err.message : String(err)
  const raw = `${code} ${message}`.trim()
  return raw
    .replace(/postgres(?:ql)?:\/\/\S+/gi, "[redacted]")
    .replace(/(password|DATABASE_URL|secret|token|authorization)=([^\s&]+)/gi, "$1=[redacted]")
    .replace(/\s+/g, " ")
    .slice(0, 180)
}
