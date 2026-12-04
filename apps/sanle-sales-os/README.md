# 三乐销售作战台

给三乐出口销售用的本地跟进台：客户分层、背调、情报卡片和钩子、三步节奏、历史采购价、报价试算、订单校验。界面是中文。不会自动发信，也不会自带价格。

```bash
bun install
bun run dev
```

开发时是 Vite（前端）+ Bun/Hono（`/api`）两个进程。发布后只跑 `bun run build && bun run start`（入口是根目录 `server.ts` 里的 `Bun.serve`，并带 `vercel.json` 的 `bunVersion`）：一个进程同时提供 `/api/*` 和 `dist/` 前端（含 SPA 回退）。不要只部署 Vite 静态产物。

打开后默认是演示数据（邮箱都是 example.com）。导入本地客户文件：

```bash
bun run import -- peru <上传目录>
bun run import -- shortlist <审核通过精简名单.xlsx>
bun run import -- bundle <含 market.json 的目录>
```

真实数据写在 `data/`，这个目录不进 git。发布后的私有应用把这份库快照进自己的 Postgres，重启还在。演示数据和已导入数据可以切换。系统不会外发。
