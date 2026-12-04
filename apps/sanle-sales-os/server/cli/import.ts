import { getDb } from "../db/client"
import { saveSqliteSnapshot } from "../db/snapshot"
import { ensureBase } from "../actions"
import { importBundleDir } from "../importers/bundle"
import { dedupeAccounts, listDuplicateGroups } from "../importers/dedupe"
import { importGlobalCrm, isGlobalCrmWorkbook } from "../importers/global-crm"
import { importPeru } from "../importers/peru"
import { importShortlist } from "../importers/shortlist"
import { applyVerifiedContacts } from "../importers/verified-contacts"

const [cmd, dir] = process.argv.slice(2)
if (!cmd || (cmd !== "dedupe" && !dir)) {
  console.error("用法: bun run import -- peru <上传目录> | shortlist <xlsx> | global <xlsx> | bundle <目录> | dedupe [--apply]")
  process.exit(1)
}

const opened = getDb()
ensureBase(opened.db)
if (cmd === "peru") {
  const result = await importPeru(opened.db, dir)
  console.log(JSON.stringify({ accounts: result.accounts, points: result.points, trades: result.trades, issues: result.issues, runId: result.runId }, null, 2))
} else if (cmd === "shortlist") {
  if (isGlobalCrmWorkbook(dir)) console.log(JSON.stringify(importGlobalCrm(opened.db, dir), null, 2))
  else console.log(JSON.stringify(importShortlist(opened.db, dir), null, 2))
} else if (cmd === "global") {
  console.log(JSON.stringify(importGlobalCrm(opened.db, dir), null, 2))
} else if (cmd === "bundle") {
  console.log(JSON.stringify(importBundleDir(opened.db, dir, "real"), null, 2))
} else if (cmd === "dedupe") {
  const apply = process.argv.includes("--apply")
  if (!apply) {
    console.log(
      JSON.stringify(
        {
          dryRun: true,
          groups: listDuplicateGroups(opened.db, "real"),
          preview: dedupeAccounts(opened.db, { dryRun: true, origin: "real" }),
        },
        null,
        2,
      ),
    )
  } else {
    console.log(JSON.stringify(dedupeAccounts(opened.db, { dryRun: false, origin: "real" }), null, 2))
  }
} else {
  console.error("未知命令")
  process.exit(1)
}
if (cmd !== "dedupe" || process.argv.includes("--apply")) {
  const applied = applyVerifiedContacts(opened.db)
  console.log(
    JSON.stringify({
      verifiedContacts: {
        matchedAccounts: applied.matchedAccounts,
        inserted: applied.inserted,
        updated: applied.updated,
        unchanged: applied.unchanged,
        keptManual: applied.keptManual,
        unmatched: applied.unmatched.map((row) => `${row.marketCode}:${row.name}`),
      },
    }),
  )
}
await saveSqliteSnapshot(opened.path, opened.sqlite)
