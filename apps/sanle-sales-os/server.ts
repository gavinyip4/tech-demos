/**
 * Host entry for Cursor/Vercel Bun framework preset.
 * Detected only as root `server.ts` (not `server/index.ts`) plus vercel.json bunVersion.
 * One Bun.serve handles /api/* and Vite dist/ (see server/routes.ts serveStatic).
 */
import { createFetch, maxUpload } from "./server/runtime"

const fetchHandler = await createFetch()
const hosted = Boolean(process.env.VERCEL?.trim() || process.env.CURSOR_APP_ID?.trim())

if (hosted) {
  // Vercel Bun preset: call Bun.serve once at load; port/hostname are ignored on the host.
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
