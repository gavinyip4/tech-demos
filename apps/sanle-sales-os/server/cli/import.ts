import { getDb } from "../db/client"
import { importBundleDir } from "../importers/bundle"
import { importPeru } from "../importers/peru"

const [cmd, dir] = process.argv.slice(2)
if (!cmd || !dir) {
  console.error("用法: bun run import -- peru <上传目录>  或  bun run import -- bundle <目录>")
  process.exit(1)
}

const { db } = getDb()
if (cmd === "peru") {
  const result = await importPeru(db, dir)
  console.log(JSON.stringify({ accounts: result.accounts, points: result.points, trades: result.trades, issues: result.issues, runId: result.runId }, null, 2))
} else if (cmd === "bundle") {
  console.log(JSON.stringify(importBundleDir(db, dir, "real"), null, 2))
} else {
  console.error("未知命令")
  process.exit(1)
}
