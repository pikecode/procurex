# 服务器部署

### 2026-12-25｜1224需求 API／后台已部署，小程序1.12.0开发版已上传

- 来源提交 `195b86d87073ab9b486a5a9641f81a01b79f18d6` 已推送 `main`。北京时间 09:06:50 完成 `20261225-1224-workflow` API／后台切换与核验，流水线结果 `SUCCEEDED`；网站 https://pr.moshuo.fun 。API 健康、公网入口及匿名权限、全部新后台资源摘要一致，生产只读正式账单价侧样例通过。未进行生产业务写入。
- 本轮无数据库迁移，schema 与线上一致。切换前数据库完整快照及附件全量清单完成离机 SHA-256 核验：1,619 个文件、1,472 个对象，本次补传 117 个；其他容器保持原状态。发布包 SHA-256：`241de66fd23f58b774dcff29a0656b734ec2e1cc1ec6e71beb1651bbd29a0d8c`；数据库快照：`e11b7aaaefee17b7d7337aba23193bc5769a51c4dd452489600e32d65a7058a3`；附件清单：`50d9f6548a1750de97b4b4d4e8d49904ed61bc6c884efd47c189d6c17163db79`。
- 小程序 1.12.0 于北京时间 09:07:09 上传开发版成功，867,109 字节，来源同一提交。未设置体验版、未提审或正式发布，真机验收待完成。自动阶段记录及完整汇报位于本机 `var/releases/pipeline/20261225-1224-workflow/`；远端备份位于 `/opt/procurex/backups/20261225-1224-workflow/`。
- 未复验截图中的生产结算单 `PS45E9A2029228441DA59037EFA34341A7`；此前生产截图所指历史备注缺失仍需依据具体单据核对。未改生产订单、收货、价格、审批或资金。工时未确认结算。

### 2026-12-22｜采购页网络修复后台已部署、小程序1.11.1已上传

- 来源`eeb14fa3607eadde4632f71aa6c542811a2e29de`已推送main。北京时间21:56:54切换后台至`20261222-purchaser-network`，21:57:06验证通过；21:57:15小程序1.11.1开发版上传成功，863268字节；流水21:57:16结束SUCCEEDED。未设体验版、提审或正式发布。
- 仅更新后台JSON压缩配置及小程序；API镜像与启动时间不变，无数据库迁移。运行gzip配置、远端解锁、公网健康、匿名权限及58个静态资源通过；生产READ ONLY核对775订单、656申请、76账单及正式账单价侧。真机及公网鉴权订单传输实测未完成，旧部署凭据一次登录401后未重试或重置。
- 数据库完整备份及1490附件文件／1355对象异机核验完成，增量137对象；备份位于`/opt/procurex/backups/20261222-purchaser-network/`，保留上一版本供仅应用回退。未修改生产订单或资金，工时未确认结算。[发布汇报](../planning/2026-12-22-purchaser-network-release.md) · [分析与修复](../planning/2026-12-22-purchaser-network-repair.md)。


### 2026-12-21｜账期结算单 20261221-statement-inbox

- 已从 `20261220-release-pipeline-v3` 切换至 `20261221-statement-inbox`，来源 `aa6052c8cbb34baef89fa625d6e1037ac0b5f828` 已推送 main。北京时间 19:35:13 完成 API 和后台切换，19:35:22 流程成功结束。已复核 current 指向、两个容器镜像、API 健康状态与远端解锁。无数据库迁移，无小程序上传。
- 公网首页、健康检查、匿名访问待办接口拦截及 58 个静态资源通过验证。只读检查涵盖订单、申请、账单、待办和五种角色的正式账单样本。详见[实施与验收记录](../planning/2026-12-21-statement-implementation.md)。
- 数据库及附件已完成异机核验。附件 1347 个文件，共 341214156 字节，去重后 1218 个对象，本次增量补传 77 个。服务端备份目录为 `/opt/procurex/backups/20261221-statement-inbox/`，对象库为 `/opt/procurex/backups/attachment-objects/`。本机发布清单和结果位于 `var/releases/pipeline/20261221-statement-inbox/`。如需回退，按[发布流程](2026-12-20-release-pipeline.md)恢复上一版本应用及配置，保留新增业务数据。
- 发布包 SHA-256 为 `32c7282ad7ab9edf60e55e96835e0d84edfb1c0404bf2569a7bd163ca79b8d2b`，数据库快照为 `f028822e89461e4bd65835561a4d8d83d256895328c7571e01ec94a5bd588ff2`，附件清单为 `3fb539e498faadf0f80b15b343f43d59e902e517f0b70d8738f04a832028007b`。

### 2026-12-20｜统一流程首次真实发布20261220-release-pipeline-v3完成

- 来源`99f4a2ce83ce933b43c9c63de74d4692cba9227c`已推送main。API／后台于北京时间18:06:54切换，18:07:03核验完成，自动流水结果SUCCEEDED。网站 https://pr.moshuo.fun 。
- 本次使用统一预检、构建、锁、备份、切换、验证与回执记录。成功该次流程212.79秒；异机备份完整核验13.01秒，完整附件清单1266文件／1141对象，仅补传10对象、2095408字节内容。数据库每次完整快照不变。
- 小程序源码、版本和上传脚本均未变化，明确REUSED已上传1.11.0开发版回执，原上传16:29:22、860100字节、来源7d3e9b2；没有重复上传、提审或正式发布。
- 本地31项发布／备份、16项工时、350项单元、8项后台请求、379项小程序、17项会话及WCC35／WCSC39通过；Linux镜像内350项单元、Nginx配置通过。运行镜像装入已验证编译产物，安装Linux依赖，不在生产服务器重复TypeScript全量编译。
- 109条迁移名称和摘要一致，无迁移；运行环境逐字节保留。公网健康和匿名401、3个直接入口及57个JS／CSS逐字节通过；旧638个静态资源摘要一致。生产READ ONLY抽查706张可见订单、588张申请、64张账单及正式账单三价侧，其他6个容器ID和启动时间不变。
- 发布包SHA-256：`cbbe28d32929598d25a0bfbbba9248c8152913f584a1e163d940c3a4078d6404`；数据库快照：`a85fb94cdcabc0cd8bdd30ece006129426bf41dfa9479c8b09516202365eab54`；附件完整清单：`5104abf472a000f7ce7a40822eb4d61e5284d824a01d1e1a62c9997a0f8f6164`。
- 备份在`/opt/procurex/backups/20261220-release-pipeline-v3/`，附件内容在`/opt/procurex/backups/attachment-objects/`，离机副本及全部对象已校验。本机自动结果在`var/releases/pipeline/20261220-release-pipeline-v3/`。旧`20261220-statements`目录、镜像和配置保留，回退不覆盖新业务数据库。
- 首次本机父目录初始化遗漏在连接生产前修复；原编号及-v2的Linux重复编译堆内存失败均停于准备阶段并释放锁，失败记录保留，-v3成功。在线备份不宣称停写一致性恢复演练，工时未确认结算。
- [首次上线与实测](2026-12-20-release-pipeline-first-deployment.md) · [统一发布操作](2026-12-20-release-pipeline.md) · [自动台账](../planning/worklogs/2026-12-20-worklog.md)

### 2026-12-20｜20261220-statements API／后台已部署，小程序1.11.0已上传

- 业务提交`7d3e9b2d3d8d09505c90762e8f39ad69dd5f3de4`已推送main。补齐原账单入口、第四部分金额与阶段备注，扩展月份／授权门店／真实确认阶段筛选。此前已核对的历史文档清单同时归档。
- API及后台于北京时间16:37:53切换至`20261220-statements`并通过健康检查。网站 https://pr.moshuo.fun 。小程序1.11.0于16:29:22上传开发版成功，860100字节，来源同一业务提交；回执`var/releases/miniprogram/1.11.0/uploaded.json`。未设体验版、未提审或正式发布，真机及业务验收待进行。
- 本地后端／后台构建、350项单元、379项小程序、4项账单数据库／HTTP专项、WCC35／WCSC39原生静态编译、三角色32笔长账单HTML／PDF／打印验证通过。服务器Linux镜像内350项单元和Nginx配置通过。
- 发布包SHA-256：`edd17181918141e37abaacccc4b1d1e0d679607c1cc62d608af16dca9858040f`。109条迁移名称和摘要与线上全部一致，无迁移；依赖锁与旧版一致，运行配置逐字节保留，现结开启、微信订阅关闭。
- 切换前数据库在线快照、附件归档及旧配置位于`/opt/procurex/backups/20261220-statements/`，本机异机副本完成完整摘要校验。数据库SHA-256：`b6f5725858ec0b0884aa7d35a8d5cac2fd26d0fe99e3137d93d47ffc765bb7a0`；附件归档：`9f71a1bbb21ea9b6a9917f2cbe1c9accb16e01323d7d05018354ff5c3902c656`。在线附件归档不等于停写一致性恢复演练。
- 公网7个入口及9个新JS／CSS与本机一致，readiness正常、匿名敏感接口401；生产READ ONLY事务读取706张可见订单、587张申请和64张账单，并抽查正式账单三价侧、冻结内容和月／门店筛选。未执行生产审批、付款、调价或历史订单调整。
- 旧后台550个静态文件摘要一致，154个小程序源码留档文件一致。其他6个容器ID与启动时间不变。旧`20261219-order-billing`目录、镜像和配置保留；回退只切应用，不以旧全库覆盖新业务。
- 提交推送、部署、开发版上传和汇报分别登记BILL-1220-COMMIT／DEPLOY／UPLOAD／REPORT；命令、并行传输和执行时段不得重复相加，工时未确认结算。[发布汇报](../planning/2026-12-20-statement-release-summary.md) · [修改记录](../planning/2026-12-20-statement-entry-and-evidence-changes.md)

### 2026-12-19｜20261219-order-billing API/后台已部署，小程序 1.10.0 已上传

- 业务提交 `84770ff1b770c40a01ed0cce6ec30965d5b4555c` 已推送 main，保留商品详情入口提交 14f4439 与 5789509。[可汇报修改总结](../planning/2026-12-19-order-billing-release-summary.md)及[逐项验收](../planning/2026-12-19-order-and-statement-changes.md)。
- 整合后构建、350 项单测、374 项小程序逻辑及原生编译通过。订单账单 94 项隔离库集成已通过，三角色商品金额、账单导出和长账单凭证分页浏览器验证通过。镜像沿用原 Linux 依赖，不在业务服务器编译 TypeScript；新 Linux 镜像内 350 项单测通过。
- 发布包 SHA-256：`3e06580bd52f6d8ba939dab663e57fb1f9c7307d6cc80f60c50f2fda29f019d5`。根依赖锁与旧版本一致，109 条迁移名称与摘要全部匹配，无迁移。运行配置逐字节保留，现结开启、微信订阅关闭。
- 切换前备份数据库在线快照、私有附件及旧配置，并在本机完成异机副本摘要校验。备份目录 `/opt/procurex/backups/20261219-order-billing/`；本机证据 `/private/tmp/procurex-release-20261219-order-billing/`。数据库 SHA-256：`2478df1bc2dce7d4cbabc216b67b0eb62a656605994214ae797abeaab4945d0c`；附件归档 SHA-256：`35a06e0a14f7e96b20639ec08979d051351d68d6cb7747387c47e23f10ab6a13`。不将在线附件归档宣称为停写的一致性恢复演练。
- 21:46:13 切换 API、后台及 current 至 `20261219-order-billing`，两项服务健康；其他 6 个容器的 ID 和启动时间不变。保留 `20261219-products`、原 API 镜像 `20261217-orders`、旧配置与 `shared/compose.env.before-20261219-order-billing` 供应用回退，禁止用旧整库覆盖新业务。
- 公网 7 个路由、9 个新资源逐字节核验通过；匿名订单、采购申请及账单均为 401，readiness 正常。上一在线后台镜像 454 个资源摘要与新容器一致，上一入口资源仍返回 200。桌面 1440 和手机 390 宽度登录页无脚本错误。
- 生产只读事务查询 704 张可见供应商订单、580 张采购申请和 64 张账单并抽查详情；未执行生产合单、审批、付款或历史订单改写。149 个小程序源码留档文件与本机摘要一致。
- 小程序 1.10.0 于 21:40:27 上传开发版成功，849,139 字节，业务提交同上。回执 `var/releases/miniprogram/1.10.0/uploaded.json`。未设体验版、未提审或正式发布；真实账号及真机操作待验。
- 整合、提交、部署、上传与汇报分别登记自动任务 ORDER-1219-INTEGRATE／COMMIT／DEPLOY／UPLOAD／REPORT，执行时间未确认结算。

### 2026-12-19｜20261219-products 后台已部署，小程序 1.9.0 已上传

- 业务提交 `26f12d96763b8c196508db395667f9c1cb546260` 已推送 main。[本轮方案、估时及验收](../planning/2026-12-19-product-detail-and-supply-optimization.md)。包含商品详情页、少发分批确认、模板待处理角标、首选列强调与批量设置入口。
- 发布前已完成后台类型和生产构建、350 项单测、364 项小程序逻辑测试、8 项后台请求测试，以及 34 个模板/脚本和 38 个样式的原生编译。浏览器模拟交互和原生样例排版已验。新增首选保护及关联跳过测试通过；模板扩展测试的一项原有账期覆盖断言失败在 HEAD 基线复现，保留待核对。
- 本轮无 API 代码、依赖锁文件或数据库结构变更。仅发布后台，API 固定使用 `procurex-api:20261217-orders`，新 release 副本的 Compose 已显式固定此镜像。后台镜像沿用旧 Nginx 基础并覆盖新静态产物，旧哈希资源保留。
- 发布包 SHA-256 为 `19330b632864d2ec72a588b6fa2747ecfa1d1dfd6c2fe5889b065da62e892cb0`。首次独立 Nginx 检查缺少正式上游环境变量而失败，此时尚未切换。补齐 `ADMIN_API_UPSTREAM=http://api:3100` 后配置检查通过。13:31:24 已切换后台和 current，API、两个数据库及其他项目共 7 个容器的 ID 与启动时间逐项一致。迁移仍为 109 项，未执行迁移。
- 备份元数据在 `/opt/procurex/backups/20261219-products/`，包含旧运行配置、前后容器清单和小程序文件校验。旧 release `20261217-orders`、旧后台镜像和 `shared/compose.env.before-20261219-products` 保留。仅后台回退时恢复上述 compose.env 和 current，再仅更新 admin 服务，保持 API 固定镜像及运行配置。
- 公网首页、商品管理、模板、供应商订单及账期确认入口均返回 200，并与本地产物一致。主 JS/CSS 及 Products、Templates 模块逐字节匹配。1440/390 像素宽度登录页渲染无脚本错误，readiness 正常，匿名商品和配置异常接口为 401。旧验收账号尝试一次返回 401，未重置凭据，未将其计为登录后验收通过。
- 容器内通过只读事务读取 172 个商品、7 个模板、0 项配置异常，并抽查一件商品的 6 个模板关联。新 release 的 149 个小程序留档文件与本机逐项 SHA-256 一致。现结开启、微信订阅关闭。未对生产订单或资金写入。
- 微信开发版 1.9.0 于北京时间 13:29:57 上传成功，846,055 字节，来源同一业务提交，回执 `var/releases/miniprogram/1.9.0/uploaded.json`。未设体验版、未提审或正式发布，真机联验待完成。
- 本机过程日志及归档位于 `/private/tmp/procurex-release-20261219-products/`，自动任务 `RELEASE-1219` 记录在[12 月 19 日台账](../planning/worklogs/2026-12-19-worklog.md)，工时待人工核对。


