/**
 * Host entry for Cursor/Vercel Bun framework preset.
 * Detected as root `server.ts` + vercel.json `framework: bun` + `bunVersion`.
 * Must import `hono` in this file (not only via ./server/routes) so publish-app
 * selects the Hono runtime; transitive imports alone yield:
 * "No entrypoint found which imports hono. Found possible entrypoint: server.ts".
 * Call Bun.serve synchronously at load (do not await before it) so the preset engages;
 * Vite alone would leave the live host static and signed-in /api/* as 404「接口不存在」.
 */
import { Hono } from "hono"
import { safeReason } from "./server/db/safe-log"
import { createFetch, maxUpload } from "./server/runtime"

/** Re-export so the direct `hono` import stays a live binding for host detection. */
export { Hono }

const hosted = Boolean(process.env.VERCEL?.trim() || process.env.CURSOR_APP_ID?.trim())
const ready = createFetch()

/** Never let an uncaught throw become Bun's HTML「Internal Server Error」page. */
async function fetchHandler(
  request: Request,
  server?: { timeout?: (req: Request, seconds: number) => void },
) {
  try {
    const handler = await ready
    return await handler(request, server)
  } catch (err) {
    console.error("request failed:", safeReason(err))
    const message =
      err instanceof Error && /启动|snapshot|migrate|database|boot/i.test(err.message)
        ? "服务启动失败，请稍后刷新重试"
        : "服务器内部出错，请稍后重试"
    return Response.json({ error: message }, { status: 500, headers: { "content-type": "application/json; charset=utf-8" } })
  }
}

const serveOptions = {
  idleTimeout: 255 as const,
  maxRequestBodySize: maxUpload,
  fetch: fetchHandler,
}

if (hosted) {
  // Port/hostname are ignored on the host; still set body/timeout limits so large
  // imports are not killed by Bun defaults (128MiB / 10s idle) before Hono runs.
  Bun.serve(serveOptions)
} else {
  Bun.serve({
    ...serveOptions,
    port: Number(process.env.PORT ?? 3101),
    hostname: process.env.PORT ? "0.0.0.0" : "127.0.0.1",
  })
}

console.log(
  hosted
    ? `sanle-sales-os listening (hosted Bun, runtime ${process.versions.bun ?? "unknown"})`
    : `sanle-sales-os listening on http://${process.env.PORT ? "0.0.0.0" : "127.0.0.1"}:${process.env.PORT ?? 3101}`,
)
