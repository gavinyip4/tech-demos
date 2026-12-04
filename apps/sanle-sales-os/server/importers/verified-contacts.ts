import { eq } from "drizzle-orm"
import type { Db } from "../db/client"
import { accounts, contactPoints, contacts, type ContactKind } from "../db/schema"
import { audit } from "../domain/audit"
import { valueNorm } from "./apply"
import { digits, normName } from "./names"

/** 公开核验批次。手工添加 / 手工修改的联系点不带这个来源名，重复导入不会盖掉。 */
export const VERIFIED_SOURCE = "公开核验 2026-12-03"
const CHECKED_AT = "2026-12-03"
const MANUAL = new Set(["手工添加", "手工修改"])

const LEGAL_TAILS = ["LIMITED", "LTD", "CORP", "PLC", "INC", "LLC", "CO"]

export type VerifiedPoint = {
  kind: "email" | "phone" | "whatsapp"
  value: string
  roleTitle: string
  personName: string | null
  note: string
  isGeneric: boolean
  evidence: string
  sourceUrl: string
}

export type VerifiedCompany = {
  id: string
  marketCode: "PE" | "GH"
  name: string
  aliases: string[]
  rucs: string[]
  importKeys: string[]
  points: VerifiedPoint[]
}

/**
 * 只收 abc-missing-contacts.md 里标成「已核实」、而且文中写成能用的入口。
 * 不含：较可能（APM、Hermetix 商务邮箱）、未核实、写明不采用、个保权利邮箱、招聘帖里互相矛盾的手机。
 */