### 2026-12-17｜20261217-orders 已部署，小程序 1.8.0 开发版已上传

- 业务提交 `0c5d570071b4f5cb3821624ee10c523b1cf18294` 已推送 main。此次包含同日补货合单、采购收货审核、账单导出和订单查询优化。[需求及验收记录](../planning/2026-12-17-1212-changes.md)。
- 本地构建、后台类型检查、350 项单元测试、353 项小程序逻辑测试、17 项会话测试及 33 项模板和 37 项样式原生编译通过。API 沿用旧镜像 Linux 依赖，锁文件一致，新镜像内 350 项单元测试通过。发布包 SHA-256 为 `74c8be47488b35983baf0a07607207b4977ba7e9f870ac4ace752f14d1b5fa0a`。
- 先预复制 1,083 个附件，停写后重新校验文件清单及逐文件摘要。首次本机等待超时，旧 API 停止后延长等待并重试，首次未执行迁移。迁移前已核验数据库备份可读、附件归档可读及异机副本一致。服务器备份在 `/opt/procurex/backups/20261217-orders/`，本机临时副本在 `/private/tmp/procurex-release-20261217-orders/backup/`。
- 数据库备份 SHA-256 为 `81b2bb92b4c6e465e4049fa7aac53a0d52c3a27513d3da3c5e846de23f443b8e`，附件归档为 `a53230f81df335f4daa381f3718af730d12d120370f21ccde24cee51828bcd09`。新增 `202612170001_combined_orders` 和 `202612170002_receipt_review`，107 项增至 109 项，全部校验值匹配，80 张业务表原有列的行数和内容摘要一致。
- 北京时间 21 时 22 分 API、后台和 current 已切换。保留原运行配置，现结开启、微信订阅关闭。另 6 个容器的 ID 和启动时间不变。旧版本 `20261211-billing` 和 `shared/compose.env.before-20261217-orders` 保留。涉及新合单或待审记录时，回退应用前须核对旧版兼容性，禁止用旧备份覆盖新业务。
- 公网首页、模板、供应商订单、账期确认和改价入口与本机构建一致，JS、CSS 逐字节匹配。数据库就绪，匿名订单和账单请求均为 401。浏览器以 1440 和 390 像素宽度验证登录页。容器内只读事务读取 635 张供应商订单、515 张采购申请及 64 张正式账单，并抽查详情。未用线上账号登录验收，未对生产订单或资金进行写操作。
- 微信开发者工具 21 时 17 分 56 秒成功上传 1.8.0，来源同一业务提交，837,756 字节。回执 `var/releases/miniprogram/1.8.0/uploaded.json`。未设体验版、未提审或正式发布。微信真机验收待完成。

### 20261211-billing（2026-12-11，API/后台已部署，小程序1.7.0已上传）

- 用户授权推送、部署及上传小程序。实现提交`1942952`，测试补齐提交`dd5da74bebc9f010dbecfae5f9c29e61226b7c82`，均已推送main；服务器API、后台镜像和current已切换至`20261211-billing`。包含账期版本2审批/付款核销、现结确认量、报表分类及设备免密登录。
- 本地后端编译和后台生产构建通过，342项单测、350项小程序逻辑及17项会话/免密专项通过；33个模板/37个样式原生编译通过。依赖锁文件与旧运行版本摘要一致，采用预编译产物和旧Linux依赖镜像构建；新Linux容器342项单测通过，未在业务服务器进行TypeScript编译。
- 发布归档SHA256：`b45908ca39cef2dfbe057ed31ab36ebbbc41f66c3558c4c5f6e5194ec3f53849`。原104项迁移校验和一致，新增3项迁移后为107项：设备授权、现结确认量、版本2账单及付款关联。未导入本地数据、初始化账号或清理订单。
- 停API写入后备份数据库和附件，先完成异机复制、SHA256及恢复目录/附件归档可读性校验，再执行迁移。服务器备份`/opt/procurex/backups/20261211-billing/`，异机副本`/private/tmp/procurex-release-20261211-billing/backup/`。数据库SHA256 `ba3d94364b5a3594433c68a47e2aa4cbe3980cc2ce5a2119ae0015182578ccfe`，附件SHA256 `a0fdeba5a9daf29147eec5cf1514417a4d7242ecc598b0e95f97c9c73a8f5f26`。
- 迁移前后79张原有表按原有列比较行数和完整内容摘要，全部一致；新增空字段和新表不回填业务。其他6个容器（含Postgres及其他项目）的ID、启动时间均未改变。上一release实际运行配置原样保留，现结开关true、微信订阅false。
- 宿主机没有Node，首次应用切换未执行并自动恢复旧API；随后在新镜像的Node环境中运行既有原子切换工具，API/后台健康检查通过。数据库未做逆向迁移或旧备份覆盖。
- 公网后台、模板页、账期处理页和总览返回200，入口JS/CSS与本地生产构建SHA256一致；readiness通过、匿名账期接口401。额外在生产执行`READ ONLY`事务验证实际运行代码：84组账期投影、55组其他结算记录、12张正式账单、账单详情和现结详情均可读取，设备授权表存在。没有发起审批、付款或修改生产业务。
- 保存的部署测试账号已失效，未将401登录失败记为浏览器验收成功，也未重置账号密码。当前完成公网资源和容器内部只读验证；真实账号的浏览器/真机验收仍待配合。
- 小程序**1.7.0**于北京时间2026-12-11 10:55:22上传开发版成功，829215字节，上传来源`63baf69738904780199d723e8c62a69d4ce78a26`（业务实现`1942952`、测试`dd5da74`）。此前微信code 10登录阻塞已解除，上传前命令行确认`login:true`。回执`var/releases/miniprogram/1.7.0/uploaded.json`；未设体验版、未提审、未正式发布，真机验收待进行。
- 过程证据：本机`/private/tmp/procurex-release-20261211-billing/`，服务器release目录的构建及Linux测试日志、备份目录的前后摘要与异机校验标记。恢复时保留当前新业务，禁止用发布前整库覆盖。

### 最新发布：20261208-iteration（2026-12-08，已部署）

- 19:08检查发现服务器已重启约2分钟，SSH、HTTPS及数据库恢复；此前失联根因未确认，没有取得可确认OOM的日志。本次改用预编译包，避免业务主机再次运行TypeScript编译。
- API、后台镜像及current均切换至`20261208-iteration`，实现提交`251b4a6a30e9b1e97f86cc00cf825da920f1bef7`。预编译包SHA256 `21a20eb04af97f2e84942e12ba70008531b4399c6eac0efac8e924e68e5bec7e`。新API Linux容器334项单测通过。
- 旧98项迁移校验和一致，新增6项迁移完成，共104项。停API备份后，迁移前后77张原有表按原有列比较行数及完整内容摘要，全部一致；未回填历史价格、数量或清理数据。
- 备份`/opt/procurex/backups/20261208-iteration/`，异机副本`/private/tmp/procurex-release-20261208-iteration/backup/`。数据库SHA256 `f25894692959b775f70e38d3b32352e3d11e38b2e7650913056245dfde1ceabf`；私有文件SHA256 `4adf07c86e19e23d05336a837ab9c10b01e434f141a32ae00b62078183295985`，异机一致，恢复目录可读。本次异机复制与迁移有重叠，验收结束前已完成副本校验；后续须将异机校验成功作为迁移前的硬门禁。
- 旧release实际使用独立`.env.runtime`，共享运行文件较旧。首次切换缺少现结开关，已复制上一release实际配置并仅重建API，19:18核验现结true、订阅false。审计中的本轮首条新下货在19:22，晚于开关修正；未修改账号密码。数据库及其他项目6个容器相对重启后的发布基线ID、启动时间一致。
- 公网健康、HTML与入口资源哈希、新售卖时间字段、改价历史、账期总览、在途利润及管理员登录/退出通过；真实浏览器7模板配置商品逐一打开、账期页面和390px显示通过，无页面错误。验收仅登录/退出及业务只读查询，没有生产业务写入。上线后已有真实下货、收货等审计，不得用旧全库覆盖新业务。
- 小程序1.6.0于18:26:41上传开发版，815245字节，来源251b4a6；未设体验版、未提审、未正式发布。手机不会因后台上线自动更新微信正式版。
- 本机证据`/private/tmp/procurex-release-20261208-iteration/`含`public-result.json`、`new-smoke-authorized.log`、`browser/result.json`及备份；服务端保留构建、Linux单测、迁移及数据摘要。旧release/镜像与`shared/compose.env.before-20261208-iteration`保留，新增业务后优先前向修复。临时验证凭据已删除。

### 2026-12-08｜1207发布受阻，小程序1.6.0已上传

- 用户授权部署旧服务器并上传小程序。实现提交`251b4a6a30e9b1e97f86cc00cf825da920f1bef7`；发布前完整专项脚本通过，核心集成79/79，后台生产构建通过。
- 微信小程序**1.6.0**于北京时间2026-12-08 18:26:41上传开发版成功，815245字节；回执`var/releases/miniprogram/1.6.0/uploaded.json`。未设置体验版、未提审、未正式发布。订阅消息保持关闭。
- 最后核对运行current仍为`/opt/procurex/releases/20261130-order-input`；API现结开关true、订阅开关false，数据库已完成迁移98条。新增6项迁移尚未应用；未停止API、未执行数据库备份阶段脚本、未推进或清理业务数据、未切换发布指针。
- 源码及后台包已传至旧服务器，SHA256 `96aa89d022d1c4c2a3d43906b8dcc25da2281cb12d8e1397d51e10ee459ede83`，后台镜像`procurex-admin:20261208-iteration`构建成功但未激活。API镜像构建期间SSH出现banner exchange超时，公网HTTPS及readiness也超时；根因尚未确认，不能将本次服务器部署记为完成。
- 已终止本机连接中的API构建客户端；远端是否停止仍需恢复访问后核实。当前无云控制台工具，需要用户通过云控制台VNC/远程连接确认主机状态，再检查构建进程、资源与原服务健康。
- 后续改用本地已验证编译产物打包，避免再次在业务主机运行TypeScript编译。备用包位于本机`/private/tmp/procurex-release-20261208-iteration/release-prebuilt.tgz`，SHA256 `21a20eb04af97f2e84942e12ba70008531b4399c6eac0efac8e924e68e5bec7e`，尚未传输或激活。仍须先核验旧迁移校验和、完成停写备份与异机校验，再执行迁移、数据摘要比较和公网只读验收。
- 本机过程记录目录`/private/tmp/procurex-release-20261208-iteration/`，远端构建日志`/opt/procurex/releases/20261208-iteration/api-build.log`。不影响其他项目的容器是既定发布要求；主机恢复前不能确认当前容器健康状态。


### 最新发布：20261130-order-input（2026-11-30 17:56）

- 修复订货数量前导零的校验不一致，补齐中文字段提示与不含请求体的校验诊断日志；源码e66588f445e432327d9c1e3c73455c40d17345dd。API重新编译并在服务器通过321项单测；后台代码/静态资源不变，原镜像追加同名标签，切换API/后台。归档SHA256 `31b4f74c0e53631aabb58215fa41588596a2ca416c51ac2270c517099a9247b6`。
- 无新增迁移，总计98条。停API备份、异机校验后切换，77张既有业务表所有字段的行数及内容哈希一致，不重算或恢复已清理订单。Postgres与其他项目6个容器ID/启动时间一致，现结付款开关保持true。
- 备份`/opt/procurex/backups/20261130-order-input/`，本机`/private/tmp/procurex-release-20261130-order-input/backup/`，异机SHA256一致。数据库`48ede44d9fc1435c36459e82b0ef408c0f1d24d43135e78033b0830463abbc2a`，私有文件归档`22e001a960fc4d732b7ddb15e8c21f0fa6f5fd36b1dd406e6b709738785f819d`；pg_restore与tar目录可读。
- 公网同一门店5项商品使用前导零与标准数量的预览结果一致；非法数量400包含商品序号中文提示及traceId，日志仅字段/代码、无请求体。未创建生产订单，预览前后订单数相同。隔离副本真实HTTP验证创建、保存规范数量、幂等重试和非法输入拒绝通过。
- readiness、HTTPS/入口资源哈希、登录/退出/会话恢复、业务只读接口和7模板配置商品回归通过；证据`/private/tmp/procurex-release-20261130-order-input/quantity-smoke-result.json`、`public-result.json`及`template-editor-verify.log`。原始用户失败请求体未留存，本次修复可复现数量问题，不将所有历史400归为同一原因。临时凭据已清理。
- 小程序1.5.1于17:53上传开发版成功，794198字节，来源同上；338项逻辑及原生编译通过。尚未设体验版、提审或正式发布；已安装旧客户端的前导零输入由API兼容。
- 保留上一release20261130-followup、镜像和`shared/compose.env.rollback-20261130-order-input`；无结构回退。若回退到旧API，将恢复对前导零数量的拒绝；禁止通过恢复全库撤销本次应用补丁。

更新：2026-11-30。

需求、优化、修复及迭代总览见 [修改记录](../2026-11-27-changelog.md)。本文保留部署、核验与回滚细节。

### 运维操作：2026-11-30 测试订单清理

用户确认清空当前所有订单（包含正式名称门店下的测试单），仅清订单与关联流程数据。操作完成时下货单76、供应商订单108、发货70、收货27、订单付款6、账单2及关联业务表清零；保留商品/门店/供应商/模板/关联/价格/账号及账户资料。43张保留表全部既有内容前后哈希一致；FileObject仅排除订单关联字段比较，保留文件本身与所有商品图片。审计日志未清除，292条订单命令关闭为ORDER_DATA_CLEARED以拦截旧提交重试，不保留订单响应。

- 在隔离数据库备份副本演练后，停止API，进行最终pg_dump及私有文件归档并校验可读性；数据库异机校验后执行事务，校验保护表后提交。Postgres/其他项目6个容器ID和启动时间未变化；API重新启动后healthy。未部署新镜像或修改现结付款开关。
- 最终备份`/opt/procurex/backups/20261130-order-cleanup/final-20261130T080640Z/`，本机`/private/tmp/procurex-order-cleanup-20261130/final-20261130T080640Z/`。数据库SHA256 `e1387985d4bf61248227acf007f5b39fd2ef79430d354eff5bc808ff43578c41`，私有文件归档SHA256 `22e001a960fc4d732b7ddb15e8c21f0fa6f5fd36b1dd406e6b709738785f819d`，异机一致。
- 备份内保留cleanup-orders.mjs、final-preview.json、apply-report.json及保护表前后哈希。公网验证记录`/private/tmp/procurex-order-cleanup-20261130/verification.json`：订单、下货、付款、待收货、退款、账单列表为空，基础资料接口可用；7模板及订单页真实浏览器无异常。仅登录/退出和业务只读检查，未创建新订单。
- API临时清理脚本与验证凭据已移除。需要恢复时先将备份恢复到隔离库核对；若清理后已有新业务，禁止直接覆盖恢复全库，以免丢失新订单或资料修改。

### 历史发布：20261130-followup（2026-11-30 13:23）

