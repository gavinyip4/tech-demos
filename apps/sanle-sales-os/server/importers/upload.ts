import { execFileSync } from "node:child_process"
import { existsSync, readdirSync, rmSync } from "node:fs"
import { join } from "node:path"
import { HttpError } from "../actions"

const MAX_ENTRY = 40 * 1024 * 1024
const MAX_UNPACKED = 80 * 1024 * 1024

/** 本机云端工作区里的上传目录。线上 DATABASE_URL 已设置时不可用。 */
export const LOCAL_PACK_DIR = "/cursor/stores/bc-f2b9451b-3a29-4887-82d4-3bf2c0125f4d/uploads"

export function localPackAvailable(): boolean {
  return !process.env.DATABASE_URL?.trim() && existsSync(LOCAL_PACK_DIR)
}

export function unpackZips(dir: string) {
  for (const name of readdirSync(dir)) {
    if (!name.toLowerCase().endsWith(".zip")) continue
    const zip = join(dir, name)
    let listing = ""
    try {
      listing = execFileSync("unzip", ["-Z1", zip], { encoding: "utf8" })
    } catch {
      throw new HttpError("这个 zip 打不开", 400)
    }
    let unpacked = 0
    for (const line of listing.split("\n")) {
      const entry = line.trim()
      if (!entry) continue
      if (entry.startsWith("/") || entry.includes("..") || entry.includes("\\")) throw new HttpError("压缩包路径不安全", 400)
      unpacked += 1
    }
    if (unpacked === 0) throw new HttpError("压缩包是空的", 400)
    let listed = ""
    try {
      listed = execFileSync("unzip", ["-l", zip], { encoding: "utf8" })
    } catch {
      throw new HttpError("这个 zip 打不开", 400)
    }
    const size = [...listed.matchAll(/^\s*(\d+)\s+\d{4}-/gm)].reduce((sum, match) => sum + Number(match[1]), 0)
    if (size > MAX_UNPACKED) throw new HttpError("压缩包解压后超过 80MB", 400)
    try {
      execFileSync("unzip", ["-o", "-j", "-q", zip, "-d", dir], { encoding: "utf8" })
    } catch {
      throw new HttpError("解压失败", 400)
    }
    rmSync(zip)
  }
}

export function maxUploadBytes() {
  return MAX_ENTRY
}
