import { DB_PATH, getDb } from "../db/client"
import { saveSqliteSnapshot } from "../db/snapshot"
import { ensureBase } from "../actions"
import { importBundleDir } from "../importers/bundle"
import { importGlobalCrm, isGlobalCrmWorkbook } from "../importers/global-crm"
import { importPeru } from "../importers/peru"
import { importShortlist } from "../importers/shortlist"

const [cmd, dir] = process.argv.slice(2)
if (!cmd || !dir) {
  console.error("用法: bun run import -- peru <上传目录> | shortlist <xlsx> | global <xlsx> | bundle <目录>")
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
} else {
  console.error("未知命令")
  process.exit(1)
}
await saveSqliteSnapshot(DB_PATH, opened.sqlite)