- 1130反馈修复与未签收批次撤回已部署。API/后台镜像均为`20261130-followup`，current指向同名release；源码`df6c84dee43499865a8ff07163e39e3236896e60`。源码/后台归档SHA256 `5e0bf4ffdcd8c5acec05590831d3f40682caab2b0efda43cd899890bae7aa00a`。保留上一release累积哈希静态资源，避免旧会话切换页面白屏。
- 以已验证nosupply镜像依赖为基础重新生成Prisma、编译，并在服务器镜像构建中通过318项单测；新增迁移20261130110000_shipment_withdrawal已完成，总计98条。未重新初始化、导入或重算历史数据。
- 停API最终备份数据库/私有凭证，pg_restore目录和tar目录可读，复制到本机并完成SHA256校验；预复制凭证与最终归档校验不同，已重新复制最终归档并验证。77张既有业务表全部既有字段行数及内容哈希一致，仅排除Shipment新增withdrawnAt、withdrawalNote、withdrawalSnapshot三个NULL字段。Postgres和其他项目共6个容器ID、启动时间一致，现结付款开关true保留。
- 服务器备份`/opt/procurex/backups/20261130-followup/`；本机`/private/tmp/procurex-release-20261130-followup/backup/`。数据库SHA256 `7a17b529b2ea1cd443d563c2751cdc10587892fc576a6b7790dd5391d03c0b1a`，凭证SHA256 `93ade8c468c937fca98bfa065c1efc467ae1b184eb2e1f59e72955d8bf11d269`，本机校验一致。
- 公网验证通过：HTTPS SPA、入口JS/CSS哈希、readiness、未登录401、管理员登录/退出、30天小程序会话、订单新金额/退回计数/撤回历史字段、待收货查询、退款待办及原只读业务接口；浏览器审核页/刷新/390px检查，以及7个模板商品配置逐个打开、筛选、价格展开，无渲染异常。证据`/private/tmp/procurex-release-20261130-followup/public-result.json`、`template-editor-verify.log`及`deploy.log`。仅登录/退出及业务只读检查，无真实发货、收货、撤回、付款、退款、改价或模板保存；临时凭据已清理。
- 小程序1.5.0于13:18北京时间上传开发版成功，793929字节，来源同上df6c84d；回执`var/releases/miniprogram/1.5.0/uploaded.json`。尚未设体验版、提审或正式发布，手机验收仍待完成。
- 保留20261130-nosupply目录/镜像及`shared/compose.env.rollback-20261130-followup`。新迁移为新增可空字段，不做破坏性回退。发生撤回业务后，旧版本不会过滤撤回批次，必须优先向前修复，不能盲目切回旧API或恢复旧全库覆盖新业务。

### 历史发布：20261130-nosupply（2026-11-30）

- 整单未发货缺货结束供货和退款待办：API实现31fa668，后台显示关闭原因补充39807b1；API/后台镜像均为`20261130-nosupply`，current指向同名release。API以已验证旧镜像为依赖基础重新生成Prisma/编译并通过314项单测；后台最终构建包含关闭原因提示和上一版累积静态资源，避免旧标签页懒加载404。
- 新增迁移`20261130100000_no_supply_refunds`和`20261130101000_no_supply_delivery_state`，已完成迁移共97条。停API后备份数据库/私有凭证，pg_restore目录及tar目录可读；77张既有业务表行数和所有既有字段内容哈希前后一致（新增Overpayment.sourceSupplierOrderId列不参与前后比较），未清理或改写原业务数据。Postgres及其他项目6个容器ID和启动时间一致，现结付款开关保持true。
- 备份`/opt/procurex/backups/20261130-nosupply/`，本机副本`/private/tmp/procurex-release-20261130-nosupply/backup/`，异机SHA256一致。数据库`f2825578e7e58fd7e385126d5de018e362e8d2700713ff8fb8ff21add5bbeaf6`；凭证`6c86b3b764563e97aadd592a582778394dace3ddd3890a73ceb14af6ef29b103`。最终源码+后台归档SHA256`de5507f4cd5cc9c0de48c0130d0f02a306114208edca0be91aa3d4a9efc081c0`。
- 本地：314后端单测、335小程序逻辑、55数据库针对性测试、后台类型/构建、原生编译30 WXML/WXS及34 WXSS通过；浏览器模拟接口验证供应商关闭提交及退款实际收款方按钮/确认后退出待办。补充财务回归56项中24通过、32历史失败，修改前基线同32项失败，无新增失败，不声明全量集成全绿。
- 生产：readiness、HTTPS SPA与入口资源哈希、未登录401、管理员登录/退出、新退款待办读取、原有业务只读接口、30天小程序会话、真实浏览器审核页/刷新/390px页面通过；逐个打开7个模板配置商品，切换筛选和价格展开，无渲染异常。证据`/private/tmp/procurex-release-20261130-nosupply/public-result.json`及`template-editor-verify.log`。未对生产订单、付款或退款执行业务操作，验证凭据已删除。
- 小程序1.4.0于08:11北京时间上传开发版成功，790678字节，来源`31fa6683650044a5fc5d9c9a84853ef617aa813d`，回执`var/releases/miniprogram/1.4.0/uploaded.json`。尚未设体验版、提审、正式发布或完成手机验收。
- 保留旧release20261130-overdelivery、镜像和`shared/compose.env.rollback-20261130-nosupply`。产生NO_SUPPLY关闭及SUPPLIER_TO_STORE退款后应向前修复，旧API无法完整理解新增方向，禁止盲目回退或恢复旧全库覆盖新业务；新迁移不做破坏性回退。

### 历史发布：20261130-overdelivery（2026-11-30）

- 免费小幅超发与结算封顶已部署后台/API，来源`776a8dda83083aa361d4dcfcda43521a5fda2663`；current与两个镜像为`20261130-overdelivery`，北京时间06:04完成公网核验。规则：原订5可发5.5且按5收费，普通累计发货严格小于6；原单价不重算，实际收货与损耗保留。
- 包SHA256 `14bcb0f0ba28347dfa8f7c741988e5fa6074a4f21de03e773f372b8b6f412905`，传输一致；复用已验证Linux依赖后重新生成Prisma/编译，314项镜像单测通过。后台重新构建并累积保留前版静态资源。
- 新增迁移`20261130090000_free_overdelivery`成功，累计95条完成。仅为OrderItem新增默认0的freeOverdeliveryQuantity及0≤值<1约束；不重写历史数量、价格、金额。暂停API写入备份后，对77张既有业务表除新增字段/迁移日志外全部字段进行行数及内容哈希比较，一致；之后登录/退出产生正常会话记录。
- DB与文件备份在`/opt/procurex/backups/20261130-overdelivery/`，本机`/private/tmp/procurex-release-20261130-overdelivery/backup/`，pg_restore/tar目录与异机SHA校验通过。DB SHA256 `f0ec54c26bbbe6124fe3df9b4cecb650cf5ced7f5d5b148d3b4b809b8ee19f89`；文件 `6c86b3b764563e97aadd592a582778394dace3ddd3890a73ceb14af6ef29b103`。6个数据库/其他项目容器ID及启动时间不变，现结付款开关仍true，无初始化、改密或生产订单推进。
- 314项后端单测、331项小程序逻辑、46项真实隔离集成通过：四类结算、损耗、异常按实收、分批/严格边界/并发、现结超发与损耗均无追加补款；金额账单与报表通过统一计费数量封顶。小程序静态、wcc/wcsc及后台类型/构建通过，不宣称全仓集成与真机全部验收通过。
- 公网readiness、未登录401、管理员登录/退出、只读接口、资源哈希及新增免费量/精确剩余容量字段核验通过。浏览器审核页与刷新恢复、390px、7个模板商品配置/价格展开/筛选通过，未保存生产配置或测试实际发货。证据`/private/tmp/procurex-release-20261130-overdelivery/public-result.json`、`template-editor-verify.log`。
- 小程序1.3.0于06:00上传（781494字节，来源776a8dd）；随后复核修正了上限提示的字符串加法显示问题，修订版**1.3.1于06:04上传成功**，781554字节，来源`162f509a70d89d1e7c121f61c5756218c7edc0de`。以1.3.1作为本次验收版本，回执`var/releases/miniprogram/1.3.1/uploaded.json`；尚未设体验版、提审或正式发布，手机验收仍待完成。
- 回退保留`20261130-feedback`目录/镜像与`shared/compose.env.rollback-20261130-overdelivery`、`.before-20261130-overdelivery`。新增免费超发事实产生后旧API不能正确处理该数量，优先前向修复；仅在确认尚无此类新业务时回退应用，保留字段/历史。禁止恢复旧全库覆盖上线后业务，不删除新审核或收货记录。整单零发未改动。

### 历史发布：20261130-feedback（2026-11-30）

- 网页后台、API已部署旧服务器，来源`2f699d1`（实现`d1c8461`）。当前目录`/opt/procurex/releases/20261130-feedback`，后台/API镜像均使用该标签；北京时间05:28完成最终公网验证。网站 https://pr.moshuo.fun 。
- 包SHA256 `8fc4516027a7bc5cc57957f2e5e182b41655b277799a05f8260bfe7ecc1fa37f`，传输前后一致；重新生成Prisma、编译并在Linux镜像通过312项单测。后台重新构建，合并上一在线版本完整累积哈希资源，未覆盖本次资源，保留旧会话跨版本加载能力。
- 本轮无新增迁移，线上94条迁移保持不变。停API写入后备份DB与凭证并校验pg_restore目录及tar目录；前后77张既有业务表所有字段的行数及内容哈希一致，之后认证验证正常产生会话/审计。Postgres与其他项目共6个容器的ID、启动时间一致；`PURCHASE_PREPAYMENT_ENABLED=true`保持。未初始化、改密或推进真实订单、发货、收货、付款、改价。
- 服务器备份`/opt/procurex/backups/20261130-feedback/`，本机副本`/private/tmp/procurex-release-20261130-feedback/backup/`。DB SHA256 `a07439efaea273207578b1bcba3e58dfef744cb82daf5fbabc9fc140f314f639`，凭证归档 `6c86b3b764563e97aadd592a582778394dace3ddd3890a73ceb14af6ef29b103`，本机校验一致。
- 最终公网检查：HTTPS入口/审核页/模板/商品/报表等SPA、本次HTML与入口JS/CSS哈希、API readiness、未登录401、管理员登录/退出及业务只读接口通过；新商品模板关联接口读取真实数据200。新MINIPROGRAM登录会话有效期30天验证通过并注销，网页期限规则未改。
- 浏览器审核页与刷新恢复、390px无页面溢出/JS异常通过；线上逐个打开关闭7个模板商品配置，并验证异常筛选、价格展开、已选/待选切换，未保存配置。证据`/private/tmp/procurex-release-20261130-feedback/public-result.json`、`template-editor-verify.log`等。首次公网有效期校验使用本机时间，约60ms时钟差使精确30天上限断言失败；改用服务端Date基准及秒级容差后通过，首份日志单独保留，不视作业务故障或删除失败记录。
- 小程序兼容功能版本`1.2.0`于北京时间05:24上传成功，780777字节，来源`2f699d1fec522e08042b5f388830dc51e3dec94f`；回执`var/releases/miniprogram/1.2.0/uploaded.json`。尚未设体验版、提审或正式发布；真机收货、选图等验收仍待完成。超发结算及整单零发仍未实施，见[反馈范围](../product/changes/2026-11-29-to-30-feedback.md)。
- 回退保留前目录`20261129-template-editor`、对应镜像与`shared/compose.env.rollback-20261130-feedback`及`.before-20261130-feedback`。如回退应用，只恢复旧发布指针/compose.env并启动旧api/admin，保留新增审核、回复和收货历史，禁止直接恢复旧全库覆盖已发生业务。服务端临时验证凭据已清理。

### 历史修复：20261129-template-editor（2026-11-29）

- 用户进一步明确空白发生于模板列表点击“配置商品”。真实浏览器复现`Cannot read properties of undefined (reading productId)`：Form.List已提供行字段，但useWatch首次渲染尚未提供对应值，异常筛选访问未就绪商品造成React树崩溃。上一轮仅验证模板列表，旧资源404修复未覆盖该故障，不能视为此问题已解决。
- 源码修复`989e75f`：useWatch未就绪时回退读取当前Form store，筛选同时跳过未就绪行，不改写商品、价格或首选供应商。类型检查、后台生产构建通过。
- 后台已发布`20261129-template-editor`，保留上一在线版本全部静态资源。API仅新增同名标签，容器ID和启动时间未变，无迁移及业务写入；current指向同名release，保留上一目录与`shared/compose.env.before-20261129-template-editor`供后台回退。
- 本地新构建连接真实API及线上构建均完成7个模板“配置商品”逐个打开/关闭，无页面异常；线上额外检查异常筛选切换、商品价格展开、已选/待添加商品切换。只读/界面操作，未保存模板配置。复验脚本本机`/private/tmp/procurex-template-editor-verify.mjs`。

### 历史修复：20261129-assets-retained（2026-11-29）

- 用户反馈`/templates`白屏。新会话可正常加载模板列表；定位到发布替换静态目录后，上一版按需加载的`/assets/Templates-Cu7rdcWf.js`返回404，旧页面仍引用它时无法加载路由。前次只验证新构建入口和审核页，未覆盖旧会话跨发布导航。
- 将上一版`20261128-admin-login`的完整哈希静态资源合并到新后台构建，仅补充不存在的文件，不覆盖本次资源；新镜像`procurex-admin:20261129-assets-retained`已部署，current指向同名release。API仅追加同名镜像标签，实际API容器ID/启动时间未变，无数据库迁移或业务写入。
- 旧模板资源由404恢复200；新入口页面及上一版HTML加载的浏览器模板页面分别回归验证。后续部署必须在构建镜像前将上一在线release的`apps/admin/dist/assets/`累积资源合并至新dist（禁止覆盖新构建同名文件），旧哈希资源暂不清理，以支持发布前已打开的标签页。仅设置index的no-cache不足以让已运行页面更新。
- 回退目录`20261129-collaboration`与`shared/compose.env.before-20261129-assets-retained`保留；回退会再次缺少旧资源，应优先保留本次静态资源修复。凭据不在日志或本文记录。

### 配套功能发布：20261129-collaboration（2026-11-29）

