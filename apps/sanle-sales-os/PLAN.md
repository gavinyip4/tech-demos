# 三乐销售作战台 (Sanle Sales OS) — PLAN

> 目标一句话：用一套本地优先、中文优先、可视化的销售跟进系统，替换 Kimi 做的「三乐外贸业务台」网页，让销售/运营（Gavin）能 **先联系对的人 → 按节奏跟进 → 安全报价 → 低错率落单**，并可随时导入新国家的客户数据（先从秘鲁开始）。

## 1. 为什么重做（旧系统缺什么）

来自 `sanle-followup-review.md` 与 UX 走查：

- 草稿全是 S1，没有 S2/S3 节奏；`下次日期`、`最近联系`、`阶段` 全靠手填 8 个字段 → 本周待办永远是 0。
- 回复 / 退订 / 硬退信只是手动按钮，不会自动停掉后续步骤。
- 同样 3 个审批阻断在每封草稿上重复，没有批量清单；86 个客户 0 个负责人。
- 没有逾期 / SLA / 提醒；客户池不按价值排序；订单草稿存在浏览器本地，易丢。
- 没有 WhatsApp 步骤；没有报价与装柜辅助；没有校验规则和审计。

## 2. 用户与 MVP 边界

**单一用户先行**：Gavin（运营/销售），本机运行，SQLite 本地存储，**不自动发送任何消息**（只有复制 / mailto / 导出）。

### MVP（本 PR 交付）

| # | 结果 | 要点 |
|---|---|---|
| 1 | **客户与联系人注册表 + “先联系谁”排序** | 国家无关的数据模型；联系点（邮箱/电话/WhatsApp）逐条标 `已核实 / 较可能 / 未核实`、来源 URL、证据等级、退信/退订状态；去重；国家/市场/标签；可解释的优先级分 |
| 2 | **外联节奏引擎** | S1/S2/S3 三步（邮件 + WhatsApp 仅复制）；自动算下次日期（跳过周末）；回复/退订/退信自动停；`今日工作` 队列（逾期 / 今日 / 待审批 / 待回复 SLA）；负责人分配；**人工审批闸门**；文案规则检查（无价格/FOB/账期、去 AI 味、短、不超过 4 问） |
| 3 | **报价工作台** | 从 KB 读规格与装柜表（20'GP / 40'HQ，限重 28t）；成本/毛利计算器（所有成本均为用户输入，空值=待输入）；客户历史报价；决策提示（毛利底线、MOQ/单柜加价、Incoterm 风险、竞品区间=用户录入）；所有假设带「假设」标签；FOB 未确认则禁止标记“已报价” |
| 4 | **订单/PI 跟进** | 商机阶段看板；PI 清单（规格/数量/港口/付款/单证）；校验规则（厚度/尺寸/数量 vs 柜型、缺字段、三单一致、Incoterm/付款风险）；**所有变更写审计日志** |
| 5 | **客户管理与可视化** | 管道看板（拖拽改阶段）；国家/分层仪表盘；客户时间线；漏斗与节奏健康度图；世界地图 + 国家市场概览（卸货港分布、分层结构）；筛选 + 已保存视图 |
| 6 | **数据导入** | `bun run import` 把秘鲁 5 个 xlsx + dd_results.json + cleaned_records.csv 规整进 SQLite；国别适配器 + 通用“标准包”(CSV) 导入，可重复运行（upsert，不覆盖人工字段）；产出数据质量报告 |

### 明确不做（Deferred）

- 自动发送邮件 / WhatsApp、邮箱收信解析（回复靠人工“登记回复”）。
- 西班牙语/法语文案库（MVP 只有英文模板 + 中文策略说明；文案规则检查已语言无关）。
- 多用户登录与权限、团队协作评论、移动端 App / 微信推送（仅响应式布局 + 复制摘要）。
- 实时海关数据抓取、SMTP/WhatsApp 探测、CRM 外部同步（旧 `crm.py` 不可用，改为内部查重状态字段）。
- 自动生成 PI/CI/PL 的 Excel（本期只校验与导出文字清单）。
- 价格推荐：**永不编造价格**；只做用户输入成本的算术与提示。

## 3. 技术栈（一行理由）