export const VERIFIED_COMPANIES: VerifiedCompany[] = [
  {
    id: "promart",
    marketCode: "PE",
    name: "HOMECENTERS PERUANOS S.A.（Promart）",
    aliases: ["HOMECENTERS PERUANOS", "PROMART", "PROMART HOMECENTER"],
    rucs: ["20536557858"],
    importKeys: [],
    points: [
      {
        kind: "email",
        value: "servicioalcliente@promart.pe",
        roleTitle: "公司客服",
        personName: null,
        note: "公司客服，不是采购人。可以转交，不要当成采购直邮。",
        isGeneric: true,
        evidence: "官网",
        sourceUrl: "https://www.promart.pe/einhell/interna",
      },
      {
        kind: "phone",
        value: "+51 1 619 4810",
        roleTitle: "公司总机",
        personName: null,
        note: "总机，仅电话。页面没有写成 WhatsApp。",
        isGeneric: true,
        evidence: "官网",
        sourceUrl: "https://www.promart.pe/einhell/interna",
      },
      {
        kind: "whatsapp",
        value: "+51 987 958 155",
        roleTitle: "官网聊天",
        personName: null,
        note: "官网聊天，WhatsApp 已标明（首页 api.whatsapp.com，文案是 Chatea con Armando）。不是采购人。",
        isGeneric: true,
        evidence: "官网",
        sourceUrl: "https://www.promart.pe/",
      },
    ],
  },
  {
    id: "reali",
    marketCode: "PE",
    name: "REALIPERU S.A.C.（REALI）",
    aliases: ["REALIPERU", "REALI"],
    rucs: ["20508430681"],
    importKeys: [],
    points: [
      {
        kind: "email",
        value: "infoperu@reali-sa.com",
        roleTitle: "秘鲁办公室",
        personName: null,
        note: "秘鲁办公室邮箱，来自 2026 年 3 月隐私政策。不是具名采购人。个保权利邮箱 info@reali-sa.com 没有入库。",
        isGeneric: true,
        evidence: "官方 PDF",
        sourceUrl: "https://www.reali-sa.com/wp-content/uploads/2026/03/Politica_Privacidad_Reali.pdf",
      },
      {
        kind: "phone",
        value: "+51 1 503 7670",
        roleTitle: "秘鲁办公室",
        personName: null,
        note: "秘鲁办公室电话，仅电话。",
        isGeneric: true,
        evidence: "官方 PDF",
        sourceUrl: "https://www.reali-sa.com/wp-content/uploads/2026/03/Politica_Privacidad_Reali.pdf",
      },
    ],
  },
  {
    id: "eoss",
    marketCode: "PE",
    name: "EOSS TECHNOLOGY S.A.C.（Hermetix Perú）",
    aliases: ["EOSS TECHNOLOGY", "HERMETIX PERU"],
    rucs: ["20613340093"],
    importKeys: [],
    points: [
      {
        kind: "email",
        value: "eoss.peru.sac@gmail.com",
        roleTitle: "公司联系页",
        personName: null,
        note: "官网联系页邮箱。主业是门窗和地板，不是普通纤维水泥板经销商。招聘帖邮箱和互相矛盾的手机没有入库。",
        isGeneric: true,
        evidence: "官网",
        sourceUrl: "https://hermetixperu.com/contacto",
      },
      phone("利马", "+51 944 170 373", "https://hermetixperu.com/contacto"),
      phone("库斯科 San Sebastián", "+51 952 326 004", "https://hermetixperu.com/contacto"),
      phone("库斯科 Wanchaq", "+51 949 515 914", "https://hermetixperu.com/contacto"),
    ],
  },
  {
    id: "sunda",
    marketCode: "PE",
    name: "SUNDA INTERNATIONAL S.A.C.",
    aliases: ["SUNDA INTERNATIONAL"],
    rucs: ["20612105716"],
    importKeys: [],
    points: [
      {
        kind: "email",
        value: "nicole.luna@sunda.com",
        roleTitle: "公开征集供应商",
        personName: "Nicole Luna Victoria",
        note: "领英帖以 Sunda International 名义留下的供应商邮箱。已核实是她公开的联系方式，不是板材采购岗的证明。帖文要的是无纺布、包装和洗涤剂原料。",
        isGeneric: false,
        evidence: "公司领英帖",
        sourceUrl: "https://es.linkedin.com/posts/nicole-luna-victoria-a849b4174_estimada-red-en-sunda-international-nos-activity-7453832680951078912-Tz9b",
      },
      {
        kind: "phone",
        value: "+51 922 761 502",
        roleTitle: "公开征集供应商",
        personName: "Nicole Luna Victoria",
        note: "同一帖文里的电话，仅电话，没写 WhatsApp。不是板材采购岗的证明。",
        isGeneric: false,
        evidence: "公司领英帖",
        sourceUrl: "https://es.linkedin.com/posts/nicole-luna-victoria-a849b4174_estimada-red-en-sunda-international-nos-activity-7453832680951078912-Tz9b",
      },
    ],
  },
  {
    id: "instaplac",
    marketCode: "PE",
    name: "INSTAPLAC S.A.",
    aliases: ["INSTAPLAC"],
    rucs: ["20292726628"],
    importKeys: [],
    points: [
      {
        kind: "phone",
        value: "+51 1 241 0754",
        roleTitle: "公司总机",
        personName: null,
        note: "官网电话，仅电话。官网邮箱格式异常（域名里多了 www.），没有入库。",
        isGeneric: true,
        evidence: "官网",
        sourceUrl: "https://www.instaplac.com/",
      },
    ],
  },
  {
    id: "installation-specialists",
    marketCode: "GH",
    name: "INSTALLATION SPECIALISTS LIMITED",
    aliases: ["INSTALLATION SPECIALISTS"],
    rucs: [],
    importKeys: ["GH-005"],
    points: [
      {
        kind: "email",
        value: "info@installationspecialistsltd.com",
        roleTitle: "公司总机",
        personName: null,
        note: "公司总机邮箱，不是采购个人。Circle, Nsawam Road, Accra。",
        isGeneric: true,
        evidence: "官网",
        sourceUrl: "https://installationspecialistsltd.com/contact.html",
      },
      {
        kind: "phone",
        value: "+233 54 010 5573",
        roleTitle: "公司总机",
        personName: null,
        note: "公司总机，仅电话。页面没有 WhatsApp。",
        isGeneric: true,
        evidence: "官网",
        sourceUrl: "https://installationspecialistsltd.com/contact.html",
      },
    ],
  },
  {
    id: "nova-plaster",
    marketCode: "GH",
    name: "NOVA PLASTER CEILING SYSTEMS",
    aliases: ["NOVA PLASTER CEILING SYSTEMS"],
    rucs: [],
    importKeys: ["GH-018"],
    points: [
      {
        kind: "phone",
        value: "+233 505 598 406",
        roleTitle: "官网电话",
        personName: null,
        note: "官网电话，仅电话。首页没有邮箱。",
        isGeneric: true,
        evidence: "官网",
        sourceUrl: "https://www.novaplastergh.com/",
      },
      {
        kind: "phone",
        value: "+233 266 805 827",
        roleTitle: "官网电话",
        personName: null,
        note: "官网电话，仅电话。首页没有邮箱。",
        isGeneric: true,
        evidence: "官网",
        sourceUrl: "https://www.novaplastergh.com/",
      },
    ],
  },
  {
    id: "herona",
    marketCode: "GH",
    name: "HERONA COMPANY LIMITED",
    aliases: ["HERONA COMPANY"],
    rucs: [],
    importKeys: ["GH-042"],
    points: [
      {
        kind: "email",
        value: "info@heronaghana.com",
        roleTitle: "公司总机",
        personName: null,
        note: "公司总机邮箱。主体是医疗设备和药品，不是建材专营。",
        isGeneric: true,
        evidence: "官网",
        sourceUrl: "https://www.heronaghana.com/contact-us/",
      },
      phone("总机", "+233 501 333 143", "https://www.heronaghana.com/contact-us/"),
      phone("总机", "+233 302 728919", "https://www.heronaghana.com/contact-us/"),
      phone("总机", "+233 302 768131", "https://www.heronaghana.com/contact-us/"),
    ],
  },
  {
    id: "mes",
    marketCode: "GH",
    name: "MES CONTRACTING AND TRADING LTD",
    aliases: ["MES CONTRACTING AND TRADING", "MES CONTRACTING TRADING"],
    rucs: [],
    importKeys: ["GH-045"],
    points: [
      {
        kind: "email",
        value: "info@mescontractinggh.com",
        roleTitle: "公司联系",
        personName: null,
        note: "公司联系页邮箱。机电承包，不是板材经销商。",
        isGeneric: true,
        evidence: "官网",
        sourceUrl: "https://mescontractinggh.com/contact",
      },
      {
        kind: "email",
        value: "info@mesengineeringgh.com",
        roleTitle: "公司联系",
        personName: null,
        note: "公司联系页另一邮箱。机电承包，不是板材经销商。",
        isGeneric: true,
        evidence: "官网",
        sourceUrl: "https://mescontractinggh.com/contact",
      },
      {
        kind: "phone",
        value: "+233 55 657 4748",
        roleTitle: "公司联系",
        personName: null,
        note: "联系页写 (+233) 055 657 4748。055 的首位 0 是国内拨号前缀，入库写成 +233 55 657 4748。仅电话。",
        isGeneric: true,
        evidence: "官网",
        sourceUrl: "https://mescontractinggh.com/contact",
      },
    ],
  },
  {
    id: "steaman",
    marketCode: "GH",
    name: "STEAMAN GROUP LIMITED",
    aliases: ["STEAMAN GROUP"],
    rucs: [],
    importKeys: ["GH-016"],
    points: [
      {
        kind: "email",
        value: "info@steamangroup.com",
        roleTitle: "公司联系",
        personName: null,
        note: "公司联系页邮箱。East Legon, Accra。",
        isGeneric: true,
        evidence: "官网",
        sourceUrl: "https://steamangroup.com/contact",
      },
      {
        kind: "phone",
        value: "+233 302 520 705",
        roleTitle: "加纳电话",
        personName: null,
        note: "加纳电话，仅电话。",
        isGeneric: true,
        evidence: "官网",
        sourceUrl: "https://steamangroup.com/contact",
      },
      {
        kind: "phone",
        value: "+1 562 529 5393",
        roleTitle: "美国电话",
        personName: null,
        note: "联系页上的美国号码，原文 (562) 529-5393，入库写成 +1 562 529 5393。仅电话。",
        isGeneric: true,
        evidence: "官网",
        sourceUrl: "https://steamangroup.com/contact",
      },
    ],
  },
  {
    id: "ellis-royal",
    marketCode: "GH",
    name: "ELLIS ROYAL COMPANY LIMITED",
    aliases: ["ELLIS ROYAL COMPANY", "ELLIS ROYAL"],
    rucs: [],
    importKeys: ["GH-062"],
    points: [
      {
        kind: "email",
        value: "info@ellisroyal.com.gh",
        roleTitle: "公司联系",
        personName: null,
        note: "页脚邮箱。联系页中间拆开的 gmail 没有采用。",
        isGeneric: true,
        evidence: "官网",
        sourceUrl: "https://www.ellisroyal.com.gh/contact-us/",
      },
      {
        kind: "phone",
        value: "+233 322 048 147",
        roleTitle: "座机",
        personName: null,
        note: "座机，仅电话。页面同时写了 0322 048 147。",
        isGeneric: true,
        evidence: "官网",
        sourceUrl: "https://www.ellisroyal.com.gh/contact-us/",
      },
      phone("手机", "+233 266 445 008", "https://www.ellisroyal.com.gh/contact-us/"),
      phone("手机", "+233 244 675 566", "https://www.ellisroyal.com.gh/contact-us/"),
    ],
  },
]