- 网页后台与API已部署至旧服务器，来源提交`efde48b`（业务实现`c14d3ba`）。当前目录`/opt/procurex/releases/20261129-collaboration`，两个镜像均为该标签；API于北京时间18:50启动，18:54完成公网浏览器核验。网站 https://pr.moshuo.fun 。
- 发布包SHA256：`09da86976fced11bf70c1f69ef87b471a732f7e2d7d4502d627e006c8704c2f2`，传输前后相同。沿用上一Linux镜像依赖，项目依赖锁文件未变化；重新生成Prisma Client、编译API、执行312项单元测试全部通过，并重新构建后台。
- 执行唯一新增迁移`20261129090000_review_and_receipt_items`，线上累计94条完成、无待执行迁移。新增资料/供货价审核、模板配置提醒、收货商品异常标记、收货地址快照；历史订单地址只回填当前记录，不推测历史地址。
- 停止API写入后备份数据库及凭证文件；服务器`/opt/procurex/backups/20261129-collaboration/`，本机副本`/private/tmp/procurex-release-20261129-collaboration/backup/`。pg_restore目录及文件归档校验通过。数据库SHA256 `d71b87699823b576ecfe014d7fccd1b2c3322a494f937e06229a99f1c989b5b6`，凭证归档SHA256 `dbe0c89099dbdea304c8d427c442a7b604f52dde3b9f2cd8fd4452f185b3f201`。
- 迁移前后75张既有业务表逐表行数及行内容哈希完全一致（排除迁移日志和新增字段`hasException`、`destinationSnapshot`）；其后登录/退出会正常产生会话审计。未执行初始化、账号重置或订单/付款/发货/收货/改价操作。Postgres与fin-hub的6个其他容器ID和启动时间前后相同。`PURCHASE_PREPAYMENT_ENABLED=true`保留。
- 第一次切换后，旧部署凭据登录401，自动保护回退应用；核对用户已提供的有效凭据后再次切换成功。未修改任何账号密码，失效的旧部署凭据文件未覆盖。第一次与最终结果分别记录，未把失败检查当作通过。
- 最终检查：公网readiness、未登录401、真实管理员登录/退出、审核申请与模板异常接口、订单/商品/门店/价格/损耗报表只读接口均通过；HTML及全部入口JS/CSS哈希与本次构建一致。Chrome真实登录、审核页、刷新会话恢复、390px布局及无JS异常通过。证据`/private/tmp/procurex-release-20261129-collaboration/public-result.json`及截图；服务端迁移、数据校验及未受影响容器记录在上述备份目录。
- 回退保留`20261128-admin-login`旧目录/镜像及`shared/compose.env.rollback-20261129-collaboration`。如回退应用，使用旧目录、旧compose.env与旧镜像启动api/admin，保持新增数据库结构；新审核/收货事实一旦产生，不得直接恢复全库旧备份覆盖业务，应前向修复。最终current已指向新目录。
- 小程序配套`1.1.0`已于18:09上传开发版，服务端现已配套；尚未设体验版、提审或正式发布，手机相册/相机及原生交互仍待验收。隔离集成全量存在196项基线已有失败、无新增失败，详见统一需求文档，不宣称全量测试通过。

### 历史发布：20261128-admin-login（2026-11-28）

- 来源提交`810a1f5`：修复网页登录异常提示及内置浏览器兼容，移除共享JSON请求对AbortSignal.timeout/any、Object.hasOwn的依赖；登录网络/离线/超时/401/429/5xx/异常响应分别提示。请求取消与计时器在完成时清理，截止时间覆盖响应体读取。
- 登录30秒、其他请求15秒；不自动重试登录或业务写入，业务POST结果不确定保护保留。新增可展开登录排查元信息与x-trace-id，当前浏览器会话保留至多5条，不记录账号、密码、令牌、请求正文和原始异常文本。
- 新发布归档SHA256 `91bf65cee07d517351c921ab5c5467baa442953e805fc1e788398400e4aca758`核验通过。只构建并替换admin；运行API继续`20261127-normal-loss`，镜像ID及启动时间前后完全一致；给同一API镜像追加新release标签供后续统一Compose使用。数据库和fin-hub未重启，无迁移、初始化或业务数据修改。
- 8项请求测试、后台类型/生产构建、Mock API登录浏览器（网络、401、503、异常响应、超时、登录/恢复，模拟缺少新接口）、正常损耗收货和报表页面回归通过。
- 线上HTTPS/readiness、公网HTML及主JS与本地构建哈希一致；真实管理员登录/身份只读/退出、请求trace-id与服务端响应一致检查通过。线上浏览器模拟缺少AbortSignal.timeout/any与Object.hasOwn后，真实登录和刷新会话恢复通过；拦截的网络/503显示专用提示，排查信息无凭据，390px无溢出。未推进生产订单、付款或收货，不等同于用户企业微信设备实测。
- 运行current为`/opt/procurex/releases/20261128-admin-login`。保留前版release与admin镜像、`shared/compose.env.rollback-20261128-admin-login`及激活工具生成的`.before-20261128-admin-login`；如需回退仅切admin与发布指针，不回滚数据库。
- 日志及截图：本机`/private/tmp/procurex-release-20261128-admin-login/`；最终浏览器日志`browser-final-verified.log`、结果`browser-result.json`。部分前期浏览器脚本因按钮中文自动空格匹配和导航等待超时失败，调整定位/等待后最终通过，未将失败尝试计入通过证据。
- 小程序版本保持1.0.1，未进行微信上传；本次只更新网页登录后台。原旧服务器安全事项继续按历史记录处理。

### 2026-11-28 小程序1.0.1规范版本上传

- 小程序对外版本改用主版本.次版本.修订版本，唯一配置`releases/miniprogram.json`，统一使用`npm run mini:upload`。日期只记录上传时间。
- 用户重新扫码登录后，开发版本`1.0.1`于北京时间2026-11-28 14:32上传成功，754169字节，源码提交`9ea152e`，包含采购付款凭证图片读取修复。回执、提交与时间记录于本机`var/releases/miniprogram/1.0.1/uploaded.json`。
- 尚未设置体验版、提审或正式发布。此前日期版本保留历史；后续体验/审核应选择`1.0.1`。服务器API/admin版本保持不变。

### 2026-11-28 小程序采购付款图片上传修复

- 修复提交`a06f8b1`已推送：付款组件使用选图结果的字符串`path`读取图片，修复“图片读取失败，请重新选择”。320项小程序测试和静态检查通过。
- 用户扫码重新登录开发者工具后，原生预览编译通过；微信AppID `wx12d723a2fc46f234`开发版本`2026.11.28.1`上传成功（754169字节）。使用线上API。未设置体验版、提交审核或正式发布，仍需在修复版本上真机验收。
- 仅更新小程序开发版本，服务器API/admin继续使用`20261127-normal-loss`，不执行迁移、重启或业务数据写入。
- 预览和上传日志：本机`/private/tmp/procurex-upload-fix-preview-final.log`、`/private/tmp/procurex-upload-fix-upload.log`；上传大小信息`/private/tmp/procurex-upload-fix-upload.json`。

### 最新发布：20261127-normal-loss（2026-11-27）

- 来源提交 `b9fbb46`（已推送main）。API/admin/current已切换至该版本，正常损耗收货、缺货结束、损耗报表与账务口径同步、付款入口状态刷新、商品归档删除生效。已有账期模块随代码归档入Git，不新增重复流程。
- 仅应用 `20261126090000_product_archive`、`20261127090000_receipt_normal_loss`，共93条迁移完成；与前版91个迁移文件SHA256逐项一致。现结开关运行时保持 `PURCHASE_PREPAYMENT_ENABLED=true`。
- 发布归档SHA256：`3e25e33d192a29a071580df419c77ce47ea5017c1e5edb97e75f05a3e109db17`。依赖锁文件与前版一致；因npm公网下载缓慢，API最终复用前版Linux镜像依赖，复制已提交源码、重新生成Prisma并编译，构建文件留档 `infra/deploy/Dockerfile.release`。新镜像308项单测通过；收货、报表、履约3个编译模块SHA256与本地验收版一致。
- 暂停API写入后备份并校验数据库/附件目录。备份前缀 `backups/database-20261126T163947Z-20261127-normal-loss`；数据库SHA256 `12e52fe48ab9dd4c1c2efe7a0ed72966c6999d04ee0686f5e5ca9d9d354e0674`，附件SHA256 `ba97ccabdac09b2dbf20d869654cbc1b08935a2f251708e5b59543d860fce81d`。离机副本位于本机 `/private/tmp/procurex-release-20261127-normal-loss/`，摘要一致；临时副本不替代长期备份。
- 部署前后15张核心业务表行数及整行摘要一致（摘要排除本次新增默认字段），未初始化、清理、同步业务数据或修改账号密码。PostgreSQL及fin-hub容器未重建。
- HTTPS页面/readiness、匿名401、管理员登录/退出、商品/订单/价格矩阵/账期待办/正常损耗报表只读查询通过，损耗查询超范围400。线上未执行改价、删除、付款或签收等业务写入验收。后台浏览器检查结果及截图留在本机发布目录。
- 微信AppID `wx12d723a2fc46f234`：开发者工具原生预览编译通过；开发版本 `2026.11.27.1` 上传成功（753984字节），使用线上 `https://pr.moshuo.fun/api/v1`。尚未设置体验版、提交审核或正式发布，不代表用户手机已自动更新；尚未完成登录后真机业务验收。
- 保留上一release与镜像、`shared/compose.env.rollback-20261127-normal-loss`；发布指针使用root权限的Node工具容器完成激活。已有损耗数据时不能直接回退到不识别损耗的旧服务端，不删除新增字段和付款事实；先保留读取/结算兼容，关闭新入口或前向修复。
- 发布、备份、Linux单测、公网只读、浏览器、微信预览/上传日志位于本机 `/private/tmp/procurex-release-20261127-normal-loss/`。本次沿用用户已授权的旧服务器部署，不改变下方历史安全事件记录。

### 2026-10-24 安全事件及部署访问方式

已确认root级入侵，完成已知恶意进程/cron隔离、恶意SSH密钥移除、原管理员公钥恢复和root密码轮换。当前SSH仅允许公钥，密码认证已禁用；本地 `.env` 已更新恢复密码，后续使用 `ssh fin-hub-server`。出站新建TCP22被临时阻断。业务容器保持运行，不代表系统已重新可信；应暂停在旧机继续扩大部署，按 [入侵处置记录](incidents/2026-10-24-server-security-incident.md) 创建云快照并迁移到干净系统。此前“密码登录可用”的发布记录仅描述当时状态。

### 2026-11-14 现结新单业务规则启用

- 用户明确要求开启业务流程，已将当前release运行配置 `PURCHASE_PREPAYMENT_ENABLED` 从false改为true，仅重建API容器，运行时核验为true。release目录仍为 `20261112-cash-disabled`，目录名描述的是原发布时状态，不再代表当前开关状态。
- 启用范围：之后新生成、命中COMPANY_TERM＋IMMEDIATE的订单。流程为供应商确认金额及运费→采购认领/登记付款和凭证→供应商发货→门店收货。额外的门店确认订单金额环节尚未实现，本次未增加。
- 未迁移数据库或回填历史订单，启用前后付款规则快照非空订单均为0。未创建测试订单、付款或发货。HTTPS/readiness200，API running/healthy；价格及现结路由参数验证、查询接口和浏览器检查通过。
- 配置备份：`shared/runtime.before-cash-enable-20261114T075655Z`。需停止新单命中时将开关改回false并重建API；已固化规则的存量单仍需付款，关闭开关不允许绕过。
- 本次未上传或发布微信小程序，新组件仍需走微信体验/审核/发布流程。完整现结业务联合验收的既有缺口仍保留，不把启用开关写为全链路验收通过。
- 本机日志 `/private/tmp/procurex-enable-cash.log`、`/private/tmp/procurex-enable-cash-smoke.log`。

### 最新发布：20261112-cash-disabled（现结新单规则关闭）

- 用户再次要求部署后，已明确告知按规则关闭方式发布代码。API/admin/current切换至 `20261112-cash-disabled`，`PURCHASE_PREPAYMENT_ENABLED=false` 已在运行容器验证。该发布不代表现结业务已开启或联合验收通过。
- 基于已发布源码包增量加入现结接口、后台面板、凭证用途授权、认领/付款/通知及差额持久化；小程序组件仅源码留档，未上传或发布微信版本。未开启生产新单规则，已有订单规则快照非空数量为0。
- 独立前后端构建及归档SHA256通过。暂停API写入后备份数据库/附件并验证目录，仅应用 `20261111100000_supplier_prepayment`。未初始化业务数据、修改账号或执行测试交易。
- 备份 `database-20261112T025344Z-cash-disabled.dump` 与对应 `-files.tar.gz`，摘要 `shared/backup-20261112-cash-disabled.txt`；离机副本在本机 `/private/tmp/procurex-price-release/`。临时目录不替代长期异地备份。
- 线上HTTPS/readiness、匿名401、管理员登录、价格/历史/商品/订单/报表读取、两位小数校验及价格页面浏览器通过。现结认领接口非法参数400验证路由已注册，未创建有效预览、付款或订单。API健康，PostgreSQL和其他业务容器未重启。
- 保留上一release/镜像及 `shared/compose.env.rollback-20261112-cash-disabled`、`shared/rollback-20261112-cash-disabled.yaml`。回退应用保留新增字段/迁移记录，不能删除未来真实付款事实。
- 日志 `/private/tmp/cash-disabled-{deploy,smoke}.log`，截图 `/private/tmp/procurex-price-release/production-cash-disabled-prices.png`。启用规则前仍需完成现结验收文档中的完整链路及小程序验证。

### 最新发布：20261111-price-modes

- 用户确认发布后上线明确的单模板/多模板改价入口。单模板点击“修改”直接显示目标、原价和新价，其他模板不变；多模板先勾选再设置统一价，预览列出影响范围。
- 同步上线价格输入字符限制、显示/失焦补足两位小数，以及统一价格接口和发布事务的两位精度校验；历史价格版本及订单不改写，不执行数据库迁移，不包含未完成现结流程。
- 独立发布包前后端构建及归档SHA256通过。API/admin/current已切换为 `20261111-price-modes`，数据库未重启。发布前逻辑备份已验证目录，摘要 `shared/backup-20261111-price-modes.txt`。保留上一release与镜像、rollback配置。
- HTTPS/readiness、匿名401、管理员登录、价格/历史/商品/订单/报表接口通过。生产浏览器验证单模板目标提示、统一多个模板入口、字母/科学计数法/第三位小数拦截、未提交关闭提示和记录侧栏，无脚本错误。接口超两位精度请求返回400，未调用有效预览或价格发布，不修改生产价格。
- 本地日志 `/private/tmp/price-modes-{deploy,smoke}.log`，截图 `/private/tmp/procurex-price-release/production-modes-prices.png`；回滚配置 `shared/compose.env.rollback-20261111-price-modes` 和 `shared/rollback-20261111-price-modes.yaml`。

### 最新发布：20261111-price-compact

- 用户确认发布后上线价格交互优化：商品/供应商合并行、基础列压缩、显示模板选择、点击售价预选模板、按当前价格类型聚焦、未提交关闭确认、分类路径记忆和展开/收起、列表独立滚动、发布后保留筛选并高亮商品。
- 独立发布包后台构建通过，归档SHA256校验通过，仅重建admin；API和数据库保持运行，无数据库迁移，不包含未完成现结代码。current为 `20261111-price-compact`，保留上一release、镜像及rollback配置。
- 线上健康、匿名401、管理员登录、价格/历史/商品/订单/报表读取通过。生产浏览器确认分类筛选、合并行、显示模板入口、点击售价选中一个模板、未保存提示及放弃关闭、调价记录侧栏，无脚本错误。输入仅在未提交表单中，未预览或发布生产价格。
- 日志 `/private/tmp/price-compact-{deploy,smoke}.log`，截图 `/private/tmp/procurex-price-release/production-compact-prices.png`；回滚配置 `shared/compose.env.rollback-20261111-price-compact` 和 `shared/rollback-20261111-price-compact.yaml`。

### 最新发布：20261111-price-visual

- 用户确认发布后，上线统一价格管理视觉优化：默认展开供应商、商品/供应商层级区分、分类选中高亮、价格右对齐、模板名两行截断及完整名称提示、调价记录侧栏。
- 基于上一release仅更新后台静态产物及两个价格页面源码文件，生产构建通过、归档SHA256核验通过；只重建admin容器，API及数据库未重启，无迁移及业务写入。API镜像增加新release标签用于后续统一启动，当前运行API仍为原版本。
- 线上HTTPS/readiness、匿名401、管理员登录、价格矩阵/历史、商品/订单/报表读取通过。生产浏览器检查分类筛选、左右布局和调价记录侧栏开关，无脚本错误。
- `current` 为 `20261111-price-visual`，保留上一release和回滚配置 `shared/compose.env.rollback-20261111-price-visual`、`shared/rollback-20261111-price-visual.yaml`。发布日志 `/private/tmp/price-visual-deploy.log`、核验日志 `/private/tmp/price-visual-smoke.log`，截图 `/private/tmp/procurex-price-release/production-visual-prices.png`。

