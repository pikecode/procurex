# ProcureX 项目文档

本目录按用途组织需求、设计、计划、验收、运维与历史资料。查当前发布先看部署记录，查业务约定先看对应确认变更；历史阶段记录不作为当前待办。

## 常用入口

| 需要了解的内容 | 文档 |
|---|---|
| 最近修改及验证边界 | [修改记录](CHANGELOG.md) |
| 线上版本、部署、备份与回退 | [服务器部署](operations/server-deployment.md) |
| 小程序版本和上传状态 | [版本管理](operations/version-management.md) |
| 1129至1130反馈及验收 | [反馈记录](product/changes/2026-11-29-to-30-feedback.md) |
| 订货模板规则 | [模板规范](product/template-current-spec.md) |
| 业务需求基线 | [需求规格](product/requirements.md) |
| 现结付款设计与验收 | [设计](design/business/supplier-cash-payment-design.md)、[验收记录](testing/acceptance/supplier-cash-payment-acceptance.md) |
| 统一价格维护 | [需求与设计](design/business/unified-price-management-design.md) |

## 分类目录

| 目录 | 内容 |
|---|---|
| [product](product/README.md) | 业务基线、规则、按日期归类的确认变更 |
| [design](design/README.md) | 技术、业务和界面设计 |
| [planning](planning/README.md) | 计划、范围评审、工时估算、交付标准 |
| [testing](testing/README.md) | 专项验收、历史回归、M4/M6阶段材料和证据模板 |
| [operations](operations/README.md) | 部署、版本、恢复手册、安全事件 |
| [archive](archive/README.md) | 历史接续、进度、总结、汇报和副本 |

## 维护规范

- 文件名使用小写英文及短横线；按日期追溯的变更、事件采用 `YYYY-MM-DD-topic.md`，附件与对应文档放在一起。
- 根目录只保留本索引和 `CHANGELOG.md`，新增资料放入相应分类，并更新分类索引。
- 同一需求使用一份主文档；补充内容优先合入主文档，不再新增“最终版”“副本”或多份互相冲突的估算。确需保留的旧稿放入 `archive`。
- 写明范围与状态，区分计划、实现、验证、部署，以及小程序开发版/体验版/提审/正式发布。不因整理目录而更新历史验收日期或结论。
- 仓库内部链接使用相对路径。迁移路径对应关系保存在 [路径映射](metadata/path-map.json)；改动路径时同步更新脚本、页面帮助和生成器。
- `var/`历史证据、`apps/web/m6-local-evidence-package.json` 和M6交付包说明保留当时的路径、版本与哈希；它们是历史快照，不按当前目录重算历史证据。
- 提交前运行 `npm run docs:check`。可选的 `var` 证据和本机文件不属于仓库文档链接检查范围。