export type VerifiedApplyResult = {
  catalogCompanies: number
  catalogPoints: number
  matchedAccounts: number
  inserted: number
  updated: number
  unchanged: number
  keptManual: number
  unmatched: { name: string; marketCode: string }[]
  ambiguous: { accountId: string; name: string; marketCode: string }[]
}

/** 去掉重音、公司后缀和 AND，便于「名称 + 国家」对齐。 */
export function companyKey(input: string): string {
  let s = normName(input).replace(/\bAND\b/g, " ").replace(/\s+/g, " ").trim()
  let prev = ""
  while (s && prev !== s) {
    prev = s
    for (const tail of LEGAL_TAILS) {
      if (s === tail) break
      if (s.endsWith(` ${tail}`)) {
        s = s.slice(0, -(tail.length + 1)).trim()
        break
      }
    }
  }
  return s
}

export function nameHits(accountName: string, alias: string): boolean {
  const accountKey = companyKey(accountName)
  const aliasKey = companyKey(alias)
  if (!accountKey || !aliasKey || aliasKey.length < 5) return false
  if (accountKey === aliasKey) return true
  const prefixOk = aliasKey.length >= 12 || aliasKey === "PROMART"
  if (!prefixOk) return false
  return accountKey.startsWith(`${aliasKey} `) || (aliasKey.length >= 14 && accountKey.endsWith(` ${aliasKey}`))
}