### 最新发布：20261111-price-category

- 按用户要求上线价格管理左侧分类树、右侧商品价格列表。分类可搜索，选择父分类包含下级商品，保留供应商展开及模板批量改价。
- 基于上一价格发布包仅更新价格页面、样式和矩阵分类查询服务，前后端独立构建通过；未包含现结开发代码、未执行数据库迁移。
- API/admin/current 已切换为 `20261111-price-category`。发布前完成数据库逻辑备份并验证pg_restore目录，摘要在 `shared/backup-20261111-price-category.txt`；保留上一release及 `shared/compose.env.rollback-20261111-price-category`、`shared/rollback-20261111-price-category.yaml`。
- HTTPS/readiness、匿名价格接口401、管理员登录、价格矩阵/历史、商品/订单/报表读取通过；生产浏览器确认分类导航位于商品左侧，点击分类请求200，无脚本错误。未执行生产改价。截图在本机 `/private/tmp/procurex-price-release/production-category-prices.png`，日志 `/private/tmp/price-category-{deploy,smoke}.log`。

### 最新发布：20261111-price-management

- 用户明确确认继续使用旧服务器后，发布统一价格管理及采购确认锁价。API/admin/current 已切换至 `20261111-price-management`。仅应用 `20261111090000_price_management`，未发布未完成的现结流程及其数据库迁移。
- 发布从线上 `20261028-report-periodic` 基线提取，覆盖价格相关源文件并单独构建；前后端构建通过。未初始化数据库、清理业务数据、修改账号或发布微信版本。
- 停止API写入后备份数据库与私有附件，校验pg_restore目录及附件归档。备份 `database-20261111T052733Z-price-management.dump` 和同名 `-files.tar.gz`，摘要位于 `shared/backup-20261111-price-management.txt`，离机副本在本机 `/private/tmp/procurex-price-release/`。临时副本不替代长期异地备份。
- 上线验证：HTTPS/readiness、匿名价格接口401、管理员登录、价格矩阵/历史、商品、供应商订单、经营总览读取通过。真实浏览器确认 `/prices` 标题及价格矩阵列可见，无脚本错误；截图 `production-prices.png`。未在生产执行改价或付款测试。
- 保留旧release/镜像、`shared/compose.env.rollback-20261111-price-management` 及 `shared/rollback-20261111-price-management.yaml`。回滚切回旧应用与配置，保留新增表和迁移记录。数据库及其他应用容器未重启。
- 本地发布与核验日志位于 `/private/tmp/procurex-price-release/`。旧服务器入侵后的干净重建事项仍未完成，本次用户授权继续部署不代表系统已恢复可信。

### 最新发布：20261028-report-periodic

- API、后台及 `current` 已切换为 `20261028-report-periodic`，上线统一经营报表的商品统计/账期明细、结束账期自动冻结出账、补充单、采购→厨政→公司财务→门店财务→总经理确认链，以及相关范围授权和凭证权限。来源为 `0bca314` 加当前工作区未提交的报表实现；采购现结付款方案仍未实施。
- 968个发布文件SHA256核验通过，原87条迁移逐一一致，仅应用 `20261028090000_periodic_statement_confirmation` 和 `20261028100000_periodic_statement_immutability`，线上共89条迁移完成。未初始化、重置、同步本地业务数据或修改账号密码。报表、账期服务和范围守卫的线上编译文件与本地通过测试版本SHA256一致。
- 短暂停止API写入后备份数据库及私有附件，目录校验通过：`backups/database-20261028T045521Z-report-periodic.dump`、对应 `-files.tar.gz`。数据库SHA256为 `fdb427d5318e2c6e387c9123ad8ed177a654341546d798db4c20efd484a0211a`；附件SHA256为 `279919e2b8b42ff2d8ccc4e7298bc3cacd260711f1c72a38228ba6fdf0c104b0`。摘要记录在 `shared/backup-20261028-report-periodic.txt`。数据库和附件备份另复制至本机 `/tmp/procurex-report-release/`，SHA256一致、权限600；临时目录副本不替代长期异地备份。
- 增量构建并替换API/admin，PostgreSQL、fin-hub及其入口容器启动时间未变化。门店、商品、供应商、用户、门店账户、下货单、供应商订单和付款记录的有序整行摘要在部署前后相同；定时任务后续仅按新规则生成冻结单和通知，不自动确认或登记付款。
- 本地303项后端单元、313项小程序及15项集成回归已通过。本次再次完成后台生产构建、小程序313项测试、静态与接口契约检查。线上HTTPS/readiness、匿名401、admin/store1/supplier1/buyer1/fin1五类账号报表范围、商品统计、账期账单、待确认列表、四类分页订单金额与总览一致、非法参数400及退出均通过。真实浏览器核验五类账号报表和管理角色确认单页面，无脚本或资源请求错误；未执行线上发货、收货、确认账单或登记付款。
- 自动任务已启用，每60秒检查；发布时当前3组账期均未结束，符合条件的结束账期为0，故冻结确认单为0。本次不人为提前出账或生成演示账单。发布后一段观察期API无账期任务错误。
- 小程序源码随release留档，仍使用 `https://pr.moshuo.fun/api/v1`；微信开发者工具重新编译成功，未检出WXML/WXSS编译错误。未上传或发布微信版本，用户手机需另行更新体验版/正式版后使用新界面。原生真机视觉及线上完整写入业务验收不由只读部署检查替代。
- 保留上一release/镜像、`shared/compose.env.rollback-20261028-report-periodic`、`shared/compose.env.before-20261028-report-periodic`、`shared/rollback-20261028-report-periodic.yaml`。回退仅切应用，保留新增表与迁移记录，不自动逆向迁移或删除已生成单据。SSH仍仅公钥，`incident-egress-guard.service` active；既有root入侵后的干净系统重建事项未完成。
- 本地部署日志为 `/tmp/procurex-report-deploy-{server,smoke,browser,wechat,console}.log`，页面截图在 `/tmp/procurex-report-deploy-browser`；测试脚本已补齐供应商实际应收口径及新增报表接口的只读检查。

### 最新发布：20261025-announcement-editor

- API、后台与 `current` 已切换为 `20261025-announcement-editor`，发布Quill所见即所得公告编辑器、标题/行内样式/列表/对齐的保存与跨端展示、角色/门店/供应商全选与取消全选，以及小程序无可见公告时隐藏入口。兼容已有正文，不重新要求历史公告签收。
- 955个发布文件哈希核验通过；89个数据库定义/迁移文件与上一版完全一致，不执行迁移、初始化、业务数据清理或密码修改。部署前备份并校验 `backups/database-20261025T022210Z-announcements.dump` 及对应附件归档，数据库SHA256为 `1c2b05c0d77d843a07f9e052a7069a394cbbf3d8f8f51213d1fe6eeab1289b85`。门店、商品、供应商、用户、账户、下货单、供应商订单及付款记录的有序整行摘要部署前后相同。
- 只构建及替换API/admin，数据库与fin-hub容器未重启。后台依赖新增固定版本Quill 2.0.3，生产静态产物一并发布；后端富文本校验编译文件与本地测试版本哈希一致。小程序公共入口JS/WXML与本地通过测试的源码哈希一致。
- 本地290项后端单元、293项小程序、9项公告数据库集成及2项编辑器转换测试通过。线上HTTPS/readiness、六个SPA及静态资源、五类账号登录/公告查询/管理权限/订单读取/退出通过；真实浏览器验证富文本加粗、角色与门店全选、供应商列表及门店/供应商只读页面，无页面错误。检查未提交或发布测试公告、未执行线上签收。证据在 `/tmp/procurex-announcement-rich-server` 及 `/tmp/procurex-announcement-rich-*.log`。
- 小程序源码随release留档并重新编译，仍使用线上HTTPS，未上传微信体验版/正式版。旧镜像、release、`shared/compose.env.rollback-20261025-announcement-editor`、`shared/compose.env.before-20261025-announcement-editor` 及对应rollback YAML保留。公钥SSH与出站隔离服务仍生效，既有root入侵后的干净系统重建事项保持待办。

### 20261024-announcements

- API、后台及 `current` 已切换到 `20261024-announcements`。上线公告草稿/发布、角色与门店/供应商接收范围、定时、置顶与撤回、独立阅读/签收、后台签收明细和小程序公告接口。此前已提交的供应商列表结算方式列随本次后台更新发布，配送联系人及配送联系号码同时可见。来源为 `a45b83a` 加尚未提交的公告实现，不包含本地测试业务数据。
- 发布前备份并校验 `backups/database-20261024T134351Z-announcements.dump` 及对应 `-files.tar.gz`；数据库SHA256为 `e043d02d325c5a4417e656aa0bba7ea0a358197dfd89b16aa784186d05b21e97`。950个发布文件校验通过，旧迁移未修改；仅应用 `20261024090000_announcements`，线上共87条迁移完成。门店、商品、供应商、用户、门店账户、下货单、供应商订单及付款记录的有序整行摘要在迁移前后及发布后均一致。没有初始化、数据清理、账号或密码修改。
- 利用构建缓存只更新API/admin，数据库与fin-hub容器未重启。新增公告和接收记录均为0，未自动发布测试公告或推进线上订单。定时任务随API启动，源码版本的核心公告编译文件哈希与本地通过测试的文件一致。
- 本地289项后端单元、291项小程序、38项数据库集成及8项后台权限检查已通过。线上HTTPS readiness、六个SPA及JS/CSS资源、五类账号登录/身份/公告/订单查询/退出通过；管理员与采购可访问管理及范围接口，门店、供应商和财务返回403。真实浏览器核验管理员新增表单、供应商列表三列、供应商/门店公告只读入口及390宽页面，无页面错误；没有提交公告或签收写入。日志为本地 `/tmp/procurex-announcements-*.log`，截图在 `/tmp/procurex-announcements-server`。
- 112个小程序文件随release校验留档，API维持线上HTTPS；已触发本地微信开发者工具重新编译，未上传体验版/正式版。旧镜像与release、`shared/compose.env.rollback-20261024-announcements`、`shared/compose.env.before-20261024-announcements`、`shared/rollback-20261024-announcements.yaml` 均保留。回退只回退应用，不自动删除公告表或还原数据库。SSH公钥与出站隔离服务仍有效，既有root入侵后的干净系统重建事项未因本次部署完成。

### 20261024-accept-received-settlement

- API 与 `current` 已更新为 `20261024-accept-received-settlement`。供应商接受数量异议并选择按实收结算后，直接解决当前异议；整单满足所有收货、补发及异常完成条件时，同一事务按实收结单与结算，不再要求门店重复同意。其他未完成事项继续处理，历史订单未批量改写。包含此前已提交的供应商账期账单展示补齐。
- 增量仅构建及替换 API，后台复用 `20261024-order-print-totals` 镜像，重载 Nginx 解析新 API 容器地址；数据库及 fin-hub 容器未重启。866个源码文件哈希校验通过，88个实际数据库定义/迁移文件与旧版一致（排除旧归档的 AppleDouble 元数据），不执行迁移、初始化、数据恢复或密码修改。发布前数据库及附件备份均已校验，路径保存在 `shared/backup-20261024-accept-received-settlement.txt`。
- 本地286项后端单元、292项小程序及29项数据库集成测试通过。线上关键业务编译文件哈希与本地通过测试的文件一致；HTTPS readiness、五个SPA及JS/CSS资源、五类账号登录/身份/订单查询/退出检查通过，管理员34张及供应商12张订单打印只读检查通过。未推进线上订单或登记财务操作，业务写入验收不由这些只读检查替代。验证日志位于本地 `/tmp/procurex-accept-shortage-*.log`。
- 旧版本、镜像、`shared/compose.env.rollback-20261024-accept-received-settlement`、`shared/compose.env.before-20261024-accept-received-settlement` 和对应 rollback YAML 保留。小程序源码随 release 留档，API 使用线上HTTPS；未执行微信上传或发布。SSH公钥与出站隔离服务保持有效，本次发布不代表此前root入侵后的系统已重新可信，重建事项仍按安全事件文档执行。

### 20261024-order-print-totals

- 用户明确要求继续部署本次整单打印修复后，API、后台及 `current` 切换为 `20261024-order-print-totals`。整单采用当前有效数量及已保存的订单行金额，多批显示日期范围，区分本批/订单/结算数量；补发不重复计入整单货款。
- 发布前备份并校验 `database-20261024T034101Z.dump` 及对应 `-files.tar.gz`。88个数据库文件与线上一致，926个发布文件SHA256通过；无数据库迁移、初始化、数据清理或账号修改。来源为当前工作区，包含尚未提交的打印及修正代码；本地小程序API保持本地地址，服务器源码留档使用HTTPS。
- 仅构建和替换API/admin，数据库与fin-hub容器未重启。首次浏览器验收发现新归档隐式目录权限影响静态资源，临时恢复旧admin后修正发布目录权限并重新构建；最终五个SPA入口及其JS/CSS资源均返回正常，实际供应商整单预览及A4 PDF通过，无页面错误。
- 本地285项后端测试、后台类型检查、生产构建及打印浏览器检查通过。线上五类账号登录/只读查询通过，管理员34张订单及supplier1的12张订单打印核验通过（含1行确认调整数量的订单），单价权限、行金额和整单金额与服务端记录一致；未产生业务写入。证据位于本地 `/tmp/procurex-server-print-totals`。
- 保留旧release、镜像、`shared/compose.env.before-20261024-order-print-totals` 与 `shared/rollback-20261024-order-print-totals.yaml`。公钥SSH、禁用密码认证及出站隔离服务保持有效，未发现已知恶意进程复发；这次发布不代表原服务器已重新可信，云快照、干净重建及其他凭据轮换仍按安全事件文档处理。未上传微信版本。

### 20261024-supplier-order-print

- API、后台及 `current` 已切换为 `20261024-supplier-order-print`，包含供应商订单门店/状态筛选、销售单打印（A4、241×140mm、按批次或整单）、运费全链路金额、订单列表样式与排序、小程序门店四页导航及采购统计底部入口。来源为 `1bcfa38` 加本次尚未提交的供应商打印实现。
- 发布前备份并校验 `backups/database-20261024T024538Z.dump` 及 `database-20261024T024538Z-files.tar.gz`。88个数据库文件与旧版逐一一致，本次无迁移、初始化、数据清理、账号同步或密码修改。925个源码及后台构建文件SHA256核验通过。
- 利用Docker构建缓存，仅重建和替换API/admin；PostgreSQL及fin-hub容器未重启。保留旧release、镜像、`shared/compose.env.before-20261024-supplier-order-print` 及 `shared/rollback-20261024-supplier-order-print.yaml`。先等待容器健康及只读验证，再更新发布指针。
- 本地283项后端、284项小程序测试、后台类型检查及生产构建通过。上线后HTTPS、主要SPA路由、readiness、匿名401，以及admin/supplier1/store1/buyer1/fin1登录、订单读取、运费累计及价格权限检查通过；管理员及供应商各3张实际订单打印接口通过，供应商跨范围404、门店打印403。
- 使用线上supplier1真实订单 `SO20261023080650701041` 验证后台打印入口、预览及A4 PDF，无页面错误；仅登录/退出和只读业务请求，未发货、收货或登记财务款项。截图/PDF位于本机 `/tmp/procurex-server-print`；实际打印机仍待验收。
- 小程序源码随release留档，服务器留档使用线上HTTPS，本地仍使用本地API。未执行微信上传发布。SSH公钥仍拒绝，发布通过 `.env` 中密码和临时复用连接完成；这不等于之前云端攻击告警已经查清或安全事件已处置。