| 层 | 选择 | 理由 |
|---|---|---|
| 脚手架 | `bunx create-vite` (react-ts) + `bunx shadcn@latest init -t vite` | 官方脚手架；shadcn 默认 nova 极简预设 |
| 运行时/包管理 | Bun；每个 app 自带 `bunfig.toml`（`minimumReleaseAge = 259200`，安装前创建） | 仓库规则 |
| 前端 | React 19 + Vite + Tailwind v4 + shadcn/ui + Recharts(shadcn chart) + react-router | 成熟、可视化组件现成 |
| 后端 | Bun + Hono（`bun --watch`），Vite 代理 `/api` | 一条命令起双进程；类型化 RPC，无框架黑盒 |
| 存储 | 本机 `bun:sqlite`（`data/` 不入库）。发布时 `cursor-app.json` 申请 Postgres，构建跑 `migrations/001_app_snapshot.sql`，运行时把 SQLite 文件快照进去 | 发布环境磁盘不保留本地文件；快照让已导入的客户在重启后还在。关系表仍在 SQLite，Postgres 只存这一份快照 |
| 校验 | zod | 接口入参与导入 schema |
| xlsx 读取 | exceljs | 稳定、纯 JS |
| 地图 | d3-geo + topojson-client + world-atlas | 不依赖地图服务，可离线 |
| 测试 | `bun test`（只测关键逻辑：装柜计算、节奏引擎、文案检查、订单校验、导入归一化） | 规划规则：只测关键逻辑 |

目录（按领域组织）：

```
apps/sanle-sales-os/
  bunfig.toml  PLAN.md  README.md  .gitignore (data/ 忽略真实数据)
  server/            Hono API、db(schema/migrations)、领域逻辑
    db/ schema.ts migrate.ts client.ts
    domain/ cadence.ts outreach-lint.ts priority.ts quote.ts order-validation.ts audit.ts
    importers/ pe-2026-12.ts bundle.ts normalize.ts cli.ts
    routes/ ...
  sample-data/       合成演示数据（标准包 CSV；可入库）
  data/              gitignored：raw/<country>/ 真实文件、*.db
  src/               React 前端（features/today, accounts, outreach, pipeline, quotes, orders, markets, data）
  tests/
```

## 4. 数据模型（国家无关）

- `markets(code, name_zh, name_en, region, priority, status)`：新增国家只需一行 + 一次导入。
- `accounts`：market_code、name、name_norm、legal_id/legal_id_type（RUC 等）、entity_type、product_route、tier(A/B/C/X)、rating_raw、tier_legacy、score、score_components(JSON)、light(绿/黄/红)、stage、owner_id、stock_check(内部查重状态)、flags、data_origin(real/sample)。
- `contacts`（人或部门）+ `contact_points`（email/phone/whatsapp/web）：confidence(`verified|probable|unverified`)、evidence_level(官网/目录/第三方/自述)、is_generic(公共邮箱)、source_id、delivery_status(`unknown|ok|bounced|unsubscribed|invalid`)、dedupe_key。
- `sources(url,name,tier A/B/C,supports,limits,checked_at)`。
- `trade_records`：海关/提单明细（去重标记、产品大类、异常提示、卸货港、来源国）。
- `cadences` / `cadence_steps` / `enrollments` / `outreach_tasks`（草稿→审批→已复制→手动已发）。
- `interactions`（时间线）、`deals`(阶段)、`quotes`(+`quote_lines`、输入/输出 JSON、假设列表)、`orders`(+`order_checklist`)、`competitor_prices`（仅用户录入）。
- `audit_log(ts, actor, entity, action, before, after)`、`saved_views`、`settings`、`import_runs`、`data_quality_issues`。

### 分层规则（来自上传数据的实际口径）

v5 评分（满分 100：产品匹配 30 + 样本规模 25 + 近期 15 + 持续 10 + 中国货源 10 + 渠道适配 10）→ `S≥75 / A≥65 / B≥50 / C≥35`，`X`=竞品/物流/非目标货描（隔离，不进开发队列）。应用分层：**A = S+A 级；B；C；X = 隔离**；MFB(相邻品类)通过 `product_route` 标注。旧版 “A优先4/B跟进8/C观察5/竞争3/剔除11” 保存在 `tier_legacy`，两套口径不一致处写入数据质量报告。

### 联系人置信度（来自“联系方式交叉核验”）

- **已核实 Verified**：官网/官方文件直接支持的公司公共入口（电话/邮箱），或本人/公司确认。
- **较可能 Probable**：公开项目联络邮箱、第三方目录的商业管理线索、高可信线索未投递验证。
- **未核实 Unverified**：第三方名录、历史目录、关联主体、格式异常或被“剔除/降级”的联系方式（保留但禁止发信，需人工升级）。
- 全部为“公共入口 ≠ 采购直邮”；系统不提供“已核采购决策人”级别（0 家），只在备注中标注。

## 5. 任务清单（垂直切片）

