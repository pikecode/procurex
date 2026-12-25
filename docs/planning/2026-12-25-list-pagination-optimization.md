# 2026-12-25 高频大列表服务端分页与字段瘦身实施及汇报

日期：2026-12-25 · 关联任务：`OPT-LIST-PAGINATION`、`OPT-LIST-PAGINATION-RELEASE` · 发布编号：`20261225-list-pagination`。

## 1. 背景与优化目标

在 12-22 排查全公司采购账号（775 张订单、656 张下货单）加载问题时，确认订单与下货单列表接口存在全量拉取与附带完整图文凭证（`orderEvidence`）的问题，未压缩单次序列化响应分别约 1.46 MB 与 0.89 MB，在手机弱网环境下易放大超时与加载失败风险。

本轮优化在不破坏既有接口契约的前提下，完成后端真分页与轻量查询支持、React 管理后台服务端分页接入，以及微信小程序列表与待办请求瘦身。

## 2. 改动内容清单

### 2.1 后端 API（向后兼容）

- 新增通用分页与筛选解析模块 `apps/api/src/common/pagination.ts`：统一校验 `page`、`pageSize`（1~100）、`search`、`from` / `to`（东八区日历日期范围）、`includeEvidence`、`todoOnly` 参数。
- 更新 `GET /supplier-orders`（`apps/api/src/supplier-orders/supplier-orders.controller.ts`、`supplier-orders.service.ts`）与 `GET /purchase-requests`（`apps/api/src/purchase-requests/purchase-requests.controller.ts`、`purchase-requests.service.ts`）：
  - 传入 `page` 或 `pageSize` 时，执行数据库层 `count + skip/take` 真分页，返回 `{ items, total, page, pageSize, hasMore }`，且仅查询当前页记录的 `orderEvidence`；
  - 未传分页参数时保持返回原数组格式，兼容既有业务接口及自动化集成测试；
  - 传入 `includeEvidence=false` 时跳过列表级 `shipment` 凭证查询；
  - 传入 `todoOnly=true` 时在服务端过滤待采购收货审核/待付款订单或待处理请购申请。

### 2.2 React 管理后台

- 新增分页 Hook `apps/admin/src/lib/usePagedRows.ts`，并扩展通用列表组件 `apps/admin/src/components/ListPage.tsx` 支持 `server` 服务端分页模式（防抖检索、日期范围、下拉筛选、页码与每页条数切换）。
- `apps/admin/src/pages/SupplierOrders.tsx`（含「采购收货审核」视图）与 `apps/admin/src/pages/PurchaseWorkspace.tsx` 接入服务端分页（默认每页 20 条）。

### 2.3 微信小程序

- `apps/miniprogram/pages/purchaser/index.js`：待办任务改用 `/supplier-orders?todoOnly=true&includeEvidence=false`，避免拉取全量历史订单；下货单列表附加 `includeEvidence=false`。
- `apps/miniprogram/components/order-center/index.js`、`apps/miniprogram/pages/supplier/index.js`、`apps/miniprogram/pages/store/index.js`：列表请求统一附加 `includeEvidence=false`，详情页仍按需拉取完整图文凭证。
- 同步更新 `scripts/test-miniprogram-pages.mjs` 用例匹配，并新增分页单元测试 `tests/unit/pagination.test.ts`。

## 3. 验证与上线状态

- **本地验证**：
  - `npm run build`（后端编译）：通过
  - `npm run build:admin`（后台类型检查与 Vite 构建）：通过
  - `npm test`（单元测试）：358 / 358 通过（含新增 `pagination.test.ts` 3 项）
  - `npm run mini:test`（小程序逻辑测试）：385 / 385 通过
  - `npm run mini:compile`（微信原生编译）：通过（WCC 35 份、WCSC 39 份）
  - `npm run contract:check`（契约检查）：通过
- **生产部署与小程序上传**：
  - 业务提交 `fce0740`，文档归档提交 `628ea1a`，均已推送至 `main`。
  - 统一发布流水线 `20261225-list-pagination` 执行 `SUCCEEDED`：API 与管理后台切换及生产只读核验通过，异机备份核验 1,619 文件 / 1,472 对象（0 缺失）。完整流水线报告见本地 `var/releases/pipeline/20261225-list-pagination/summary.md`。
  - 小程序 **`1.12.1` 开发版**上传成功（867,255 字节，UTC `2026-12-25T02:08:39.529Z`）；尚未设置体验版、提审或正式发布，真机验收待进行。

## 4. 自动工时与时间记录（仅供汇报核对，未确认结算）

依据 [2026-12-25 自动台账](worklogs/2026-12-25-worklog.md)：

| 任务编号 | 任务名称 | 执行时段（北京时间） | 执行时长（分钟） | 命令耗时（分钟） | 结算状态 |
|---|---|---|---:|---:|---|
| `OPT-LIST-PAGINATION` | 高频大列表服务端分页与字段瘦身 | `2026-12-25 09:57:53` – `10:01:14` | 3.35 | 0.47 | 待人工核对确认 |
| `OPT-LIST-PAGINATION-RELEASE` | 列表分页改造提交部署与小程序上传 | `2026-12-25 10:05:21` – `10:08:50` | 3.49 | 2.88 | 待人工核对确认 |

> 说明：按协作规范，命令耗时与执行时段不可相加；上述记录为自动观测台账，人工确认前不作为已结算工时。