function phone(place: string, value: string, sourceUrl: string): VerifiedPoint {
  return {
    kind: "phone",
    value,
    roleTitle: place,
    personName: null,
    note: `${place}，仅电话。页面没有写成 WhatsApp。`,
    isGeneric: true,
    evidence: "官网",
    sourceUrl,
  }
}

function hitsCompany(account: { marketCode: string; name: string; nameNorm: string; legalId: string | null; importKey: string }, company: VerifiedCompany): boolean {
  if (account.marketCode !== company.marketCode) return false
  if (company.importKeys.includes(account.importKey)) return true
  const legal = digits(account.legalId)
  if (legal && company.rucs.includes(legal)) return true
  if (company.rucs.some((ruc) => account.importKey === `ruc:${ruc}`)) return true
  return company.aliases.some((alias) => nameHits(account.name, alias) || nameHits(account.nameNorm || account.name, alias))
}

export function applyVerifiedContacts(db: Db): VerifiedApplyResult {
  const rows = db.select().from(accounts).all()
  const matched = new Set<string>()
  const ambiguous: VerifiedApplyResult["ambiguous"] = []
  let inserted = 0
  let updated = 0
  let unchanged = 0
  let keptManual = 0

  for (const account of rows) {
    const hits = VERIFIED_COMPANIES.filter((company) => hitsCompany(account, company))
    if (hits.length > 1) {
      ambiguous.push({ accountId: account.id, name: account.name, marketCode: account.marketCode })
      continue
    }
    const company = hits[0]
    if (!company) continue
    matched.add(company.id)
    const existingPoints = db.select().from(contactPoints).where(eq(contactPoints.accountId, account.id)).all()
    const existingContacts = db.select().from(contacts).where(eq(contacts.accountId, account.id)).all()
    for (const point of company.points) {
      const norm = valueNorm(point.kind, point.value)
      if (!norm) continue
      const found = existingPoints.find((row) => row.kind === point.kind && row.valueNorm === norm)
      if (found && MANUAL.has(found.evidence)) {
        keptManual += 1
        continue
      }
      if (
        found &&
        found.sourceName === VERIFIED_SOURCE &&
        found.confidence === "verified" &&
        found.value === point.value &&
        found.note === point.note &&
        found.evidence === point.evidence &&
        found.sourceUrl === point.sourceUrl &&
        found.isGeneric === point.isGeneric
      ) {
        unchanged += 1
        continue
      }
      const contactId = ensureContact(db, account.id, company.id, point, norm, existingContacts)
      if (!found) {
        const created = db
          .insert(contactPoints)
          .values({
            accountId: account.id,
            contactId,
            kind: point.kind,
            value: point.value,
            valueNorm: norm,
            confidence: "verified",
            evidence: point.evidence,
            isGeneric: point.isGeneric,
            sourceUrl: point.sourceUrl,
            sourceName: VERIFIED_SOURCE,
            note: point.note,
            doNotContact: false,
            checkedAt: CHECKED_AT,
          })
          .returning()
          .get()
        existingPoints.push(created)
        inserted += 1
        audit(db, { entityType: "contact_point", entityId: created.id, action: "create", after: { kind: point.kind, confidence: "verified" }, note: VERIFIED_SOURCE, actor: "公开核验" })
        continue
      }
      db.update(contactPoints)
        .set({
          contactId: found.contactId ?? contactId,
          value: point.value,
          confidence: "verified",
          evidence: point.evidence,
          isGeneric: point.isGeneric,
          sourceUrl: point.sourceUrl,
          sourceName: VERIFIED_SOURCE,
          note: point.note,
          checkedAt: CHECKED_AT,
        })
        .where(eq(contactPoints.id, found.id))
        .run()
      found.confidence = "verified"
      found.sourceName = VERIFIED_SOURCE
      found.value = point.value
      found.note = point.note
      found.evidence = point.evidence
      found.sourceUrl = point.sourceUrl
      found.isGeneric = point.isGeneric
      updated += 1
      audit(db, { entityType: "contact_point", entityId: found.id, action: "update", after: { confidence: "verified" }, note: VERIFIED_SOURCE, actor: "公开核验" })
    }
  }

  return {
    catalogCompanies: VERIFIED_COMPANIES.length,
    catalogPoints: VERIFIED_COMPANIES.reduce((sum, company) => sum + company.points.length, 0),
    matchedAccounts: rows.filter((account) => {
      const hits = VERIFIED_COMPANIES.filter((company) => hitsCompany(account, company))
      return hits.length === 1
    }).length,
    inserted,
    updated,
    unchanged,
    keptManual,
    unmatched: VERIFIED_COMPANIES.filter((company) => !matched.has(company.id)).map((company) => ({ name: company.name, marketCode: company.marketCode })),
    ambiguous,
  }
}

function ensureContact(
  db: Db,
  accountId: string,
  companyId: string,
  point: VerifiedPoint,
  norm: string,
  existing: { id: string; importKey: string }[],
): string {
  const importKey = `public:${companyId}:${point.kind}:${norm}`
  const found = existing.find((row) => row.importKey === importKey)
  if (found) return found.id
  const created = db
    .insert(contacts)
    .values({
      accountId,
      name: point.personName,
      roleTitle: point.roleTitle,
      kind: point.personName ? "person" : "company",
      procurementStatus: "unverified",
      note: point.note,
      importKey,
    })
    .returning()
    .get()
  existing.push(created)
  return created.id
}

export function catalogValues(): { kind: ContactKind; value: string }[] {
  return VERIFIED_COMPANIES.flatMap((company) => company.points.map((point) => ({ kind: point.kind, value: point.value })))
}
