# 自动任务与工时台账

更新：2026-12-19 21:29:23；时区Asia/Shanghai。范围：全部本地已记录任务的当前快照。

执行时段为开始至暂停/结束的自然经过时间，包含等待，不能自动作为结算工时。命令耗时可能包含在执行时段内，不得相加。文件修改、行数和提交间隔不用于推断有效工时。只有人工核对后的确认分钟进入结算列。

| 任务 | 名称 | 状态 | 执行时段合计（分钟） | 命令运行（分钟） | 确认结算（分钟） |
|---|---|---|---:|---:|---:|
| ORDER-1219-DOC | 订单与账单需求分类和实施跟踪 | 已结束 | 1.82 | 0.01 | 待核对 |
| ORDER-1219-UI | 订单列表与账单界面缺陷优化 | 已暂停 | 4.12 | 0.51 | 待核对 |
| ORDER-1219-AUTO | 采购确认自动合并同日订单 | 已暂停 | 3.19 | 0.11 | 待核对 |
| ORDER-1219-MINI | 小程序账单入口和紧凑明细 | 已暂停 | 0.33 | 0.16 | 待核对 |
| ORDER-1219-PDF | 账单直接下载PDF | 已暂停 | 4.18 | 1.30 | 待核对 |
| ORDER-1219-VERIFY | 合单与账单回归验收 | 已暂停 | 6.98 | 2.69 | 待核对 |

## ORDER-1219-DOC 订单与账单需求分类和实施跟踪

方案：归档全部验收结果和独立台账，保留原历史工时快照，记录未提交未发布状态

确认人：未确认；确认说明：无

修改文件：docs/planning/2026-12-01-index.md、docs/planning/2026-12-19-order-and-statement-optimization.md、docs/2026-11-27-changelog.md、docs/planning/2026-12-19-order-and-statement-changes.md

关联提交：尚无关联提交

- 2026-12-19 21:08:43 至 2026-12-19 21:09:49，1.09分钟
- 2026-12-19 21:26:22 至 2026-12-19 21:26:44，0.37分钟
- 2026-12-19 21:29:01 至 2026-12-19 21:29:23，0.37分钟

## ORDER-1219-UI 订单列表与账单界面缺陷优化

方案：补齐收货差异详情门店供应商和发货时间，统一突出重点信息

确认人：未确认；确认说明：无

修改文件：apps/admin/src/components/OrderEvidence.tsx、apps/admin/src/components/OrderProducts.tsx、apps/admin/src/pages/PurchaseWorkspace.tsx、docs/planning/2026-12-19-order-and-statement-optimization.md、apps/admin/src/components/StatementDocument.css、apps/admin/src/components/StatementDocument.tsx、apps/api/src/periodic-statements/periodic-statements.service.ts、apps/admin/src/pages/Discrepancies.tsx、apps/api/src/discrepancies/discrepancies.service.ts、scripts/check-1210-billing-admin.mjs、tests/integration/periodic-statements-http.test.ts

关联提交：尚无关联提交

- 2026-12-19 21:09:49 至 2026-12-19 21:13:15，3.43分钟
- 2026-12-19 21:21:36 至 2026-12-19 21:22:17，0.69分钟

## ORDER-1219-AUTO 采购确认自动合并同日订单

方案：复用已验证合并事务和门店资金锁，兼容检查失败保留原单，返回唯一新单并保留来源审计

确认人：未确认；确认说明：无

修改文件：apps/api/src/purchase-requests/purchase-requests.service.ts、apps/api/src/supplier-orders/auto-merge-orders.ts、apps/api/src/supplier-orders/merge-orders.ts

关联提交：尚无关联提交

- 2026-12-19 21:13:15 至 2026-12-19 21:16:27，3.19分钟

## ORDER-1219-MINI 小程序账单入口和紧凑明细

方案：入口不依赖待办数量、只读角色默认全部、发货收货元数据显示和横向表格

确认人：未确认；确认说明：无

修改文件：apps/miniprogram/components/statement-inbox/index.js、apps/miniprogram/components/statement-inbox/index.wxml、apps/miniprogram/pages/statement-confirmations/index.js、apps/miniprogram/pages/statement-confirmations/index.wxml、apps/miniprogram/pages/statement-confirmations/index.wxss

关联提交：尚无关联提交

- 2026-12-19 21:16:27 至 2026-12-19 21:16:47，0.33分钟

## ORDER-1219-PDF 账单直接下载PDF

方案：修复带内嵌图片的导出错误并验证长账单分页

确认人：未确认；确认说明：无

修改文件：apps/admin/package-lock.json、apps/admin/package.json、tests/integration/1207-workflows-http.test.ts、apps/admin/src/components/StatementCopies.tsx、apps/admin/src/lib/ledgerExport.ts、apps/admin/src/lib/pdfExport.ts、scripts/check-1210-billing-admin.mjs

关联提交：尚无关联提交

- 2026-12-19 21:16:47 至 2026-12-19 21:18:40，1.89分钟
- 2026-12-19 21:26:44 至 2026-12-19 21:29:01，2.28分钟

## ORDER-1219-VERIFY 合单与账单回归验收

方案：全量单测、四结算方式自动合单并发资金、原生编译和32订单长账单PDF

确认人：未确认；确认说明：无

修改文件：tests/integration/1207-workflows-http.test.ts、tests/integration/supplier-prepayment-http.test.ts、apps/admin/src/components/StatementCopies.tsx、scripts/check-1210-billing-admin.mjs、apps/api/src/purchase-requests/purchase-requests.service.ts、scripts/test-statement-confirmations.mjs、tests/integration/batch-delivery.test.ts、scripts/check-1219-order-products.mjs、apps/admin/src/lib/pdfExport.ts

关联提交：尚无关联提交

- 2026-12-19 21:18:41 至 2026-12-19 21:21:36，2.92分钟
- 2026-12-19 21:22:17 至 2026-12-19 21:26:21，4.07分钟

确认结算合计：0分钟。未确认任务不纳入。

本地原始日志位于Git公共目录的procurex-worklog/events.jsonl；摘要链可检测意外更改，但本地文件并非第三方不可篡改审计。原始日志不进入Git，分享时需核对任务归属并保留JSON快照。
