# 三乐销售作战台

给三乐出口销售用的本地跟进台：客户分层、背调、情报卡片和钩子、三步节奏、历史采购价、报价试算、订单校验。界面是中文。不会自动发信，也不会自带价格。市场页和报价页同时显示原单位和美元/公斤：海关按公斤申报的用申报单价；按平方米或按片申报的，用知识库密度 1500 kg/m³ 和标准板 1220×2440 mm 折算，并标明口径。

```bash
bun install
bun run dev
```

开发时是 Vite（前端）+ Bun/Hono（`/api`）两个进程。发布后只跑 `bun run build && bun run start`（入口是根目录 `server.ts`：必须直接 `import` `hono`，再 `Bun.serve`，并带 `vercel.json` 的 `framework: bun` + `bunVersion`）：一个进程同时提供 `/api/*` 和 `dist/` 前端（含 SPA 回退）。不要只部署 Vite 静态产物。发布环境的 `Bun.serve` 也会设 `idleTimeout` / `maxRequestBodySize`，并把未捕获异常收成中文 JSON，避免浏览器只看到英文 Internal Server Error。

打开后默认是演示数据（邮箱都是 example.com）。导入本地客户文件：

```bash
bun run import -- peru <上传目录>            # 完整秘鲁包，或仅含「开发评分总表」的模板重排版 xlsx
bun run import -- shortlist <精简名单.xlsx> # 工作表「开发信导入」；若是全球客户总表会自动改走 global
bun run import -- global <全球客户总表.xlsx> # 工作表「客户总表」+ 可选交易明细
bun run import -- bundle <含 market.json 的目录>
bun run import -- dedupe                    # 预览同名重复（不改库）
bun run import -- dedupe --apply            # 合并同市场同名客户；线上请用数据页「去重」
```

导入按 `importKey` 更新；若评分总表缺 RUC 用了 `name:` 键、完整包又用了 `ruc:` 键，旧逻辑会留下两条。现在入库会按税号/规范化公司名对齐，数据页也可一键「去重」。数据页「写入已核实联系方式」只把公开网页上已核实、且能用的邮箱 / 电话 / WhatsApp 写到已有客户（公司名 + 国家），不新建客户，不覆盖手工改过的联系点。服务启动和每次导入名单后也会再写一次。客户页可以手工添加或修改邮箱、电话、WhatsApp。真实数据写在 `data/`，这个目录不进 git；上传的真实客户行也不要提交进 `sample-data/`。发布磁盘是只读的，线上 SQLite 只放临时目录。整库按小块快照进 Postgres，变更接口会等快照写完再返回。还原失败不会用演示库覆盖已有快照；已经有真实客户或手工联系人时，启动不会重灌演示数据。快照或迁移失败只写不含连接串的短日志，页面仍是中文错误。演示数据和已导入数据可以切换。系统不会外发。

今日里，客户回复后仍停在「待回复」。规格、数量、用途、港口四项都写上后，点一次「建成商机」，商机看板才出现一张「询盘确认」。登记回复不会自动建商机。首封开发信和这一封回信可以各填一句指令，只替换当前正文；指令为空不能提交。没有模型密钥时，指令作为草稿里的本机备注留下，不改写句子，也不写入价格、FOB 或交期。WhatsApp 仍只复制草稿。