### 最新发布：20261022-report-overview

- API与 `current` 切换为 `20261022-report-overview`，新增经营报表总览、范围筛选选项和按指标分页订单明细；后台复用 `20261021-store-group-authorization` 镜像，只重载Nginx。数据库及fin-hub容器未重启。
- 发布前备份并校验 `database-20261022T041955Z.dump` 及对应 `-files.tar.gz`。本次无数据库结构变更，不执行迁移、初始化、数据清理、账号同步或密码修改。旧发布、旧镜像和 `shared/compose.env.before-20261022-report-overview` 保留。
- Linux API镜像构建成功。线上HTTPS、五个后台SPA路由、readiness、匿名401，以及admin/store1/supplier1/buyer1/fin1登录、范围选项、四类指标分页与总览金额一致、非法参数400、退出检查通过；检查脚本为 `scripts/check-report-deployment.mjs`，密码从环境变量提供，不写入源码。
- 小程序源码同步前备份 `backups/miniprogram-20261022T042307863Z`，102个文件校验一致。源码及本地小程序保持线上HTTPS API。服务器源码留档不等于微信上传发布，本次未上传体验版或正式版。
- 仅发布当前已经实现的报表阶段；商品分类/温度统计、正式待结算余额聚合及多级账期审批仍未完成，不能视作整张报表需求验收通过。

### 最新发布：20261021-store-group-authorization

- API、后台镜像及 `current` 已切换到 `20261021-store-group-authorization`。包含门店账户可用/占用金额、分组动态授权、区域厨政经理、门店拒单独立筛选、配送方式自由选择，以及发货直接填写运费并累计入账。
- 发布前备份并校验 `database-20261021T142049Z.dump` 及对应 `-files.tar.gz`；发布归档SHA256一致。仅应用 `20261021020000_store_group_authorization`，线上共86条迁移，新增授权关联表和角色，不清理现有数据、不初始化账号、不修改密码。
- 后台生产构建及服务器API镜像构建通过。发布前272项后端单元、263项小程序及10项定向集成测试通过；不代表全量历史集成或微信原生验收。上线后HTTPS、SPA、readiness、匿名401、五类账号登录/身份/业务范围只读查询/退出及门店账户新增金额字段检查通过。
- 线上用户管理表单1440/390宽度、区域厨政角色及只按分组保存的浏览器检查通过；保存请求被测试拦截，未创建测试用户或写入线上业务数据。已确认REGION_CHEF角色存在。
- 只重建API/admin，未重启数据库及fin-hub。上一版本目录、镜像及 `shared/compose.env.before-20261021-store-group-authorization` 保留；回退不自动逆向数据库迁移。服务器小程序源码留档使用线上HTTPS，本地仍为本地API；未上传或发布微信版本。

### 20261021-partial-supplier-confirmation

- API、后台镜像及 `current` 已切换到 `20261021-partial-supplier-confirmation`。包含资金充足供应商分组先生成订单、剩余商品保留待办、充值后的版本冲突处理、采购订单门店筛选、收货完成提醒、收货信息复制、差异发货图片选填及提交发货后数量锁定。
- 发布前备份并校验 `database-20261021T113831Z.dump` 和对应 `-files.tar.gz`；仅应用 `20261021010000_order_supplier_price_notice`，共85条迁移。未运行数据初始化、清理、账号同步或密码重置。
- API镜像构建、后台生产构建通过；发布前258项小程序测试、8项专项测试及54项采购事务相关测试通过，不代表旧全量集成回归已全部通过。线上HTTPS、五个后台路由、readiness、匿名401，以及admin/store1/supplier1/buyer1/fin1登录、身份读取和退出检查通过，未执行线上业务写入验收。
- 仅重建API/admin，数据库及fin-hub未重启。保留上一版本目录、镜像和 `shared/compose.env.before-20261021-partial-supplier-confirmation`。小程序源码仅服务器留档，未上传或发布微信版本；本地API配置不变。

### 20261018-procurement-actions

- API、后台镜像及 `current` 已切到 `20261018-procurement-actions`。包含采购增加数量、符合条件的确认撤回、退回门店修改重提、收货联系人展示，以及门店操作平铺和查看/编辑/删除纯图标（保留提示与无障碍名称）。
- 发布前备份并校验 `backups/database-20261018T084151Z.dump` 及对应附件归档；仅应用 `20261018030000_procurement_withdrawal_returns`，共84条迁移。新增撤回/退回字段，并将符合条件的旧拒单标记为退回；未运行初始化、数据清理或密码重置。
- 本地 API/admin 构建通过；此前268项单元、248项小程序及11项采购专项数据库检查通过，扩大回归仍有83项未通过，详见采购撤回执行文档，不视作完整回归通过。上线后 readiness、五类账号登录及身份读取、后台浏览器检查通过；结算配置保存请求被测试拦截，不写线上业务数据。
- 保留上一版镜像及发布目录、共享配置快照。只重建 API/admin，未重启数据库及 fin-hub。本地小程序仍为本地 API；服务器小程序源码留档使用 HTTPS，未执行微信上传发布。

### 20261018-master-data-actions

- 当前 API、后台镜像及 `current` 均为 `20261018-master-data-actions`，覆盖下方旧版本指针。发布包含商品重名校验及受关联保护的删除、门店手机校验、配送联系人与配送号码展示、供应商/模板/商品分类操作全部平铺，以及模板结算配置默认周期持久化。
- 发布前备份并校验 `backups/database-20261018T023037Z.dump` 及对应 `-files.tar.gz`；仅应用 `20261018010000_supplier_delivery_contact_name`，线上共83条迁移。该迁移只新增可空字段，不复制业务联系人，不重置业务数据、密码或账号。
- 部署前后对比 Store、Product、Supplier（排除新增空字段）、OrderTemplate、StoreAccount、TemplateItem、PriceVersion 的有序整行摘要全部一致。编号基线仍为10门店、15商品、5供应商、6模板、31账号，未执行初始化脚本或清理；原价格、余额及关联保持不变。
- 本地 API/admin 构建、268项单元测试、2项数据库专项、接口契约及分类操作桌面/窄屏检查通过。线上HTTPS、SPA、readiness、匿名401、管理员浏览器检查及门店/供应商/采购/财务登录与身份读取通过；浏览器验证的结算保存请求由测试拦截，不写线上业务数据，不等于全量线上写入验收。
- 仅更新 Procurex API/admin，数据库与 fin-hub 容器未重启。保留旧镜像、旧目录及 `shared/compose.env.before-20261018-master-data-actions`；回退不自动逆向迁移数据库。小程序源码服务器留档维持线上地址，本机仍为本地地址；没有上传或发布微信版本。

### 2026-10-17 完整恢复编号测试基线

- 用户明确确认清空线上业务测试数据，恢复编号测试基线。执行前备份并校验 `database-20261017T150430Z.dump` 及对应附件归档；重建期间停止 API，避免业务并发写入，完成后启动并验证健康。
- 使用受保护的 `scripts/reset-server-numbered-data.mjs`，保留 admin、角色权限和82条迁移记录，清理63张业务表并移除旧测试账号，再调用既有编号初始化脚本；未导入本地历史订单。重建10门店、15商品、5供应商、6模板、31账号，5笔真实测试充值接口记录，零下货单/订单/发货。密码按用户要求统一 `12345678`，旧会话撤销。
- 初始化验证账号范围、六种模板报价、多供应商拆单预览、单位换算、起订倍数、上下架及储值/挂账不足均通过。数据关系与验收清单见 `numbered-local-test-data.md`。旧附件保留不直接删除，不能自动恢复整库，以免覆盖重建后的新测试操作。

### 最新发布：20261017-unified-shortage

- 当前 API 及 `current` 发布目录已切换为 `20261017-unified-shortage`，覆盖下方旧版本记录。仅替换 API，后台继续使用 `20261016-procurement-funding`；数据库与其他项目容器未重启。
- 发布前备份 `backups/database-20261017T132339Z.dump` 及对应 `-files.tar.gz`，目录校验通过。应用 `20261017150000_unified_receipt_shortage`，线上共82条迁移完成；未清理、初始化或导入本地数据，未修改账号密码。
- 异常数量统一提交供应商处理，补发或不再补发需门店确认；未协商少收、未处理异常不能完成整单，异常批次数量锁定。历史未处理数量差异由迁移归入异常流程，已完成订单不变。
- 本地构建、261项单元测试、245项小程序测试及18项履约集成测试通过；不代表旧全量集成测试已全部通过。线上HTTPS、SPA、readiness、匿名401，以及 admin/store9/supplier2/buyer1/fin1 登录、身份和订单只读查询、退出均通过；未进行线上业务写入验收。
- 小程序源码随发布留档，服务器留档 API 为线上 HTTPS，本机仍为本地 API；未上传或发布微信版本。保留旧镜像、旧目录与 `shared/compose.env.before-20261017-unified-shortage`，回退不自动逆向迁移数据库。

### 2026-10-14 编号测试账号密码同步

- 已核对本地及线上31个账号清单一致：`admin`、`store1–10`、`storefin1–10`、`supplier1–5`、`buyer1–2`、`fin1–2`、`region1`。
- 按用户要求统一测试密码为 `12345678`。本地31个账号原本一致；线上管理员原本一致，其余30个账号已更新密码哈希并撤销旧会话，业务数据、角色和门店/供应商绑定保持不变。
- 通过线上 HTTPS API 逐一验证31个账号登录全部成功，并退出检查会话。此前私有交付文件中保存的旧测试密码不再适用。

当前 API 及发布目录：`20261017-receipt-exceptions-ui`；后台容器复用 `20261016-procurement-funding` 镜像。生产模式、账号和管理员验收名单保持不变。门店提交下货单不拦截资金不足，采购确认生成订单时校验资金；新版支持普通分批发货、整单实收确认、收货异常自动提交、供应商回复与图片凭证历史，以及跨角色界面统一。小程序交互同步留档，微信上传发布需另行执行。配置和关闭步骤见 [线上验收身份](../testing/acceptance/2026-10-12-online-acceptance-workbench.md)。

## 方案

- 服务器 `8.138.19.56`，SSH 用户 `root`。保留 `/opt/fin-hub` 及其端口、容器、数据。
- Procurex 独立目录 `/opt/procurex/releases/<release>`，`current` 指向当前版本；配置和密码位于 `shared`，权限 600。
- 独立 Compose 项目 `procurex`：PostgreSQL 18、Node 22 API、Nginx React 静态页面。同源 `/api/` 代理，SPA 路由回退。
- 默认发布 `127.0.0.1:8080`；用户确认临时向所有 IP 开放 HTTP 后，服务器 `shared/compose.env` 已设置 `ADMIN_BIND_ADDRESS=0.0.0.0`。无需开放数据库/API 内部端口。
- 正式后台域名 `https://pr.moshuo.fun` 由既有 `fin-hub` Nginx 按域名反向代理到宿主机 `172.17.0.1:8080`；HTTP 自动跳转 HTTPS。域名解析到 `8.138.19.56`，证书由 Certbot webroot 自动续期。直连 `:8080` 仍保留用于临时诊断。
- 使用空业务数据库，不导入本地测试订单或默认测试密码。只初始化随机密码管理员。
- OSS 预定使用既有私有桶和独立前缀 `procurex-server/`，但实测返回 `403 UserDisable`。本次实际改用 `FILE_STORAGE=local`，私有附件持久化到 `shared/private-files`，不由 Nginx 直接公开，随数据库每日备份。OSS 修复及对象备份/保留策略仍待确认。
- worker 当前为空实现，不启动空 worker，不宣称后台任务已验收。

## 发布步骤

### 按改动范围发布

- **仅小程序页面、样式及交互**：不构建 API/admin 镜像，不重启服务，不执行迁移。源码备份后增量同步服务器留档；用户实际使用的新版本必须通过微信开发者工具上传、体验版或正式版发布，服务器同步不能代替微信发布。
- **仅后台网页**：执行后台检查及构建，在新 release 中构建 admin 镜像，API 镜像复用；只更新 admin 容器并验证 SPA 路由及 API 代理。
- **仅 API 代码**：执行后端构建及测试，在新 release 中利用 Docker 缓存构建 API 镜像，admin 镜像复用；只更新 API 服务并检查 readiness、鉴权和对应业务接口。不修改数据库结构时不执行迁移，不重新初始化数据。
- **依赖、数据库或基础设施改动**：走完整发布流程，数据库变更先备份及审阅迁移，再由单一操作员执行。数据库卷和私有附件始终保留。

小程序源码同步脚本（默认只预览）：

```sh
node scripts/sync-server-miniprogram.mjs
node scripts/sync-server-miniprogram.mjs --apply
```

脚本运行小程序静态检查及页面测试，备份服务器旧源码，只同步 Git 纳管或未忽略的小程序文件，排除私有配置与隐藏文件；同步后逐文件 SHA-256 核验并检查线上 API readiness。无数据库操作、不重启服务、不自动微信上传。恢复源码时使用打印的备份目录，已上传的微信版本需另外回退。

### 完整发布

1. 本地运行 `npm run build`、`npm test`、`npm run build:admin`。
2. 打包源码，排除 `.git`、环境文件、node_modules、var、后端生成产物。上传到新的 release 目录；另用 `scp -r apps/admin/dist root@8.138.19.56:/opt/procurex/releases/<release>/apps/admin/` 上传前端构建产物，避免递归排除 `dist` 时误删它。
   发布归档如果只列文件，解包会受umask影响而创建仅root可读的隐式父目录；构建前核验发布源码和静态目录为0755、静态文件可由Nginx读取。共享凭据仍在release外保持0600，不跟随放宽权限。验收必须同时请求SPA与HTML引用的JS/CSS，不能只用入口返回200判断后台可用。
3. 首次部署才生成数据库密码。既有升级保留上一release实际生效的运行配置及密码；其`.env.runtime`可能是独立文件，不能假定共享文件就是最新版本。核对旧容器与新容器的现结、订阅等开关，不打印或提交凭据。
4. 业务主机优先使用本地已验证编译产物和原Linux镜像依赖构建；先确认依赖锁文件及运行环境兼容，再在限制内存的新镜像中运行单测。避免在业务主机执行高内存TypeScript编译，保留旧哈希静态资源。
5. 既有数据库不重建。停止API写入，备份并验证可恢复性，异机副本摘要校验成功后才由单一发布操作员执行迁移。比较原有列数据摘要，通过后仅更新API/admin；首次部署才启动新postgres服务。
6. 首次空库用 `run --name procurex-bootstrap api node infra/deploy/bootstrap-admin.mjs` 初始化管理员；取出凭据到 root 私有文件后移除该临时容器。
7. `up -d --wait`，检查 API readiness、登录、后台路由及未认证 API 拒绝访问。`smoke.mjs` 使用受限管理员凭据，仅进行只读业务检查和登录/退出，不创建测试订单。
8. 设置 `current` 链接；安装每日备份定时任务并执行一次。备份仅为同机副本，异地备份/恢复演练待补。

