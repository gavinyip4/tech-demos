/** Shared copy when the live customer list is empty (hosted or 已导入). */
export const CUSTOMER_UPLOAD_HINT =
  "还没有客户。请到「数据」页上传两份资料：① 加纳/肯尼亚精简名单或全球客户总表；② 秘鲁包（zip 或多文件）。上传成功会写入持久库，刷新或重启后仍在；若提示「导入没有写入持久库」请立刻重传。"

export function CustomerEmptyCallout() {
  return (
    <div className="rounded-xl border border-primary/30 bg-primary/5 px-4 py-3 text-sm leading-relaxed text-foreground" role="status">
      {CUSTOMER_UPLOAD_HINT}
    </div>
  )
}