import { createContext, useContext, useMemo, useState, type ReactNode } from "react"

type Origin = "sample" | "real"
const Ctx = createContext<{ origin: Origin; setOrigin: (o: Origin) => void }>({ origin: "sample", setOrigin: () => {} })

export function OriginProvider({ children }: { children: ReactNode }) {
  const [origin, setOriginState] = useState<Origin>(() => (localStorage.getItem("sanle-origin") === "real" ? "real" : "sample"))
  const value = useMemo(() => ({
    origin,
    setOrigin: (next: Origin) => {
      localStorage.setItem("sanle-origin", next)
      setOriginState(next)
    },
  }), [origin])
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export const useOrigin = () => useContext(Ctx)