1. 脚手架 + shadcn + Bun/Hono/Drizzle 骨架，一条命令起双进程。
2. 数据模型 + 迁移 + 导入器（秘鲁适配器、标准包导入、数据质量报告）+ 合成样例数据；对真实上传跑一遍并汇总。
3. 领域逻辑（节奏、文案规则、优先级、装柜/报价、订单校验、审计）+ 测试。
4. UI：今日工作 → 客户列表/详情 → 外联节奏与审批 → 看板 → 报价台 → 订单 → 市场总览 → 数据导入页。
5. 验证：`bun test`、截图、屏幕录制（仅合成数据，无真实邮箱/电话）。

## 6. 默认假设（Open Assumptions，已按默认执行，需 Gavin 确认）

1. KB 里的规格/装柜表为权威；价格表为空，**系统不内置任何售价**。KB 的附加费（单柜 +RMB1000、40HQ +RMB800、托盘 150/300 元、汇率 6.7）作为**可编辑默认值并标“KB口径·待确认”**，托盘费是否售价/押金仍待工厂确认。
2. 毛利底线默认 10%（仅为占位假设，界面标“假设”），需 Gavin 改成真实底线。
3. 节奏默认：S1 第 0 天邮件；S2 +4 个工作日（有 WhatsApp 联系点则为 WhatsApp 复制稿，否则邮件跟进）；S3 +7 个工作日邮件收尾；回复 SLA 24 小时；待审批超过 1 个工作日算逾期。均可在设置里改。
4. 真实数据只存在 `data/`（gitignored）；仓库只含合成样例（`example.com` 邮箱、虚构公司名）。截图/PR 不含真实邮箱电话。
5. 默认负责人：Gavin；其余人员在设置中增加；无登录。
6. 文案默认英文；秘鲁客户若需西语，后续加西语模板（MVP 的规则检查已通用）。
7. 签名里的 WhatsApp/网址不入库，由 `设置 → 签名` 填写（默认占位）。
8. 旧版 Excel 里 “三乐存量=本文件未识别” **不等于**内部无成交：所有账户默认 `内部查重=待查`，审批前必须勾选。
9. 两套秘鲁分层（旧 A4/B8/C5 vs v5 S/A/B/C）以 v5 为准，旧值保留；冲突在数据质量页展示。
10. 世界地图仅用于展示国家级概览；城市级地图延后。

## 8. 2026-12-03 追加（仍属 MVP）

同一套本地应用，不自动发信，不编价格。

| 结果 | 做法 |
|---|---|
| 背调 | 按已导入提单做结构化简报：买什么、向谁买、间隔、最近一票、中国货源占比。叙述句一律标「待核实」。没有记录就写缺口，不补故事。 |
| 历史采购价 | 报价台第一块只展示中国原产、且金额和数量单价都大于 0 的票。厚度和尺寸只从货描里的明确写法读取。金额为 0、没有单价、单位不是平方米、没写 FOB/CIF，都标成缺口，不除出单价。 |
| 钩子 | 最多 3 条，每条有证据和置信度（可引 / 参考 / 存疑）。只把可引或参考写进 S1。存疑留在卡片。三乐能接的说法来自知识库，交期和包装带「待业务确认」。信里不提提单。 |
| 防石沉大海 | 未核实联系点不能批准。审批屏有发出前清单：联系点、一个钩子、一个问题、无价格。S1 登记发出后自动排 S2，并在 2 个工作日后放一条「电话 / WhatsApp 核对是否收到」。回复、退订、退信仍停止后续。 |

仍缺：收件箱自动识别回复、西语模板、把秘鲁货描里没有毫米数的票补成规格（不猜）。

## 9. 2026-12-03 语气与情报层

开发信改成工厂销售的口气：称呼用公司名，第一句是排序最高且不是存疑的钩子，后面只留一个问题。排序是无机地板、第二供应源、湿区、零售包装、断档、规格、外墙。无机地板只在货描或路线出现 SPC、瓷砖、无机地板或潮湿地面时出现。知识库没有 SPC 缺陷表，信里只把它写成另一种选择；瓷砖只使用知识库里的冰冷、易碎。规格数字不写进信。只有路线、货描没写的，标存疑，不进信。存疑外墙同样只留在卡片。信里仍不写价格、交期天数、提单或海关。

情报按客户一张看板，不是长文。字段在 `research_items`：类型（社媒 / 国别 / 政策 / 公司）、一句话、利弊、置信度、来源、日期、找到或未找到。竞品份额不入库，按这家已导入、能点名的出口商比较近两年和更早年份的票数。

| 现在会做 | 还要定时任务才算 |
|---|---|
| 演示客户预置卡片，并标「演示」 | 每天扫 LinkedIn / Facebook / Instagram |
| 刷新研究：档案里有真实官网就抓一次标题，失败记未找到 | 登录墙后面的社媒主页 |
| 国别和湿区/防火卡片来自知识库已写口径，缺条文就写未找到 | 各国建筑规范原文 |
| 秘鲁导入时在 `expodeco_2025.txt` 里对长公司名；PDF 不解析 | 解析 `expodeco_2026.pdf`、招聘网站 |
| 竞品只比这家样本里的出口商票数 | 全国市场份额、价格 |

