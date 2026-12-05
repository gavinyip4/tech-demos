import { useQuery } from "@tanstack/react-query"
import { createContext, useContext, useMemo, useState, type ReactNode } from "react"
import { api } from "@/lib/api"
import { ORIGIN_STORAGE_KEY, readStoredOrigin, type Origin } from "@/lib/origin-storage"

type ImportStatus = { customersOnly?: boolean }

type OriginCtx = {
  origin: Origin
  setOrigin: (o: Origin) => void
  /** Private hosted deploy: no demo toggle, always real customers. */
  customersOnly: boolean
}

const Ctx = createContext<OriginCtx>({ origin: "real", setOrigin: () => {}, customersOnly: false })

export function OriginProvider({ children }: { children: ReactNode }) {
  const status = useQuery({
    queryKey: ["import-status"],
    queryFn: () => api<ImportStatus>("/api/import/status"),
    staleTime: 60_000,
  })
  const customersOnly = status.data?.customersOnly ?? false
  const [localOrigin, setLocalOrigin] = useState<Origin>(() => readStoredOrigin(localStorage.getItem(ORIGIN_STORAGE_KEY)))
  const origin = customersOnly ? "real" : localOrigin
  const value = useMemo<OriginCtx>(() => ({
    origin,
    customersOnly,
    setOrigin: (next: Origin) => {
      if (customersOnly) return
      localStorage.setItem(ORIGIN_STORAGE_KEY, next)
      setLocalOrigin(next)
    },
  }), [origin, customersOnly])
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export const useOrigin = () => useContext(Ctx)