import { useQuery } from "@tanstack/react-query"
import { NavLink, Outlet } from "react-router"
import { api } from "@/lib/api"
import { useOrigin } from "@/origin"

const LINKS = [
  ["/", "今日"],
  ["/inbox", "询盘"],
  ["/accounts", "客户"],
  ["/pipeline", "商机"],
  ["/quotes", "报价"],
  ["/orders", "订单"],
  ["/markets", "市场"],
  ["/data", "数据"],
]

export function Shell() {
  const { origin, setOrigin } = useOrigin()
  const status = useQuery({ queryKey: ["import-status"], queryFn: () => api<{ realAccounts: number }>("/api/import/status") })
  return (
    <div className="min-h-screen bg-muted/30 text-foreground">
      <aside className="fixed inset-y-0 hidden w-52 flex-col border-r bg-background p-4 md:flex">
        <div className="text-sm font-semibold">三乐销售作战台</div>
        <div className="mt-1 text-xs text-muted-foreground">先联系对的人，再跟，再报价</div>
        <nav className="mt-6 flex flex-col gap-1">
          {LINKS.map(([to, label]) => (
            <NavLink key={to} to={to} end={to === "/"} className={({ isActive }) => `rounded-lg px-3 py-2 text-sm ${isActive ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}>
              {label}
            </NavLink>
          ))}
        </nav>
        <div className="mt-auto text-xs leading-5 text-muted-foreground">不会自动发信。价格只来自你填的数字。</div>
      </aside>
      <div className="md:pl-52">
        <header className="sticky top-0 z-20 border-b bg-background/90 px-3 py-2 backdrop-blur md:px-4">
          <div className="flex items-center gap-2">
            <nav className="flex min-w-0 flex-1 gap-1 overflow-x-auto md:hidden">
              {LINKS.map(([to, label]) => (
                <NavLink key={to} to={to} end={to === "/"} className={({ isActive }) => `shrink-0 rounded-full px-3 py-1 text-xs ${isActive ? "bg-primary text-primary-foreground" : "bg-muted"}`}>
                  {label}
                </NavLink>
              ))}
            </nav>
            <div className="ml-auto flex shrink-0 whitespace-nowrap rounded-full border p-0.5 text-xs">
              <button className={`rounded-full px-3 py-1 ${origin === "sample" ? "bg-primary text-primary-foreground" : ""}`} onClick={() => setOrigin("sample")}>演示</button>
              <button className={`rounded-full px-3 py-1 ${origin === "real" ? "bg-primary text-primary-foreground" : ""}`} onClick={() => setOrigin("real")}>已导入</button>
            </div>
          </div>
          {origin === "sample" && (status.data?.realAccounts ?? 0) > 0 && (
            <button className="mt-2 block text-left text-xs text-primary underline" onClick={() => setOrigin("real")}>
              已导入 {status.data?.realAccounts} 家真实客户。点这里从演示切过去。
            </button>
          )}
          {origin === "real" && status.data?.realAccounts === 0 && (
            <p className="mt-2 text-xs text-muted-foreground">还没有已导入客户。到「数据」页上传秘鲁包和精简名单。</p>
          )}
        </header>
        <main className="p-3 md:p-6">
          <Outlet />
        </main>
      </div>
    </div>
  )
}
