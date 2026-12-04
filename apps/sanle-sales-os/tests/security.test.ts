import { afterAll, describe, expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { buildMailto } from "../server/domain/mailto"
import { assessPublicUrl, fetchPublicText, knownWebsiteHosts, pinUrlToAddress } from "../server/domain/public-url"
import { openDb } from "../server/db/client"
import { inboundMessages } from "../server/db/schema"
import { createApp } from "../server/routes"

const publicLookup = async () => ["93.184.216.34"]

describe("whatsapp webhook", () => {
  const previous = process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN
  const dir = mkdtempSync(join(tmpdir(), "sanle-sec-"))
  const { db } = openDb(join(dir, "app.db"))
  const app = createApp(db)

  afterAll(() => {
    if (previous === undefined) delete process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN
    else process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN = previous
    rmSync(dir, { recursive: true, force: true })
  })

  test("rejects a payload when the verify token is unset", async () => {
    delete process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN
    const res = await app.request("/api/inbound/whatsapp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ peer: "+100", body: "need a quote" }),
    })
    expect(res.status).toBe(403)
    expect(db.select().from(inboundMessages).all()).toHaveLength(0)
  })

  test("rejects a mismatched token and still stores nothing", async () => {
    process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN = "secret-token"
    const res = await app.request("/api/inbound/whatsapp", {
      method: "POST",
      headers: { "content-type": "application/json", "x-webhook-token": "wrong" },
      body: JSON.stringify({ peer: "+100", body: "need a quote" }),
    })
    expect(res.status).toBe(401)
    expect(db.select().from(inboundMessages).all()).toHaveLength(0)
  })
})

describe("public url", () => {
  test("blocks file, localhost, and private or metadata addresses", async () => {
    for (const raw of [
      "file:///etc/passwd",
      "http://127.0.0.1/",
      "http://169.254.169.254/latest/meta-data",
      "http://10.1.2.3/",
      "http://192.168.1.1/",
      "http://172.16.0.5/",
      "http://localhost/",
      "http://[::1]/",
      "http://2130706433/",
      "http://metadata.google.internal/",
    ]) {
      const verdict = await assessPublicUrl(raw, { lookupHost: publicLookup })
      expect(verdict.ok).toBe(false)
    }
  })

  test("blocks a public name that resolves to a private address", async () => {
    const verdict = await assessPublicUrl("https://evil.example/path", { lookupHost: async () => ["127.0.0.1"] })
    expect(verdict.ok).toBe(false)
  })

  test("uses the customer website allowlist when one is present", async () => {
    const miss = await assessPublicUrl("https://evil.example/", { allowHosts: ["harbor.example"], lookupHost: publicLookup })
    const hit = await assessPublicUrl("https://harbor.example/about", { allowHosts: ["harbor.example"], lookupHost: publicLookup })
    expect(miss.ok).toBe(false)
    expect(hit.ok).toBe(true)
  })

  test("does not follow a redirect onto a private address", async () => {
    const result = await fetchPublicText("https://harbor.example/", {
      allowHosts: ["harbor.example"],
      lookupHost: publicLookup,
      request: async () => ({ status: 302, location: "http://169.254.169.254/latest", text: async () => "<title>secret</title>" }),
    })
    expect(result.ok).toBe(false)
  })

  test("pins fetch to the assessed IP so DNS cannot rebind mid-request", async () => {
    let seen: { href: string; addresses: string[] } | null = null
    const result = await fetchPublicText("https://harbor.example/about", {
      allowHosts: ["harbor.example"],
      lookupHost: publicLookup,
      request: async (url, addresses) => {
        seen = { href: pinUrlToAddress(url, addresses[0]!).url.href, addresses }
        return { status: 200, location: null, text: async () => "<title>Harbor</title>" }
      },
    })
    expect(result.ok).toBe(true)
    expect(seen?.addresses).toEqual(["93.184.216.34"])
    expect(seen?.href).toBe("https://93.184.216.34/about")
    const pinned = pinUrlToAddress(new URL("https://harbor.example/x"), "93.184.216.34")
    expect(pinned.headers.Host).toBe("harbor.example")
    expect(pinned.tls?.serverName).toBe("harbor.example")
  })

  test("keeps only public customer websites on the allowlist", () => {
    expect(knownWebsiteHosts(["https://harbor.example/a", "http://127.0.0.1/x", "not a url"])).toEqual(["harbor.example"])
  })
})

describe("mailto", () => {
  test("encodes the address and refuses extra headers", () => {
    expect(buildMailto("buyer@example.com?bcc=evil@x.com", "Hi", "Body")).toBeNull()
    expect(buildMailto("buyer@example.com\nBcc: evil@x.com", "Hi", "Body")).toBeNull()
    const link = buildMailto("buyer@example.com", "Hi & there", "Line\n2")
    expect(link).toBe("mailto:buyer%40example.com?subject=Hi%20%26%20there&body=Line%0A2")
  })
})