## 访问

```sh
ssh -N -L 4180:127.0.0.1:8080 root@8.138.19.56
```

访问 `http://127.0.0.1:4180`。管理员凭据只在受限本地/服务器文件中交付。
提供域名后配置 HTTPS 反向代理与微信合法域名，再开放正式公网入口。

临时公网入口为 `http://8.138.19.56:8080`。2026-10-08 已重建 admin 容器并确认监听 `0.0.0.0:8080`，API readiness 正常，fin-hub 仍返回 200；UFW 未启用，iptables INPUT 接受且 Docker 转发允许该服务。外部连接测试超时，尚未确认公网可达，需云端安全组/网络放行 TCP 8080、来源 `0.0.0.0/0`。本次无云控制台权限，未修改安全组。
关闭临时公网：将 `ADMIN_BIND_ADDRESS` 改回 `127.0.0.1`，执行 Compose `up -d --no-build --no-deps admin`，同时删除云端 8080 放行规则。HTTP 不加密，已有依赖告警未消除，不能作为正式上线验收。

## 运维与回退

在 `current` 目录使用上述 Compose 环境文件执行 `ps`、`logs --tail 100 api`、`restart api`。
每日运行 `infra/deploy/backup.sh`，数据库及私有文件保留 14 天，升级前另留备份。当前备份未冻结业务写入，不能冒充跨数据库/文件一致性快照；正式上线前补维护窗口备份与恢复演练。
应用回退：将 compose.env 的 RELEASE 改为上一个已验证镜像标签，执行 `up -d --no-build` 并验证兼容性。不得执行 `down -v`，不得自动逆向迁移或恢复数据库。
数据库恢复会丢失备份后的写入，必须先暂停业务、保留当前备份并取得业务负责人明确确认。

## 验收边界

HTTPS、异地备份、OSS 保留策略、微信真机、客户财务签收未完成前，不标记为正式生产上线。

依赖审计：2026-10-08 的 `npm audit --omit=dev --json` 返回 4 high、1 moderate，涉及 Prisma 依赖链中的 deepmerge-ts、mysql2 和上游包。当前使用 PostgreSQL，不使用 MySQL；这不等于所有告警已消除。公网发布前需单独评估、升级并回归，不运行未经验证的 `audit fix --force`。

## 实际执行记录

### 2026-10-17 收货异常闭环及跨角色界面统一

- 当前工作区（含未提交修改）发布为 `20261017-receipt-exceptions-ui`，仅构建及替换 API 服务。后台镜像复用 `20261016-procurement-funding`（另建同内容新标签供当前 Compose 使用），运行中的后台容器仅重载 Nginx；PostgreSQL 与 fin-hub 容器未重启。
- 发布前数据库备份 `backups/database-20261017T044753Z.dump` 及附件备份 `backups/database-20261017T044753Z-files.tar.gz`，分别通过 `pg_restore -l` 与归档校验。追加5条迁移：收货备注、异常标记、异常处理状态、自动提交通知及供应商回复凭证历史；线上已完成迁移总数81。没有清理或初始化数据、同步本地订单、修改账号密码。
- 包含异常收货（数量一致也可登记）、自动通知供应商、回复说明和可选图片、门店确认解决，以及门店/供应商订单状态筛选和跨角色界面统一。正常收货凭证选填，异常收货备注与凭证必填。
- 本地构建、258项单元测试、238项小程序测试、接口契约及数据库结构检查通过；9项分批发货/异常收货数据库测试通过。全量集成首次756项中685通过、71失败，不宣称全量回归通过。29个失败来自旧采购测试将10件调整为12件，样例改为8件并保留禁止超量断言后，采购命令专项387项及额外超量无副作用检查通过；其余42个旧测试涉及短发材料、旧下货资金口径、权限及路由清单等，尚未完成逐项对齐和全量重跑，属于剩余验收风险。
- HTTPS首页、后台SPA路由、readiness、匿名401，以及 `admin`、`store9`、`supplier4`、`buyer1`、`fin1` 登录、按角色读取和退出均通过；供应商访问门店待收接口返回403。发布前后均为1张下货单、0张供应商订单、31个用户，无业务写入验证；不能据此宣称线上带单据全流程通过。
- 734个发布文件逐文件SHA-256核验通过。服务器留档小程序 `app.js` 为 `https://pr.moshuo.fun/api/v1`，本地仍为 `http://127.0.0.1:3114/api/v1`；未上传或发布微信版本。
- `current` 与共享 RELEASE 已切换，配置快照 `shared/compose.env.before-20261017-receipt-exceptions-ui`；保留旧 release/API 镜像。迁移不自动逆向执行，回退前需核对异常处理中数据兼容性。

### 2026-10-17 分批发货、整单收货及门店导航

- 当前工作区（含未提交修改）打包为 `20261017-batch-receipt-workflow`，API 镜像构建成功并部署。`current` 与共享 RELEASE 已切换；后台镜像及容器复用前版，只重载 Nginx 使 API 地址重新解析，PostgreSQL 与 fin-hub 容器未重启。
- 发布前数据库备份 `backups/database-20261016T211517Z.dump`、附件备份 `backups/database-20261016T211517Z-files.tar.gz`，分别通过 `pg_restore -l` 和归档目录校验。执行1条增量迁移 `20261017090000_batch_delivery_confirmation`，线上迁移总数76；增加履约状态/整单异议字段与结单数量，允许整单异议生成独立补发缺口。
- 发布包含结束发货、整单实收确认、异议答复、真实待收货批次接口，以及门店/供应商列表筛选与导航调整。未清理、初始化或导入业务数据，未修改账号密码；线上检查时有10家门店、190个商品、0张供应商订单。
- 本地构建、255项单元测试、222项小程序逻辑测试、7项数据库履约测试、接口契约及原生模板编译通过。线上 HTTPS 页面/路由、readiness、匿名401，以及 `admin`、`store5`、`store9`、`supplier4`、`buyer1`、`fin1` 登录、订单和相关只读查询、退出均通过。供应商不能调用门店待收接口（403）。由于线上订单为空，不将这些检查表述为带单据的完整线上业务回归。
- 805个文件源码包 SHA-256：`5ed93a1176f6c5f05880517d71c5c631f5e192a7e555bf88a76cda2340f97c8f`；逐文件核验291个API、数据库及小程序源码一致。小程序源码在新 release 留档，服务器 `app.js` 保留 `https://pr.moshuo.fun/api/v1`，本机 `app.js` 仍为本地 API；未上传或发布微信版本。
- 保留前一 release/API/admin 镜像及 `shared/compose.env.before-20261017-batch-receipt-workflow`。数据库不自动逆向迁移；如需回退，先核对新履约状态及业务兼容性，再切应用版本。

### 2026-10-16 采购确认资金校验与金额提示

- API、后台发布为 `20261016-procurement-funding`，使用当前工作区源码，包括未提交的小程序确认失败弹窗调整。门店资金不足仍可提交下货单，采购确认时不足则不生成订单；资金预览包含供应商结算方式和金额。
- 发布前备份 `backups/database-20261016T054858Z.dump` 及对应 `-files.tar.gz`，分别通过 `pg_restore -l` 和归档目录校验。应用增量迁移 `20261016090000_purchase_finance_review`，共75条迁移；仅增加兼容字段和枚举值，不启用独立财务审核步骤，不清理或重新初始化业务数据，不修改账号密码。
- 仅重建 API/admin 容器；PostgreSQL 和 fin-hub 服务未重启。保留旧 release、API `20261015-logistics-carrier` 及 admin `20261015-company-finance-payment` 镜像；配置快照为 `shared/compose.env.before-20261016-procurement-funding`。宿主机无 Node，发布指针通过现有 Node 镜像运行激活脚本完成。
- 本地后端构建、253项单测、采购资金校验集成测试、后台类型检查及生产构建、小程序静态检查和204项测试通过。线上 HTTPS 首页及路由、readiness、匿名401、管理员登录/退出、基础资料查询、现有待处理下货单的确认资金预览均通过；未推进真实订单，不等同于完整线上写入或真机回归。
- 91个小程序文件哈希验证通过；服务器留档 `app.js` 使用线上 HTTPS API，本机仍使用本地 API。未上传或发布微信小程序，体验版仍需另行上传。

### 2026-10-15 公司财务登记供应商付款

- 发布标签 `20261015-company-finance-payment`。后台账单对无可付余额的账单禁用重复登记，并明确标记已登记、等待供应商确认的状态；部署只更新 admin 容器，API 镜像复用 `20261015-logistics-carrier`，PostgreSQL 未重启。
- 新 release 从旧 release 独立复制；保留旧 release、旧 admin 镜像和配置快照 `shared/compose.env.before-20261015-company-finance-payment`。未执行数据库迁移、业务数据修改或账号变更。
- 小程序公司财务登记供应商付款页面源码同步至新 release；服务器源码有备份 `backups/miniprogram-20261015-company-finance-payment`。小程序仍需通过微信开发者工具上传/发布，本次没有发布微信版本。
- 后台隔离版本类型检查和生产构建通过；小程序静态检查及191项测试通过。线上 readiness、首页、`/finance`、`/billing` 返回200，新账单脚本包含重复登记提示。专项后台浏览器回归依赖本机登录验收环境，本次未能进入账单页，故不计为通过。

### 2026-10-15 物流公司配置及供应商账单查询修复

- 发布标签 `20261015-logistics-carrier`。包含后台物流公司维护、供应商发货选择物流公司及账单查询字段兼容修复。
- 发布前生成数据库备份 `backups/database-20261014T233831Z.dump` 与附件归档 `backups/database-20261014T233831Z-files.tar.gz`；分别通过 `pg_restore -l` 和 `tar -tzf` 校验。保留旧 release、镜像及配置快照 `shared/compose.env.before-20261015-logistics-carrier`。
- 应用3条增量迁移，线上迁移总数74；核实 `Shipment.carrierId`、`Shipment.carrierName` 均存在，默认物流公司6家全部启用。没有重置或导入业务数据。
- API 与后台新镜像健康启动；PostgreSQL 容器未重建。HTTPS readiness 返回200，后台首页及 `/logistics-companies` 返回200；未认证的物流公司和供应商账单 API 返回401。
- 管理员登录 smoke 返回401（本地交付及服务器私有管理员凭据均未通过）；未重置账号密码。故无法完成登录后的线上供应商账单读取验证。数据库结构与本地修复已验证，需有效的线上管理员/供应商凭据后补做认证验收。
- 本地构建、253项后端单测、后台生产构建、小程序静态检查及184项小程序测试通过。未上传或发布微信小程序。

### 2026-10-14 原始下货单与采购执行调整分离

- 发布标签 `20261014-1903-immutable-request`。采购调整确认改为直接按调整后的数量、供应商和价格生成正式供应商订单，门店原始下货单商品、数量、供应商及金额不被覆盖；调整原因和输入保留审计记录，后续资金汇总以正式订单明细为准。
- 同批包含供应商首次短发必须提供说明或凭证的当前工作区改动。发布前后端 253 项单元测试、小程序 184 项页面测试、静态检查、TypeScript 构建及采购调整数据库集成测试通过。
- 发布前备份并校验 `backups/database-20261014T110005Z.dump` 与对应附件归档。仅构建并重建 API 容器，后台和 PostgreSQL 未重建；71 条迁移未变化，不执行迁移、不初始化或清空数据。发布前后业务计数均为下货单 0、供应商订单 0、用户 31。
- 小程序源码随新 release 留档，服务器 `app.js` 继续使用 HTTPS API 地址；未执行微信开发者工具上传或发布。HTTPS readiness、后台首页、匿名接口 401、调整确认路由 401、fin-hub 及容器健康检查通过，API 近十分钟无错误日志。
- 服务器既有管理员及测试凭据均返回 401，因此本次未完成登录后的线上只读业务接口 smoke；没有为验证而修改密码或创建账号。

### 2026-10-14 正式订单中心与供货交互

- 发布标签 `20261014-order-center`，分别构建 API 和后台镜像，仅重建这两个服务；数据库、私有附件及 fin-hub 服务保持不变。数据库结构及依赖锁文件与上一版一致，未执行迁移、初始化或密码同步。
- 发布前备份 `backups/database-20261014T032854Z.dump`，并以 pg_restore 校验目录；附件备份 `backups/database-20261014T032854Z-files.tar.gz`。配置快照为 `shared/compose.env.before-20261014-order-center`；保留旧 release 和镜像用于回退。
- HTTPS readiness 正常；门店、门店财务、采购、采购跟单、供应商、公司财务共7个账号登录成功并退出检查会话。验证门店跨范围403/404、门店成本隐私、供应商销售价隐私、采购正常读取及14张已完成订单的报表来源编号；后台首页、订单及报表 SPA 路由返回200。
- 发布前后下货单33张、供应商订单31张、用户37个，未创建或推进业务单据。fin-hub HTTP仍返回200，相关容器未重建。
- 小程序源码同步至新 release，服务器 app.js 保持线上 HTTPS 地址，本机 app.js 保持本地开发地址。未执行微信上传或发布，未声明全状态写入或真机验收完成。
- 构建检出既有4项 high 依赖告警，本次未自动升级依赖；仍需独立评估及回归。

### 2026-10-13 采购确认数量入口优化

- 后台确认前操作名称明确为“调整商品/数量”，并提示保存调整后重新核对金额再生成供应商订单。
- 发布标签 `20261013-admin-quantity`。仅上传后台生产静态构建及 Nginx/Compose 配置，在服务器构建新 admin 镜像；API 镜像按新标签复用。仅重建 admin 容器，API 与数据库未重启。
- 未执行数据库迁移、业务数据修改或账号变更。保留前一 release `20261013-order-products` 及之前的后台镜像用于回退。
- 本地 `npm run check:admin`、`npm run build:admin` 通过。线上 HTTPS 后台页面返回200，新采购工作区资源包含更新文案；API readiness 正常，API 容器仍为 healthy。

### 2026-10-13 采购统计按订单展开商品

- 订单金额接口可选返回嵌套商品，实收金额使用Decimal，单位按历史交易记录解析；供应商范围保持供货金额口径，不泄露销售价。
- 小程序取消独立数量列表，按供应商订单分组展开图片及实收商品；保留日期和新增门店/供应商筛选、按订单分页、展开加载图片及失败重试。后台授权毛利报表不变。
- 只发布reports API代码并复用后台镜像，无迁移、无业务数据写入；小程序源码另行增量同步，微信上传发布需单独执行。
- 线上只读验证14张完成订单的嵌套商品、逐行实收金额与订单商品金额一致、门店和供应商筛选及默认返回兼容性；原生模拟器展开商品截图和私有图片加载已核验。源码同步备份 `backups/miniprogram-20261013T043819887Z`，75个文件哈希校验通过。

### 2026-10-13 采购统计精简

- 移除采购小程序毛利指标、明细及接口调用，保留快捷日期和自定义区间。统计明细分为完成订单及实收商品数量，默认10条并支持加载更多，覆盖所有结算方式。
- 只补充订单金额接口的单号、门店及供应商名称，发布 API 为 `20261013-procurement-summary`，复用后台镜像。无迁移、无数据重置，后台授权毛利报表不变。

### 2026-10-13 采购统计日期查询