刷新不是监控。没有抓到的渠道写未找到，不编价格。

## 10. 询盘收件箱、签名和手机

签名固定这一句，改 `server/domain/signature.ts` 里的 `SIGNATURE_TAGLINE` 就能换：

`Boards that hold up to humidity, termites and fire — with factory backup when supply slips.`

中文对照（不写进信）：板要扛得住潮湿、白蚁和火；供货一滑，还有工厂顶上。

英文开发信里的供应方用 factory，不用 mill。潮湿、白蚁、防火来自知识库（防潮防霉、防霉防白蚁、A 级防火），签名不写认证编号，也不写价格。

询盘是单独的管道，不代替商机看板。邮件 IMAP、Gmail、邮件 API、WhatsApp 企业号都先占位。密钥没配时页面用演示线程。粘贴对话只在本机入库。`POST /api/inbound/whatsapp` 在 `WHATSAPP_WEBHOOK_VERIFY_TOKEN` 未配置或对不上时直接拒绝，不会收未认证的载荷。规则命中标「待核实」，并给出阶段、负责人、下一步和 SLA。不会自动回复。刷新官网只抓 http(s) 公网地址，内网、本机、元数据和跳进这些地址的请求都丢掉；有客户官网名单时，主机名还要在名单里。

以后若接线上，代码会读这些环境变量，值不入库：`MAIL_IMAP_HOST`、`MAIL_IMAP_USER`、`MAIL_IMAP_PASSWORD`、`WHATSAPP_ACCESS_TOKEN`、`WHATSAPP_WEBHOOK_VERIFY_TOKEN`。Gmail 的 OAuth 名字还没读，先不绑。

手机上今日工作先出草稿，客户列表和询盘改成单列，导航可以横滑。仍不好用的地方：商机看板要横滑、地图和报价试算的宽表、数据导入页、图表横轴上的长名字。

加纳和肯尼亚的审核通过精简名单用 `bun run import -- shortlist`，也可以在「数据」页上传。公共邮箱标成较可能的公司入口，不标已核实的个人买家。替补联系人先标成不要联系。审批保持人工，`externalSendEnabled` 固定为关。登录后的 `POST /api/import/peru` 和 `POST /api/import/shortlist` 收文件或 zip，只回数量，不回邮箱。秘鲁 zip 里如果带了精简名单，会一起导入。`POST /api/import/local-pack` 只在没有 `DATABASE_URL` 的本机读取上传目录，发布后的网站不提供。预览环境不打开正式客户库。右上角「演示 / 已导入」决定看见哪一批；上传成功会切到已导入。

## 11. 已核实公开联系点 + 手工修改

只入库 `docs` 里标成「已核实」、而且能用来联系的邮箱 / 电话 / WhatsApp。较可能、未核实、写明不采用的号码不入库，也不新建客户。

对上规则：同一市场（秘鲁 PE / 加纳 GH）里，规范化公司名相等或互为前缀，或 RUC / 客户 ID（如 `GH-005`、`ruc:`）精确相等。一家客户同时对上两家目录就跳过。同一联系点已存在则升级置信度；证据是「手工添加」或「手工修改」的不覆盖。

写入时机：服务启动（快照进 Postgres 之前）、名单导入之后、数据页「写入已核实联系方式」。客户页有「添加或修改联系方式」，可改邮箱、电话、WhatsApp。

## 12. 发布后客户数据不能丢

线上磁盘是只读的，SQLite 只能放临时目录，每次发布或重启都是空的。持久化只靠 Postgres 里的整库快照。

之前有三处会把已导入客户和手工联系人清掉：

- 变更接口返回后才用 1 秒定时器写快照。进程被发布重启杀掉时，这一次写入还没进 Postgres，临时文件也没了。
- 启动时如果快照没还原成功（或还原出来的文件打不开），仍会把刚灌好的演示库写回 Postgres，盖掉原来的快照。
- `demoBriefVersion` 不是当前版本时，启动会清演示客户并重灌示例包。库里已经有真实客户或手工联系人时不能再走这条路。

做法：快照按 48KB 一块用十六进制写入 Postgres（避开二进制参数和单条过大的 bytea）；变更接口等快照写完再返回；还原失败且库里已有内容时不覆盖；已有真实客户或手工联系人时跳过演示重灌。

## 7. 再评估点

第一条端到端切片（导入 → 今日工作 → 审批 → 手动已发 → 下次日期）跑通后，再回看是否需要邮箱收信解析、西语模板和多用户。
