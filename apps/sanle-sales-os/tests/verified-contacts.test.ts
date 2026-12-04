import { describe, expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { eq } from "drizzle-orm"
import { addContactPoint, updateContactPoint } from "../server/actions"
import { openDb, type Db } from "../server/db/client"
import { accounts, contactPoints } from "../server/db/schema"
import { normName } from "../server/importers/names"
import { applyVerifiedContacts, catalogValues, companyKey, VERIFIED_COMPANIES, VERIFIED_SOURCE } from "../server/importers/verified-contacts"

const REJECTED = [
  "vramirez@apmgrupo.com",
  "ventas@apmgrupo.com",
  "3014395679",
  "gerencia.comercial@hermetixperu.com",
  "974982968",
  "947535055",
  "973488241",
  "peru@www.instaplac.com",
  "info@reali-sa.com",
  "gerencia@macrofersac.com",
  "943448299",
  "francisco.delaroza",
  "ellisroyalgh",
  "ventaspm@sundamerica.com",
  "itd@indiasmeforum.org",
]

function addAccount(db: Db, input: { market: string; name: string; importKey: string; legalId?: string }) {
  db.insert(accounts)
    .values({
      marketCode: input.market,
      name: input.name,
      nameNorm: normName(input.name),
      importKey: input.importKey,
      legalId: input.legalId ?? null,
      legalIdType: input.legalId ? "RUC" : null,
      tier: "B",
      dataOrigin: "real",
    })
    .run()
}

describe("verified public contacts", () => {
  test("catalog is only the checked usable set", () => {
    expect(VERIFIED_COMPANIES).toHaveLength(11)
    expect(catalogValues()).toHaveLength(30)
    expect(catalogValues().filter((point) => point.kind === "whatsapp")).toHaveLength(1)
    const blob = catalogValues().map((point) => point.value).join("\n").toLowerCase()
    for (const rejected of REJECTED) expect(blob.includes(rejected)).toBe(false)
    expect(companyKey("HERONA COMPANY LIMITED")).toBe("HERONA COMPANY")
    expect(companyKey("MES CONTRACTING & TRADING LTD")).toBe("MES CONTRACTING TRADING")
  })

  test("matches name, trade name, RUC and customer id, then stays idempotent", () => {
    const dir = mkdtempSync(join(tmpdir(), "sanle-verified-"))
    const { db } = openDb(join(dir, "app.db"))
    addAccount(db, { market: "PE", name: "HOMECENTERS PERUANOS S.A.", importKey: "ruc:20536557858", legalId: "20536557858" })
    addAccount(db, { market: "PE", name: "REALI", importKey: "name:reali" })
    addAccount(db, { market: "PE", name: "Hermetix Perú", importKey: "name:hermetix" })
    addAccount(db, { market: "PE", name: "SUNDA INTERNATIONAL S.A.C.", importKey: "ruc:20612105716", legalId: "20612105716" })
    addAccount(db, { market: "PE", name: "零售抬头", importKey: "name:insta", legalId: "20292726628" })
    addAccount(db, { market: "GH", name: "Installation Specialists Ltd", importKey: "name:install" })
    addAccount(db, { market: "GH", name: "别的店名", importKey: "GH-018" })
    addAccount(db, { market: "GH", name: "HERONA COMPANY LTD", importKey: "GH-042" })
    addAccount(db, { market: "GH", name: "MES CONTRACTING & TRADING LIMITED", importKey: "GH-045" })
    addAccount(db, { market: "GH", name: "STEAMAN GROUP LIMITED", importKey: "GH-016" })
    addAccount(db, { market: "GH", name: "ELLIS ROYAL COMPANY LIMITED", importKey: "GH-062" })
    addAccount(db, { market: "GH", name: "HOMECENTERS PERUANOS S.A.", importKey: "name:wrong-country" })

    const first = applyVerifiedContacts(db)
    expect(first.matchedAccounts).toBe(11)
    expect(first.inserted).toBe(30)
    expect(first.unmatched).toHaveLength(0)
    expect(first.ambiguous).toHaveLength(0)
    const points = db.select().from(contactPoints).all()
    expect(points).toHaveLength(30)
    expect(points.every((point) => point.confidence === "verified" && point.sourceName === VERIFIED_SOURCE)).toBe(true)
    const promart = db.select().from(accounts).all().find((row) => row.legalId === "20536557858")!
    const promartPoints = points.filter((point) => point.accountId === promart.id)
    expect(promartPoints.map((point) => point.kind).sort()).toEqual(["email", "phone", "whatsapp"])
    const wrong = db.select().from(accounts).all().find((row) => row.importKey === "name:wrong-country")!
    expect(points.some((point) => point.accountId === wrong.id)).toBe(false)
    const reali = db.select().from(accounts).all().find((row) => row.importKey === "name:reali")!
    expect(points.some((point) => point.accountId === reali.id && point.value === "infoperu@reali-sa.com")).toBe(true)
    expect(points.some((point) => point.value === "info@reali-sa.com")).toBe(false)

    const again = applyVerifiedContacts(db)
    expect(again.inserted).toBe(0)
    expect(again.updated).toBe(0)
    expect(again.unchanged).toBe(30)
    expect(db.select().from(contactPoints).all()).toHaveLength(30)
    rmSync(dir, { recursive: true, force: true })
  })

  test("upgrades an unverified duplicate and keeps a hand edit", () => {
    const dir = mkdtempSync(join(tmpdir(), "sanle-verified-edit-"))
    const { db } = openDb(join(dir, "app.db"))
    addAccount(db, { market: "PE", name: "INSTAPLAC S.A.", importKey: "ruc:20292726628", legalId: "20292726628" })
    const account = db.select().from(accounts).all()[0]
    db.insert(contactPoints)
      .values({
        accountId: account.id,
        kind: "phone",
        value: "+51 1 241 0754",
        valueNorm: "5112410754",
        confidence: "unverified",
        evidence: "模板重排版·公开电话栏",
        isGeneric: true,
        note: "[import] 旧栏",
        doNotContact: true,
      })
      .run()
    const upgraded = applyVerifiedContacts(db)
    expect(upgraded.updated).toBe(1)
    expect(upgraded.inserted).toBe(0)
    const phone = db.select().from(contactPoints).where(eq(contactPoints.accountId, account.id)).all()[0]
    expect(phone.confidence).toBe("verified")
    expect(phone.doNotContact).toBe(true)
    expect(phone.sourceName).toBe(VERIFIED_SOURCE)

    updateContactPoint(db, account.id, phone.id, { kind: "phone", value: "+51 1 241 0754", confidence: "probable", note: "改成采购总机" })
    const kept = applyVerifiedContacts(db)
    expect(kept.keptManual).toBe(1)
    expect(kept.updated).toBe(0)
    const edited = db.select().from(contactPoints).where(eq(contactPoints.id, phone.id)).get()
    expect(edited?.note).toBe("改成采购总机")
    expect(edited?.confidence).toBe("probable")
    expect(edited?.evidence).toBe("手工修改")
    rmSync(dir, { recursive: true, force: true })
  })

  test("skips an account that matches two companies and rejects a bad manual email", () => {
    const dir = mkdtempSync(join(tmpdir(), "sanle-verified-amb-"))
    const { db } = openDb(join(dir, "app.db"))
    addAccount(db, { market: "PE", name: "PROMART", importKey: "name:mixed", legalId: "20292726628" })
    const result = applyVerifiedContacts(db)
    expect(result.ambiguous).toHaveLength(1)
    expect(result.inserted).toBe(0)
    expect(db.select().from(contactPoints).all()).toHaveLength(0)
    const account = db.select().from(accounts).all()[0]
    expect(() => addContactPoint(db, account.id, { kind: "email", value: "peru@www.instaplac.com", confidence: "unverified" })).toThrow("www")
    const added = addContactPoint(db, account.id, { kind: "email", value: "buyer@example.com", confidence: "unverified", note: "手工" })
    const changed = updateContactPoint(db, account.id, added.id, { kind: "whatsapp", value: "+51 999 111 222", confidence: "probable", note: "改成 WhatsApp" })
    expect(changed.kind).toBe("whatsapp")
    expect(changed.valueNorm).toBe("51999111222")
    expect(changed.evidence).toBe("手工修改")
    rmSync(dir, { recursive: true, force: true })
  })
})