- 复制旧版本为独立 release，仅同步两个 reports API 模块，构建 API 镜像并更新 API 容器；后台镜像复用，未执行迁移或数据重置。
- 小程序支持日期快捷项及自定义区间、跨月完整汇总、按完成日期统计及明细元数据，源码增量同步并校验75个文件。同步前备份 `backups/miniprogram-20261013T025035170Z`。
- 线上采购账号只读验证跨月区间、完成日期口径、明细门店/供应商/单号、无数据区间及非法参数400；默认毛利接口的首次发货口径兼容保留。API readiness 正常。此次未进行微信上传发布。

### 2026-10-13 小程序增量同步

- 核对本地与服务器 254 个后端、后台源代码、数据库及构建依赖文件，内容一致。本次仅小程序更新，继续使用 `20261012-acceptance-workbench` 服务镜像，不重建容器、不执行迁移。
- 同步前预览差异并备份旧小程序源码；同步本地最新界面、交互及金额分组逻辑，运行静态检查及页面测试，再核验同步文件哈希和线上 readiness。
- 未修改账号、密码、验收数据或财务余额。未执行微信开发者工具上传和发布。

### 2026-10-12 重建服务器角色与场景验收数据

- 经用户确认，只清理明确测试编码与上轮同步 manifest 中的测试资料；清理前备份 `backups/database-20261012T101728Z.dump` 及附件。保留非测试业务数据、系统管理员和历史审计身份；旧测试账号禁用并标注历史停用。
- 新建 8 家验收门店、5 家供应商、4 个模板、15 个商品和23个专用账号（22启用、1停用），原管理员继续保留，密码不变。专用账号使用重新生成的验收密码，不再沿用旧的本地测试密码。
- 通过真实角色登录和业务接口生成32组场景：31张下货单、29张供应商订单，另有一组额度不足的拒绝场景，无单据副作用。充值、销账、付款、拒单改派、发货修订、收货、补发及其凭证均走正式接口；不直接插入订单状态或账户余额。
- 私有交付：`shared/private-files/acceptance-access.json`、`acceptance-manifest.json`，权限600；本地对应 `.env.server-acceptance-access.json` 与 `.env.server-acceptance-manifest.json`。文件仅用于交付和验证，不是应用运行时账号配置。
- 数据核验发现并修复两个入口问题：补发缺口已经发完后不再出现在差异待办；停用门店不能获取新增订货目录，历史订单模板查询仍保留。新增5项单元测试；后端232项、小程序151项测试通过，公网77项账号/范围/状态/金额/边界/图片检查通过。
- API 发布为 `20261012-acceptance-todos`，后台复用既有构建；`current` 与共享 RELEASE 已切换。发布前另备份 `database-20261012T103735Z.dump` 与附件。旧镜像和 release 保留，不执行逆向迁移。补齐现有代码支持的 `STORE_FINANCE` 角色，未执行新数据库迁移。
- 服务器仍为production配置，管理员身份模拟工作台未开启；通过独立角色账号验收。未执行微信上传发布、真机签收或实际银行交易，接口验证不等于全部页面或所有并发边界验收。
- 场景、账号映射、单据索引、初始金额及操作顺序见 `server-scenario-acceptance.md`。使用测试账号推进流程后，基线状态和金额会变化。

### 2026-10-12 同步本地测试账号及关联目录

- 用户确认同步账号和关联测试资料，包含将线上 `admin` 密码改为本地相同密码。同步前备份：`backups/database-20261012T083158Z.dump` 及对应附件备份；原管理员凭据留存于 `shared/admin.before-local-account-sync.json`，权限 600。
- 使用 `scripts/sync-server-test-accounts.mjs` 从本地只读事务导出白名单账号，再以单个服务器事务追加资料。该脚本为一次性导入，重复导入遇到已有目录会报错并回滚，不覆盖已有目录；不能用本地全库恢复代替此操作。
- 同步账号：`admin`、`store1`、`store2`、`supplier1`、`supplier2`、`buyer`、`fin`。复制密码哈希，不导出或打印明文密码；管理员保留线上用户 ID，更新角色和公司范围，撤销旧会话。其他线上账号保持不变。
- `store1` 绑定“测试门店｜储值流程”，`store2` 绑定“测试门店｜挂账流程”；各绑定一个本地对应模板。`supplier1` 绑定“测试供应商｜公司账期·自配送”，`supplier2` 绑定“测试供应商｜储值·自配送”。采购和公司财务为公司范围。
- 追加 2 家门店、4 家关联供应商、2 个模板、54 个商品及关联分类、单位换算、供应商启停和价格版本。复用服务器同名单位，不复制本地商品附件引用。供应商与商品的关联按本地配置保留。
- 不复制本地下货单、订单、充值、销账或历史财务余额；新账户余额、冻结金额、挂账占用及累计挂账为零，只保留配置的挂账额度。储值测试前须由财务执行线上真实充值流程。
- 核验七个账号状态、密码哈希、角色及范围与本地一致；两家门店各有 54 个配置商品（实际可订目录仍会过滤停用商品和不可供货的商品），供应商关联分别为 6、54 个商品。公网 readiness 正常。未取得本地明文密码，因此此次为数据库配置核验，不宣称已用七个密码逐一完成公网登录或完整下单回归。
- 私有导出位于 `shared/local-test-account-bundle.json`（权限 600），不得提交到 Git。原 `shared/admin.json` 和本地 `.env.deploy-access.json` 保存的是旧部署密码，已不能用于登录或 smoke；后续凭据应使用本地现用管理员密码。小程序需退出旧会话后重新登录。

### 2026-10-12 小程序补发交互同步

- 逐文件校验 API、React admin 源码及数据库目录与当前服务器 release 一致，本次无需构建新服务镜像、重启或迁移，不修改业务数据。
- 最新小程序源码同步至 `current/apps/miniprogram`，同步前留档于 `backups/mini-before-20261012-wording/miniprogram`。门店入口统一为“要求补发”，包含当前本地的发货数量提示及补发入口修复。
- 本地后端构建、单元测试及后台生产构建通过，小程序检查与 151 项页面测试通过；公网 HTTPS readiness 返回正常、数据库可达。
- 该同步仅为服务器源码留档，不等于微信小程序上传发布。开发工具需要重新编译；已发布版本需要另行上传并按微信流程发布。
- 小程序 `app.js` 的 API 地址已切换为 `https://pr.moshuo.fun/api/v1`，请求及附件下载统一使用此配置，无页面或缓存地址覆盖。微信真机需在小程序后台配置 `https://pr.moshuo.fun` 为 request、uploadFile、downloadFile 合法域名；本地数据库账号不自动同步到服务器。

### 2026-10-12 配置后台域名

- `pr.moshuo.fun` DNS A 记录解析到 `8.138.19.56`；签发独立 Let's Encrypt 证书 `/etc/letsencrypt/live/pr.moshuo.fun/`，Certbot 自动续期已启用。
- 在 `/opt/fin-hub/infra/nginx/fin-hub.conf` 增加仅匹配 `pr.moshuo.fun` 的 HTTP 跳转和 HTTPS 反向代理；转发目标为宿主机网关 `172.17.0.1:8080`。原 `moshuo.fun`、`fin.moshuo.fun` 配置保持不变。
- 由于 Nginx 配置以单文件 bind mount，更新配置后仅重建了既有 `docker-nginx-1` 容器以重新挂载文件；Procurex API、admin、数据库未重启，均保持健康。
- 验证：`nginx -t` 通过，HTTP 返回 301，HTTPS 管理端返回 200，证书主机名正确。API readiness 可通过 `/api/v1/health/ready` 核验。

### 2026-10-12 添加下单流程测试样本

- 导入前备份数据库与私有附件：`/opt/procurex/backups/database-20261012T014349Z.dump` 和对应 `-files.tar.gz`。
- 没有覆盖/合并本地整库；只在服务器追加隔离前缀 `PXSERVERFLOW` 的样本：1 家门店、2 家供应商、1 个商品、1 个订货模板及 4 个按角色隔离的测试账号。门店模板仅含该商品，两个供应商均可供货，可用于验证门店下单及采购改派/供应商拆单。
- 未预建下货单或供应商订单，便于从空白流程开始测试。门店目录 API 已验证仅返回模板内该商品及两家供应商；四个账号线上登录通过。
- 账号和初始密码保存在服务器 `/opt/procurex/shared/pxserverflow-test-access.json`（权限 `600`），密码通过协作会话交付；不要提交到 Git。
- 记录该样本不代表完整履约/财务验收；实际下单测试产生的订单会保留在服务器数据库中。

### 2026-10-12 发货修订与商品分类规则发布

- 发布标签 `20261012-0715-shipment-revisions`，来源为本地当前工作区（包含未提交修改）；发布到独立 release 目录，未导入本地测试业务数据。
- 发布前完成服务器数据库及私有附件备份：`backups/database-20261011T231102Z.dump` 与 `backups/database-20261011T231102Z-files.tar.gz`。数据库备份 SHA-256：`e2c35cd7a23fcbe411b03fce053c82db62b60befb9294f15a7df67b03b771470`。
- 应用了3条未执行的增量迁移：多门店用户范围、发货修订历史（既有发货行回填为版本1）、商品末级分类约束。迁移前只读核验没有商品挂在仍含子分类的分类节点；迁移后 Prisma 报告 71 条迁移全部完成。
- API 与 React admin 镜像构建并部署；API readiness、PostgreSQL 健康检查通过。Smoke 验证 SPA 路由、匿名 API 401、管理员登录、目录读取、退出通过。
- 外网入口 `http://8.138.19.56:8080` 的后台及 API readiness 均返回200；原 fin-hub 的80端口仍返回200，未重建其容器。`current` 与共享 RELEASE 已指向本版本。
- 未上传或发布微信小程序；小程序仍按既有本地/微信发布配置运行。OSS 仍未启用，附件使用服务器私有本地存储。HTTP、异地备份、恢复演练和真机验收仍未完成，不代表正式生产验收。
- 回退目录与镜像保留 `20261010-1244-template-transfer`。数据库迁移为增量式，不执行自动逆向迁移；若回退应用需先核实旧版与已迁移数据库兼容性。

### 2026-10-10 验收修复发布

- 发布标签 `20261010-215955-acceptance`，包含当前工作区未提交的供应商商品权限、小程序及收货锁定修复；未执行 Git 提交。
- 上一版本 `20261010-1244-template-transfer` 的镜像和目录保留，发布前共享配置副本位于 `shared/compose.env.before-20261010-215955-acceptance`。
- 升级前数据库及附件备份：`backups/database-20261010T135942Z.dump`、`backups/database-20261010T135942Z-files.tar.gz`。这是同机在线备份，不代表一致性快照或异地恢复演练。
- 本地后端及 React 生产构建、210/210 单元测试通过；此前当前业务代码已完成 739/739 集成测试、109/109 小程序页面测试和原生储值/少收/退回/补货验证，详见 `regression-2026-10-10.md`。
- Linux API/admin 镜像构建成功，68 条迁移无待执行项；未初始化、重置或导入本地测试数据，不修改账号密码和存储配置。
- API、数据库健康；只读 smoke 验证后台路由、匿名 401、管理员登录、目录读取和退出通过。发布指针及共享 RELEASE 配置均切到新版。
- 本机访问公网 readiness 返回 200 且数据库可达，`/templates` 返回 200；fin-hub 的 80 端口仍返回 200，既有容器未重建。
- 入口仍为 `http://8.138.19.56:8080`。本次未执行微信小程序上传发布，未完成服务器完整业务回归或真机验收。HTTP、OSS、异地备份等既有验收缺口仍保留。

### 2026-10-09 更新

- 发布标签 `20261009-0923-review`，使用当前工作区源码（包含尚未提交的修改），保留上一版本 `20261008-196b9f7` 镜像和目录。
- 发布前已执行数据库及私有附件备份；不修改服务器凭据，不导入本地测试数据。
- 本地 React 生产构建通过；新版 Linux API、admin 镜像构建成功。
- 数据库已应用供应商配送联系号码、发货配送方式快照两条新增迁移，共67条迁移。
- API、PostgreSQL 健康检查通过；`current` 和共享 RELEASE 配置均已切换到新版。
- 新版镜像内只读 smoke 通过：SPA主要路由、数据库 readiness、匿名401、管理员登录、目录读取和退出。
- 从本机访问 `http://8.138.19.56:8080/api/v1/health/ready` 返回200，公网入口可达；fin-hub 的80端口仍返回200且容器未重启。
- 没有执行微信小程序上传发布；没有将定向 smoke 等同于完整业务、浏览器视觉或真机验收。完整回归缺口见 `requirements-0923-execution.md`。

- 发布标签 `20261008-196b9f7`：基于提交 `196b9f7` 加本次部署配置；本次配置尚未提交。`current` 已指向此版本。
- 本地后端构建、React 构建、188/188 单元测试通过；Linux 镜像内 Prisma 生成和后端构建通过。
- 65 条迁移全部成功；只初始化 `admin` 和角色，不导入本地演示业务。随机密码保存在服务器 `shared/admin.json` 和本地 `.env.deploy-access.json`，权限 600，均不提交。
- API、数据库健康检查通过；React 静态页面及 `/products`、`/templates`、`/stores`、`/suppliers` 路由返回正确 SPA 页面。
- 真实管理员登录、目录读取、退出及未登录 401 拦截通过；切换本地私有存储后重新运行 smoke 通过。
- 真实 16×16 PNG 商品图片上传、完成校验、认证下载、匿名 401 拦截通过；验证对象和数据库记录已清理。
- OSS 返回 `403 UserDisable`，没有标记为可用。待修复身份后再次验证；当前已有本地对象不能通过仅修改环境变量完成 OSS 数据迁移。
- `/etc/cron.d/procurex-db-backup` 已配置每天服务器时间 03:15 执行；手动数据库/附件备份已生成。异地副本和实际恢复演练仍未完成。
- SSH 隧道已启动，本机 `http://127.0.0.1:4180` 可访问服务器后台，不是本地 Vite。
- fin-hub 容器未重启，原入口仍返回 200。
- 浏览器截图验证受本机沙箱限制，Chrome 启动 SIGABRT，未取得截图；没有用接口验证冒充浏览器视觉验收。


### 本地线上数据副本测试（2026-11-11）

- 通过SSH只读导出当前生产逻辑数据库及附件，恢复到本地独立容器 `procurex-production-copy`，数据库端口仅绑定 `127.0.0.1:55449`，独立卷 `procurex_production_copy_data`。不建立生产数据库直连或写回链路。
- 副本含34家门店、93个商品、0张供应商订单、0条文件记录；清除副本57条线上会话。仅在副本应用当前本地现结字段迁移；生产未迁移。
- 启动命令 `node scripts/start-production-copy.mjs`，后台 `http://127.0.0.1:4175`，API `http://127.0.0.1:3115/api/v1`。运行时固定本地数据库、附件目录和API代理，关闭周期出账及身份模拟，不启动worker，不加载生产OSS配置。
- 数据备份及附件在Git忽略目录 `var/private-files/production-copy/`，权限受限；本地生成的上传也写入其中的 `private-files`。此副本不随线上自动同步，测试产生的数据不回传。
- 已验证健康检查、管理员登录、价格/商品/订单/报表接口及浏览器分类导航和调价记录侧栏。日志 `/private/tmp/procurex-production-copy.log`、`/private/tmp/production-copy-smoke.log`。登录使用导入时的原账号密码，副本未修改业务密码。
