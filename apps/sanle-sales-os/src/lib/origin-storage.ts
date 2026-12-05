export type Origin = "sample" | "real"

export const ORIGIN_STORAGE_KEY = "sanle-origin"
export const SESSION_AUTO_REAL_KEY = "sanle-session-auto-real"

/** First visit (no key) defaults to 已导入, not 演示. */
export function readStoredOrigin(stored: string | null): Origin {
  return stored === "sample" ? "sample" : "real"
}

export function shouldAutoSwitchToReal(input: {
  origin: Origin
  realAccounts: number
  sessionAutoDone: boolean
}): boolean {
  return input.origin === "sample" && input.realAccounts > 0 && !input.sessionAutoDone
}