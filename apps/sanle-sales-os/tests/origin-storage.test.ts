import { describe, expect, test } from "bun:test"
import { readStoredOrigin, shouldAutoSwitchToReal } from "../src/lib/origin-storage"

describe("readStoredOrigin", () => {
  test("missing key defaults to real", () => {
    expect(readStoredOrigin(null)).toBe("real")
  })

  test("explicit sample stays sample", () => {
    expect(readStoredOrigin("sample")).toBe("sample")
  })

  test("explicit real stays real", () => {
    expect(readStoredOrigin("real")).toBe("real")
  })
})

describe("shouldAutoSwitchToReal", () => {
  test("switches when on sample with imported customers and not yet this session", () => {
    expect(shouldAutoSwitchToReal({ origin: "sample", realAccounts: 3, sessionAutoDone: false })).toBe(true)
  })

  test("does not switch when already on real", () => {
    expect(shouldAutoSwitchToReal({ origin: "real", realAccounts: 3, sessionAutoDone: false })).toBe(false)
  })

  test("does not switch when no imported customers", () => {
    expect(shouldAutoSwitchToReal({ origin: "sample", realAccounts: 0, sessionAutoDone: false })).toBe(false)
  })

  test("does not switch more than once per session", () => {
    expect(shouldAutoSwitchToReal({ origin: "sample", realAccounts: 3, sessionAutoDone: true })).toBe(false)
  })
})