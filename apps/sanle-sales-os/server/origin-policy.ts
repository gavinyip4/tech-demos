import { hostedRuntime } from "./db/client"
import type { Origin } from "./queries"

/** On hosted deploys, API always serves imported customers — never demo/sample. */
export function effectiveOrigin(queryOrigin: string | undefined): Origin {
  if (hostedRuntime()) return "real"
  return queryOrigin === "real" ? "real" : "sample"
}

export function customersOnlyDeploy(): boolean {
  return hostedRuntime()
}