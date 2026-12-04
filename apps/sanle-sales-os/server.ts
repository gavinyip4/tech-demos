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
import { createFetch, maxUpload } from "./server/runtime"

/** Re-export so the direct `hono` import stays a live binding for host detection. */
export { Hono }

const hosted = Boolean(process.env.VERCEL?.trim() || process.env.CURSOR_APP_ID?.trim())
const ready = createFetch()

async function fetchHandler(
  request: Request,
  server?: { timeout?: (req: Request, seconds: number) => void },
) {
  const handler = await ready
  return handler(request, server)
}

if (hosted) {
  // Port/hostname are ignored on the host; detection only needs Bun.serve at load.
  Bun.serve({ fetch: fetchHandler })
} else {
  Bun.serve({
    port: Number(process.env.PORT ?? 3101),
    hostname: process.env.PORT ? "0.0.0.0" : "127.0.0.1",
    idleTimeout: 120,
    maxRequestBodySize: maxUpload,
    fetch: fetchHandler,
  })
}

console.log(
  hosted
    ? `sanle-sales-os listening (hosted Bun, runtime ${process.versions.bun ?? "unknown"})`
    : `sanle-sales-os listening on http://${process.env.PORT ? "0.0.0.0" : "127.0.0.1"}:${process.env.PORT ?? 3101}`,
)
