const EMAIL = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/

/** 地址整段编码，避免 ?、& 或换行被收成额外的邮件头。 */
export function buildMailto(address: string, subject: string, body: string): string | null {
  const email = address.trim()
  if (!EMAIL.test(email)) return null
  let parsed: URL
  try {
    parsed = new URL(`mailto:${email}`)
  } catch {
    return null
  }
  if (parsed.protocol !== "mailto:" || parsed.search || parsed.pathname !== email) return null
  return `mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`
}
