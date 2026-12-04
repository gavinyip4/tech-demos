export function historyNote(
  accounts: { isError: boolean; isPending: boolean; error: unknown },
  history: { isError: boolean; error: unknown; data?: { chinaPrices: { note: string } } },
  hasAccount: boolean,
): string {
  if (accounts.isError) {
    const message = accounts.error instanceof Error ? accounts.error.message : ""
    return message || "客户列表没有读出来，历史采购价也停在这里。"
  }
  if (!accounts.isPending && !hasAccount) return "没有可选客户，读不了历史采购价。"
  if (history.isError) {
    const message = history.error instanceof Error ? history.error.message : ""
    return message || "读取导入记录失败"
  }
  return history.data?.chinaPrices.note ?? "正在读导入记录…"
}
