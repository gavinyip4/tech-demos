import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { BrowserRouter, Route, Routes } from "react-router"
import { Shell } from "@/components/shell"
import { OriginProvider } from "@/origin"
import { AccountPage } from "@/pages/account"
import { InboxPage } from "@/pages/inbox"
import { AccountsPage } from "@/pages/accounts"
import { DataPage } from "@/pages/data"
import { MarketPage } from "@/pages/market"
import { OrdersPage } from "@/pages/orders"
import { PipelinePage } from "@/pages/pipeline"
import { QuotePage } from "@/pages/quote"
import { TodayPage } from "@/pages/today"

const client = new QueryClient()

export default function App() {
  return (
    <QueryClientProvider client={client}>
      <OriginProvider>
        <BrowserRouter>
          <Routes>
            <Route element={<Shell />}>
              <Route index element={<TodayPage />} />
              <Route path="inbox" element={<InboxPage />} />
              <Route path="accounts" element={<AccountsPage />} />
              <Route path="accounts/:id" element={<AccountPage />} />
              <Route path="pipeline" element={<PipelinePage />} />
              <Route path="quotes" element={<QuotePage />} />
              <Route path="orders" element={<OrdersPage />} />
              <Route path="orders/:id" element={<OrdersPage />} />
              <Route path="markets" element={<MarketPage />} />
              <Route path="data" element={<DataPage />} />
            </Route>
          </Routes>
        </BrowserRouter>
      </OriginProvider>
    </QueryClientProvider>
  )
}
