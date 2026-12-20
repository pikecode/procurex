# 历史需求评估与改动记录核对总表

核对日期：2026-12-19。任务：DOC-CHANGE-REVIEW-1219。来源为当前仓库文档、归档、统一修改记录、部署记录及关联 Git 历史。本次只整理文档，不修改应用代码、原业务规则、历史估时或生产数据；不提交、不推送、不部署。

## 核对结论与范围

用户每批改动的依据分散在业务设计、product/changes、planning、archive/ui-iterations、开发日志与统一修改记录中。此前只搜索近期 planning 导致遗漏，不能把“未搜到”当成用户没有记录，也不能把先前列出的12月清单当全历史总表。

本次先清点版本管理中的 **132 个文档文件：118 个 Markdown、12 个 JSON、1 个 Excel、1 个 Word**。清点全部目录及日期章节，重点核对业务变更正文中的范围、分类、估时、修订与发布依据；技术架构、数据库、测试模板等作为关联资料，不宣称逐行重新审计源码或重新执行历史全部验收。长开发日志按日期章节、相关事项和提交索引检索，不将其当已标准化的逐项预算表。附录逐文件列出清点范围，避免以“全量review”笼统代替实际覆盖。

日期采用正文实际批次；文件名日期、正文更新时间、Git入库时间、实施时间和上线时间分别看待。文档于12月1日统一日期前缀，11月10日正文可能在11月27日才随代码入库，不能据Git日期否定先前评估，也不能把文件名前缀当实际开工日期。

## 11月19日之前的业务变更与评估

以下“性质”是核对归纳；具体以原文分类和业务确认记录为依据。没有单列数值预算的写明现状，不补造时间，也不将“需求改造”全部改称合同外可另收费的新需求。

| 核对编号 | 正文批次日期 | 工作内容 | 性质 | 实际范围 | 工时及去重说明 | 主依据 |
|---|---|---|---|---|---|---|
| R01 | 9月23日／24日 | 初始全量需求与工时 | 初始项目基线 | 设计、开发、测试和上线的全项目预算，不作为后续新增需求批次 | 95人天（按7小时/天）；范围变化待重估 | [2026-09-23-estimation](2026-09-23-estimation.md) |
| R02 | 9月评审及10月9日补充 | 需求复核、结算周期和配送凭证 | 规则确认／原需求补齐 | 供应商结算来源、模板按门店覆盖周期、配送快照、充值销账凭证与权限 | 未找到独立增量数值估算 | [2026-09-23-requirements-execution](2026-09-23-requirements-execution.md) |
| R03 | 10月10日 | 角色与门店数据范围 | 角色扩展／权限改造 | 跟单、区域财务、区域经理、门店财务等工作台和范围；原有角色不可重复算新增 | 按实施阶段和验收记录，无独立总工时 | [2026-10-10-role-scope-upgrade-plan](2026-10-10-role-scope-upgrade-plan.md) |
| R04 | 10月10日 | 模板草稿与界面调整 | 缺陷修复＋交互优化 | 草稿不回显、账期误显示、双入口、门店分组布局；不是整套模板功能重建 | 无独立数值估算 | [2026-10-10-template-ui-optimization-plan](../design/ui/2026-10-10-template-ui-optimization-plan.md) |
| R05 | 10月11日—14日 | 下货单、正式订单及采购工作区 | 业务对象调整／体验补齐 | 区分原始下货记录与供应商履约信息，采购按商品调整，补金额与结果展示 | 无独立数值估算 | [2026-10-11-store-request-supplier-order-plan](../design/business/2026-10-11-store-request-supplier-order-plan.md) |
| R06 | 10月11日—12日 | 小程序角色、门店布局与视觉 | 交互优化／局部缺陷 | 空态、起订量提示、购物车、我的页、统一色彩和状态；不按全部新增功能统计 | 有改造清单，无独立数值估算 | [2026-10-12-miniprogram-visual-design](../design/ui/2026-10-12-miniprogram-visual-design.md) |
| R07 | 10月13日 | 采购统计日期与订单查询 | 查询补齐／交互调整 | 采购统计增加日期口径、订单与商品信息及筛选 | 无独立数值估算 | [2026-10-12-purchaser-todo-interaction](../design/ui/2026-10-12-purchaser-todo-interaction.md) |
| R08 | 10月15日—16日 | 资金不足下货、门店修改及采购确认 | 业务规则变更 | 不足仍可提交，采购首次确认前修改；足额供应商整组生成，资金不足组继续待办 | 无独立数值估算 | [2026-10-16-purchase-request-finance-review](../product/2026-10-16-purchase-request-finance-review.md) |
| R09 | 10月16日—17日 | 分批履约、整单确认和异常协商 | 能力扩展／规则迭代 | 正常分批区别于异常补发，非数量异常、供应商回复图片、双方结单；包含原有能力复用 | 无独立数值估算 | [2026-10-12-shipment-quantity-and-replenishment-design](../design/business/2026-10-12-shipment-quantity-and-replenishment-design.md) |
| R10 | 10月18日 | 采购撤回及退回门店重提 | 追加能力／规则调整 | 确认后未履约撤回、释放占用、保留取消来源，退回门店修改后重提 | 无独立数值估算 | [2026-10-21-procurement-withdrawal-and-returns](../product/2026-10-21-procurement-withdrawal-and-returns.md) |
| R11 | 10月21日 | 区域厨政经理与动态分组授权 | 明确角色及授权扩展 | 新增区域厨政经理；直接门店与分组并集、动态授权、门店切换；余额展示同时优化 | 无独立数值估算 | [2026-10-21-store-balances-and-group-authorization](../product/2026-10-21-store-balances-and-group-authorization.md) |
| R12 | 10月21日 | 非首选供应商价格提示 | 新增提示能力 | 下货使用非首选供应商时保留提示；不改变价格或放开改价权限 | 无独立数值估算 | [2026-10-21-non-default-supplier-price-notice](../product/2026-10-21-non-default-supplier-price-notice.md) |
| R13 | 10月22日—28日 | 报表总览与正式账期确认链 | 新能力＋原报表改造 | 生成／完成／在途口径、共用报表、自动冻结出账、逐级确认、总经理角色；不能把原有报表全算新增 | 有实施与验收计划，无独立数值总工时 | [2026-10-22-miniprogram-reporting-and-periodic-settlement-plan](../design/business/2026-10-22-miniprogram-reporting-and-periodic-settlement-plan.md) |
| R14 | 10月24日 | 供应商销售单打印 | 新增输出能力 | 后台销售单打印、批次／整单、A4与连续纸，采用专用授权投影 | 无独立数值估算 | [2026-10-24-supplier-order-printing](../design/ui/2026-10-24-supplier-order-printing.md) |
| R15 | 10月24日—25日 | 公告发布、阅读及签收 | 新增业务模块＋编辑优化 | 角色和门店／供应商定向发布、定时、置顶、撤回、阅读与签收；次日富文本及全选为迭代 | 无独立数值估算 | [2026-10-25-announcement-plan](../design/business/2026-10-25-announcement-plan.md) |
| R16 | 10月24日 | 供应商接受实收异议即可结单 | 业务规则变更 | 满足条件时接受实收直接结单，取消原门店再次确认；不是新建全部异常系统 | 无独立数值估算 | [2026-09-24-requirements](../product/2026-09-24-requirements.md) |
| R17 | 10月27日 | 供应商直结统计金额 | Bug／口径修正 | 直结采用正确应收价侧、运费及日期口径，不是重新新增整套报表 | 无独立数值估算 | [2026-10-22-miniprogram-reporting-and-periodic-settlement-plan](../design/business/2026-10-22-miniprogram-reporting-and-periodic-settlement-plan.md) |
| R18 | 10月28日→11月10日 | 现结先付款后发货 | 同一新增需求的前后评估 | 10月28日初评；11月10日改为供应商先确认金额和运费、采购凭证付款再放行 | 11月10日：开发11.5–17人日＋测试修复发布5–8人日＝16.5–25人日 | [2026-11-10-supplier-cash-payment-design](../design/business/2026-11-10-supplier-cash-payment-design.md) |
| R19 | 11月11日 | 统一价格矩阵与采购确认锁价 | 新功能＋业务规则调整 | 参考价、供货价、模板售价独立批量预览发布，确认取价后锁价；随后分类、紧凑布局为优化 | 与现结合并评估20–30人日，不能再加前一行16.5–25人日 | [2026-11-11-pricing-cash-implementation-plan](2026-11-11-pricing-cash-implementation-plan.md) |
| R20 | 11月12日／14日 | 现结部署、主链复验及开关开启 | 发布／验收／配置 | 12日代码部署但开关关闭，14日开启新单规则；不是两次新需求 | 无新增独立预算，不倒推实际耗时 | [2026-11-27-changelog](../2026-11-27-changelog.md) |

## 11月19日之后的延续与新增

| 核对编号 | 正文批次日期 | 工作内容 | 性质 | 实际范围 | 工时及去重说明 | 主依据 |
|---|---|---|---|---|---|---|
| R21 | 11月25日—27日 | 正常损耗及缺货结束 | 新增数量口径＋范围简化 | 从商品级采购分流大方案改为正常损耗、缺货结束、基础统计；旧大方案保留历史 | 历史31–45人日→2–3人日→16小时目标；简化后8小时目标，不可相加 | [2026-11-25-receipt-loss-assessment](../product/changes/2026-11-25-receipt-loss-assessment.md) |
| R22 | 11月28日批次（正文11月29日） | 1128全量变更分类 | Bug／新需求／补齐／优化 | 资料和供货价审核、混合收货、待办、首选保护、商品详情、批量模板及分类、凭证展示等 | 当前主文档16小时目标；旧副本66.5小时已归档 | [2026-11-28-procurement-assessment](../product/changes/2026-11-28-procurement-assessment.md) |
| R23 | 11月29日—30日 | 资料、订单及收货反馈 | Bug＋新增能力＋交互优化 | 资料地址和联系人、供货价预览、门店筛选、账号历史、异常退回重收；原文N编号包含优化，不能全当新增 | 原文逐项分类，无另一套全量数值预算 | [2026-11-29-to-30-feedback](../product/changes/2026-11-29-to-30-feedback.md) |
| R24 | 11月30日 | 免费超发、整单缺货退款与撤回批次 | 规则变更／新增能力 | 免费超发封顶、从未发货整单缺货关闭及按收款方退款、未收批次撤回；保留正常履约与历史事实 | 见反馈文档分节，不重复叠加1128预算 | [2026-11-29-to-30-feedback](../product/changes/2026-11-29-to-30-feedback.md) |
| R25 | 11月30日／12月1日 | 数量输入、模板白屏、测试订单清理、文档整理 | Bug／运维／文档维护 | 前导零校验、旧资源与表单白屏分别修复；清测试订单和目录整理不是新增业务模块 | 不作为业务新需求估算 | [2026-11-27-changelog](../2026-11-27-changelog.md) |
| R26 | 12月2日→12月8日 | 完成订单人工结算改价 | 新需求及后续扩围 | 先评估较窄结算价入口，后扩供货价、余额挂账、冻结账单差额及多角色展示 | 12月2日基础10.5–15小时；覆盖已出账全量3–4人日替代基础，不相加 | [2026-12-02-completed-order-settlement-price-assessment](../design/business/2026-12-02-completed-order-settlement-price-assessment.md) |
| R27 | 12月8日（1207批次） | 采购系统综合迭代 | 规则变更／新需求／优化 | 付费超发、人工改价、账期投影与导出、售卖时间、角色及站内待办；微信订阅延后 | 116–178小时全量估算；含旧评估扩展，不与12月2日重复相加 | [2026-12-08-procurement-iteration-implementation](2026-12-08-procurement-iteration-implementation.md) |
| R28 | 12月9日 | 记住账号的设备免密授权 | 新增体验能力／方案演进 | 从保存用户名且需密码，改为用户勾选授权后历史账号免密；不保存明文密码 | 有自然执行时段17分24秒，不等于人日或结算工时；不重复计1207旧登录范围 | [2026-12-09-remembered-account-login](../design/business/2026-12-09-remembered-account-login.md) |
| R29 | 12月10日 | 新版账期审批、付款及现结核量 | 新业务流程＋新核量能力＋原需求补齐 | 采购发起→经理→供应商→请款→财务→付款；在途不能请款，同人可发起审核；现结付款前核量 | 24–40小时；其中新需求15–24小时、其余问题补齐优化验证 | [2026-12-10-billing-review-and-implementation-plan](2026-12-10-billing-review-and-implementation-plan.md) |
| R30 | 12月10日 | 自动任务与工时追踪 | 新增协作工具 | 任务、方案、文件变化、命令及提交观察，人工确认结算；不是采购系统订单功能 | 启用前不倒推；执行时段与命令耗时不得相加 | [2026-12-10-automatic-worklog](../operations/2026-12-10-automatic-worklog.md) |
| R31 | 12月17日（1212批次） | 合单新单、采购收货审核及查询导出 | 1项Bug／6项新需求／8项优化 | 新增合单新单与采购审核等；管理员兼采购经理改价入口属于Bug，不是重新开发改价 | 38小时全量；新需求24.5小时、Bug1小时、优化9小时、共用3.5小时 | [2026-12-17-1212-assessment](2026-12-17-1212-assessment.md) |
| R32 | 12月19日第一组 | 商品详情、发货核对及模板配置 | 功能补齐／优化／既有规则核对 | 独立商品详情页、少发确认、模板待处理角标、批量设置及首选强调 | 5.5–9.5小时，已有能力不重新全算新增 | [2026-12-19-product-detail-and-supply-optimization](2026-12-19-product-detail-and-supply-optimization.md) |
| R33 | 12月19日商品入口补充 | 购物车、门店改单和采购调整详情入口 | 增量补齐／体验优化 | 复用独立详情页，返回保留草稿，切换身份清旧资料 | 1.75–2.5小时增量，独立详情页本体不重复计入 | [2026-12-19-product-detail-entries](2026-12-19-product-detail-entries.md) |
| R34 | 12月19日订单账单组 | 自动合单与直接PDF下载 | 3项Bug／2项新需求／5项优化 | 自动合单替换手动触发；直接下载PDF替换仅打印另存体验；其余为信息展示与跨端补齐 | 22小时全量：Bug4、新需求11、优化4、共用3 | [2026-12-19-order-and-statement-optimization](2026-12-19-order-and-statement-optimization.md) |

## 需要保留的版本关系与记录差异

1. **初始Excel与Markdown不同步**：Markdown保留95人天的旧全量估算并注明待重估；Excel总览为72人天／AI辅助144小时，而Excel开发明细小计57.5人天与其总览开发47.5人天也不一致。两者不可当同一可靠预算相互印证，不能按固定AI系数证明实际只需144小时。本次未覆盖修改原始文件。
2. **现结是同一条需求线**：10月28日初评→11月10日16.5–25人日详细评估→11月11日与价格管理合并为20–30人日。11月12日部署和14日开启开关是交付事件，不能重复按新需求计费。
3. **1125存在范围简化**：历史31–45人日、2–3人日、16小时与最新8小时目标保留在同一文档；最新简化范围明确不含原先大审批方案的全部能力。不能把不同范围的预算相加，也不能把目标时间当实际验收耗时。
4. **1128存在归档副本**：archive/copies中的66.5小时版本明确说明已归档；当前product/changes主文档是16小时目标预算，Bug及回归3小时、新需求及补齐10小时、交互优化1.75小时、共用1.25小时。旧附录、阶段计划文件只是重定向，不是独立需求。16小时本身注明并非已经验证的可靠交付承诺。
5. **N编号不必然代表全新模块**：1129反馈的N编号包含筛选、复制、字段和已有接口补齐；1128“新需求小计”也包含原需求补齐。保留原标签并区分复用与增量，不将所有N条目机械累加为新增开发。
6. **人工改价扩围**：12月2日10.5–15小时基础方案不含全部出账差额；全量3–4人日是替代预算，12月8日又纳入更广泛采购迭代。12月17日改价入口修复是Bug，不是人工改价功能第二次新增。
7. **审批与合单有明确后续变更**：10月账期旧确认链由12月新版流程演进；12月17日Markdown和Word确认单选择供应商手动合单，12月19日再改为采购确认后自动合单。Word保留当时确认事实，不抹除历史，也不将整套合单功能再计一次。
8. **登录、商品详情及PDF连续演进**：历史账号保存用户名→用户勾选设备免密授权；早期商品详情→独立页面→购物车/改单入口；原报表导出→审批账单导出→直接PDF下载。每次只识别本轮增量，不能把老功能已做部分重复算全新开发。
9. **历史“待开发／未发布”不能直接当当前状态**：11月现结验收文档和12月登录设计保留阶段状态；须结合后续统一修改及部署记录。最新API/后台为20261219-order-billing，小程序1.10.0仅开发版上传，未正式发布。没有把历史方案文档全部改写为最新状态。
10. **站内待办与微信订阅分开**：站内待办已多轮交付；微信订阅真实发送此前明确延后、保持关闭，不声称已经全部交付。
11. **不能混淆打印的授权侧**：10月供应商销售单打印采用专项字段和价格授权；通用订单弹窗与账单副本按各自接口权限裁剪。汇总说明不能替代各输出路径的具体规则。
12. **本机项目档案是旧快照**：核对了仓库修改记录引用的Obsidian项目档案，它仍保留1125两人日目标及旧路径。它是当时登记资料，不作为最新范围、工时或发布状态，且本次不修改仓库外档案。

## 交叉核对的Git与发布证据

| 业务批次 | 关联提交例证 | 核对意义 |
|---|---|---|
| 初始工时文档 | e5b132c（9月24日首次入库）；59831c8（12月1日统一文件名前缀） | 正文编写日与入库／重命名不同 |
| 角色与订单交互 | fd8e268、8d191fc（10月11日） | 早期确实有增量实现及设计记录 |
| 资金确认与异常履约 | c799d2b（10月16日）、05a6cba（10月17日）、2b1a5aa（10月21日） | 对应资金、分批异常与门店分组授权 |
| 报表、打印与公告 | 10564cc（10月22日）、85d700f（10月24日）、9c76b23（10月25日）、0bca314（10月28日） | 新能力和口径修复不混为同一类别 |
| 价格管理 | e85cbd7（11月11日） | 多次界面迭代可合并在一个代码提交，不能伪造一项一提交 |
| 正常损耗与归档 | b9fbb46（11月27日） | 11月10日、1125等评估随代码入库，不以入库日代替业务提出日 |
| 1130新增与Bug | 776a8dd、31fa668、df6c84d、e66588f | 分别为免费超发、整单缺货退款、未收批次撤回、数量校验修复 |
| 后续规划与迭代 | efb6bd0、251b4a6、1942952、0c5d570、84770ff、418b095 | 对应12月改价评估、综合迭代、审批核量、合单审核及最终发布记录 |

Git表为关联例证，不是独立工时证据。没有按commit间隔、文件行数或文件修改时间倒推开发耗时，也没有据文档单独承认已结算费用。

## 查阅入口

- 原始需求参考：[原始需求备份](../archive/copies/2026-09-24-requirements-backup.md)；[持续修订需求规格](../product/2026-09-24-requirements.md)。持续修订稿包含后续补充，不能不看版本就当原合同基线。
- 变更与当前交付：[统一修改记录](../2026-11-27-changelog.md)；[服务器部署记录](../operations/2026-10-10-server-deployment.md)。
- 旧计划与总结：[历史归档索引](../archive/2026-12-01-index.md)；[旧路径映射](../metadata/2026-12-01-path-map.json)。
- 计时与人工核对：[自动工时说明](../operations/2026-12-10-automatic-worklog.md)；[当日台账](worklogs/2026-12-19-worklog.md)。估时不是执行经过时间；经过时间不是自动认可的有效结算分钟；确认前不汇总成已结算工时。

## 本次计时核对说明

长时阅读阶段因没有文件变化触发了5分钟自动暂停，首次总表写入附近的未归类观察事件保留供人工核对。随后以相同任务编号恢复整理及文档验证。未根据阅读文件数、行数或修改时间补造工时，未认定可结算分钟。

## 附录：本次清点的132个版本管理文档

以下为新增本核对表之前的版本管理清单。清点不等于每份技术、测试模板都重新逐行验收。分类与范围正文重点核对，归档长日志按日期条目检索，其他附件和技术资料作关联证据。

| 文件 | 本次用途 |
|---|---|
| [docs/2026-11-27-changelog.md](../2026-11-27-changelog.md) | 需求、设计、改动、分类或范围关联核对 |
| [docs/2026-12-01-index.md](../2026-12-01-index.md) | 目录、旧路径及重定向关联 |
| [docs/archive/2026-12-01-index.md](../archive/2026-12-01-index.md) | 目录、旧路径及重定向关联 |
| [docs/archive/copies/2026-09-24-requirements-backup.md](../archive/copies/2026-09-24-requirements-backup.md) | 历史基线／副本及去重关系 |
| [docs/archive/copies/2026-11-29-procurement-1128-appendix-redirect.md](../archive/copies/2026-11-29-procurement-1128-appendix-redirect.md) | 历史基线／副本及去重关系 |
| [docs/archive/copies/2026-11-29-procurement-1128-assessment-copy.md](../archive/copies/2026-11-29-procurement-1128-assessment-copy.md) | 历史基线／副本及去重关系 |
| [docs/archive/copies/2026-11-29-procurement-1128-phase-plan-redirect.md](../archive/copies/2026-11-29-procurement-1128-phase-plan-redirect.md) | 历史基线／副本及去重关系 |
| [docs/archive/development/2026-09-24-development-log.md](../archive/development/2026-09-24-development-log.md) | 日期章节及改动条目索引检索 |
| [docs/archive/development/2026-09-24-progress.md](../archive/development/2026-09-24-progress.md) | 日期章节及改动条目索引检索 |
| [docs/archive/development/2026-09-27-continuation.md](../archive/development/2026-09-27-continuation.md) | 日期章节及改动条目索引检索 |
| [docs/archive/development/2026-10-03-delivery-review.md](../archive/development/2026-10-03-delivery-review.md) | 日期章节及改动条目索引检索 |
| [docs/archive/development/2026-10-06-react-admin-migration.md](../archive/development/2026-10-06-react-admin-migration.md) | 日期章节及改动条目索引检索 |
| [docs/archive/development/2026-10-07-react-admin-handoff.md](../archive/development/2026-10-07-react-admin-handoff.md) | 日期章节及改动条目索引检索 |
| [docs/archive/reports/2026-09-24-customer-value-report.md](../archive/reports/2026-09-24-customer-value-report.md) | 需求、设计、改动、分类或范围关联核对 |
| [docs/archive/ui-iterations/2026-10-10-template-settlement-summary.md](../archive/ui-iterations/2026-10-10-template-settlement-summary.md) | 需求、设计、改动、分类或范围关联核对 |
| [docs/archive/ui-iterations/2026-10-10-template-ui-optimization-summary.md](../archive/ui-iterations/2026-10-10-template-ui-optimization-summary.md) | 需求、设计、改动、分类或范围关联核对 |
| [docs/archive/ui-iterations/2026-10-11-miniprogram-role-ux-summary.md](../archive/ui-iterations/2026-10-11-miniprogram-role-ux-summary.md) | 需求、设计、改动、分类或范围关联核对 |
| [docs/archive/ui-iterations/2026-10-11-store-mine-layout-summary.md](../archive/ui-iterations/2026-10-11-store-mine-layout-summary.md) | 需求、设计、改动、分类或范围关联核对 |
| [docs/archive/ui-iterations/2026-10-11-store-page-ux-summary.md](../archive/ui-iterations/2026-10-11-store-page-ux-summary.md) | 需求、设计、改动、分类或范围关联核对 |
| [docs/design/2026-09-24-design-review-index.md](../design/2026-09-24-design-review-index.md) | 目录、旧路径及重定向关联 |
| [docs/design/2026-12-01-index.md](../design/2026-12-01-index.md) | 目录、旧路径及重定向关联 |
| [docs/design/business/2026-10-11-store-request-supplier-order-plan.md](../design/business/2026-10-11-store-request-supplier-order-plan.md) | 需求、设计、改动、分类或范围关联核对 |
| [docs/design/business/2026-10-12-shipment-quantity-and-replenishment-design.md](../design/business/2026-10-12-shipment-quantity-and-replenishment-design.md) | 需求、设计、改动、分类或范围关联核对 |
| [docs/design/business/2026-10-22-miniprogram-reporting-and-periodic-settlement-plan.md](../design/business/2026-10-22-miniprogram-reporting-and-periodic-settlement-plan.md) | 需求、设计、改动、分类或范围关联核对 |
| [docs/design/business/2026-10-25-announcement-plan.md](../design/business/2026-10-25-announcement-plan.md) | 需求、设计、改动、分类或范围关联核对 |
| [docs/design/business/2026-11-10-supplier-cash-payment-design.md](../design/business/2026-11-10-supplier-cash-payment-design.md) | 需求、设计、改动、分类或范围关联核对 |
| [docs/design/business/2026-11-11-unified-price-management-design.md](../design/business/2026-11-11-unified-price-management-design.md) | 需求、设计、改动、分类或范围关联核对 |
| [docs/design/business/2026-12-02-completed-order-settlement-price-assessment.md](../design/business/2026-12-02-completed-order-settlement-price-assessment.md) | 需求、设计、改动、分类或范围关联核对 |
| [docs/design/business/2026-12-09-remembered-account-login.md](../design/business/2026-12-09-remembered-account-login.md) | 需求、设计、改动、分类或范围关联核对 |
| [docs/design/technical/2026-09-24-api-design.md](../design/technical/2026-09-24-api-design.md) | 技术基线关联；未重新审计全部实现 |
| [docs/design/technical/2026-09-24-architecture-design.md](../design/technical/2026-09-24-architecture-design.md) | 技术基线关联；未重新审计全部实现 |
| [docs/design/technical/2026-09-24-database-design.md](../design/technical/2026-09-24-database-design.md) | 技术基线关联；未重新审计全部实现 |
| [docs/design/ui/2026-09-24-page-interaction-design.md](../design/ui/2026-09-24-page-interaction-design.md) | 需求、设计、改动、分类或范围关联核对 |
| [docs/design/ui/2026-10-10-miniprogram-product-design.md](../design/ui/2026-10-10-miniprogram-product-design.md) | 需求、设计、改动、分类或范围关联核对 |
| [docs/design/ui/2026-10-10-template-settlement-plan.md](../design/ui/2026-10-10-template-settlement-plan.md) | 需求、设计、改动、分类或范围关联核对 |
| [docs/design/ui/2026-10-10-template-ui-optimization-plan.md](../design/ui/2026-10-10-template-ui-optimization-plan.md) | 需求、设计、改动、分类或范围关联核对 |
| [docs/design/ui/2026-10-11-miniprogram-role-ux-plan.md](../design/ui/2026-10-11-miniprogram-role-ux-plan.md) | 需求、设计、改动、分类或范围关联核对 |
| [docs/design/ui/2026-10-11-store-mine-layout-plan.md](../design/ui/2026-10-11-store-mine-layout-plan.md) | 需求、设计、改动、分类或范围关联核对 |
| [docs/design/ui/2026-10-11-store-page-ux-plan.md](../design/ui/2026-10-11-store-page-ux-plan.md) | 需求、设计、改动、分类或范围关联核对 |
| [docs/design/ui/2026-10-12-miniprogram-visual-design.md](../design/ui/2026-10-12-miniprogram-visual-design.md) | 需求、设计、改动、分类或范围关联核对 |
| [docs/design/ui/2026-10-12-purchaser-todo-interaction.md](../design/ui/2026-10-12-purchaser-todo-interaction.md) | 需求、设计、改动、分类或范围关联核对 |
| [docs/design/ui/2026-10-24-supplier-order-printing.md](../design/ui/2026-10-24-supplier-order-printing.md) | 需求、设计、改动、分类或范围关联核对 |
| [docs/metadata/2026-12-01-path-map.json](../metadata/2026-12-01-path-map.json) | 目录、旧路径及重定向关联 |
| [docs/operations/2026-10-05-command-recovery-runbook.md](../operations/2026-10-05-command-recovery-runbook.md) | 发布、版本和交付边界关联 |
| [docs/operations/2026-10-10-server-deployment.md](../operations/2026-10-10-server-deployment.md) | 发布、版本和交付边界关联 |
| [docs/operations/2026-11-28-version-management.md](../operations/2026-11-28-version-management.md) | 发布、版本和交付边界关联 |
| [docs/operations/2026-12-01-index.md](../operations/2026-12-01-index.md) | 发布、版本和交付边界关联 |
| [docs/operations/2026-12-10-automatic-worklog.md](../operations/2026-12-10-automatic-worklog.md) | 发布、版本和交付边界关联 |
| [docs/operations/incidents/2026-10-24-server-security-incident.md](../operations/incidents/2026-10-24-server-security-incident.md) | 目录关联；安全事件不算本次业务新增 |
| [docs/planning/2026-09-23-estimation.md](2026-09-23-estimation.md) | 需求、设计、改动、分类或范围关联核对 |
| [docs/planning/2026-09-23-requirements-execution.md](2026-09-23-requirements-execution.md) | 需求、设计、改动、分类或范围关联核对 |
| [docs/planning/2026-09-23-requirements-review.md](2026-09-23-requirements-review.md) | 需求、设计、改动、分类或范围关联核对 |
| [docs/planning/2026-09-24-development-plan.md](2026-09-24-development-plan.md) | 需求、设计、改动、分类或范围关联核对 |
| [docs/planning/2026-09-24-estimation.xlsx](2026-09-24-estimation.xlsx) | 已读取表格总览及开发小计，识别旧估算差异 |
| [docs/planning/2026-09-30-requirements-surface-audit.md](2026-09-30-requirements-surface-audit.md) | 需求、设计、改动、分类或范围关联核对 |
| [docs/planning/2026-10-07-completion-standard.md](2026-10-07-completion-standard.md) | 需求、设计、改动、分类或范围关联核对 |
| [docs/planning/2026-10-07-delivery-closure.md](2026-10-07-delivery-closure.md) | 需求、设计、改动、分类或范围关联核对 |
| [docs/planning/2026-10-07-requirement-delivery-map.md](2026-10-07-requirement-delivery-map.md) | 需求、设计、改动、分类或范围关联核对 |
| [docs/planning/2026-10-10-role-scope-upgrade-plan.md](2026-10-10-role-scope-upgrade-plan.md) | 需求、设计、改动、分类或范围关联核对 |
| [docs/planning/2026-10-28-supplier-cash-payment-release-plan.md](2026-10-28-supplier-cash-payment-release-plan.md) | 需求、设计、改动、分类或范围关联核对 |
| [docs/planning/2026-11-11-pricing-cash-implementation-plan.md](2026-11-11-pricing-cash-implementation-plan.md) | 需求、设计、改动、分类或范围关联核对 |
| [docs/planning/2026-12-01-index.md](2026-12-01-index.md) | 目录、旧路径及重定向关联 |
| [docs/planning/2026-12-08-procurement-iteration-implementation.md](2026-12-08-procurement-iteration-implementation.md) | 需求、设计、改动、分类或范围关联核对 |
| [docs/planning/2026-12-10-billing-review-and-implementation-plan.md](2026-12-10-billing-review-and-implementation-plan.md) | 需求、设计、改动、分类或范围关联核对 |
| [docs/planning/2026-12-17-1212-assessment.md](2026-12-17-1212-assessment.md) | 需求、设计、改动、分类或范围关联核对 |
| [docs/planning/2026-12-17-1212-changes.md](2026-12-17-1212-changes.md) | 需求、设计、改动、分类或范围关联核对 |
| [docs/planning/2026-12-17-1212-product-confirmation.md](2026-12-17-1212-product-confirmation.md) | 需求、设计、改动、分类或范围关联核对 |
| [docs/planning/2026-12-17-1212-产品需求确认单.docx](2026-12-17-1212-产品需求确认单.docx) | 已读取产品确认项，核对手动合单历史 |
| [docs/planning/2026-12-19-order-and-statement-changes.md](2026-12-19-order-and-statement-changes.md) | 需求、设计、改动、分类或范围关联核对 |
| [docs/planning/2026-12-19-order-and-statement-optimization.md](2026-12-19-order-and-statement-optimization.md) | 需求、设计、改动、分类或范围关联核对 |
| [docs/planning/2026-12-19-order-billing-release-summary.md](2026-12-19-order-billing-release-summary.md) | 需求、设计、改动、分类或范围关联核对 |
| [docs/planning/2026-12-19-product-detail-and-supply-optimization.md](2026-12-19-product-detail-and-supply-optimization.md) | 需求、设计、改动、分类或范围关联核对 |
| [docs/planning/2026-12-19-product-detail-entries.md](2026-12-19-product-detail-entries.md) | 需求、设计、改动、分类或范围关联核对 |
| [docs/planning/worklogs/2026-12-10-worklog.json](worklogs/2026-12-10-worklog.json) | 任务／计时与提交关联；不据此批准结算 |
| [docs/planning/worklogs/2026-12-10-worklog.md](worklogs/2026-12-10-worklog.md) | 任务／计时与提交关联；不据此批准结算 |
| [docs/planning/worklogs/2026-12-11-worklog.json](worklogs/2026-12-11-worklog.json) | 任务／计时与提交关联；不据此批准结算 |
| [docs/planning/worklogs/2026-12-11-worklog.md](worklogs/2026-12-11-worklog.md) | 任务／计时与提交关联；不据此批准结算 |
| [docs/planning/worklogs/2026-12-17-worklog.json](worklogs/2026-12-17-worklog.json) | 任务／计时与提交关联；不据此批准结算 |
| [docs/planning/worklogs/2026-12-17-worklog.md](worklogs/2026-12-17-worklog.md) | 任务／计时与提交关联；不据此批准结算 |
| [docs/planning/worklogs/2026-12-19-order-optimization-worklog.json](worklogs/2026-12-19-order-optimization-worklog.json) | 任务／计时与提交关联；不据此批准结算 |
| [docs/planning/worklogs/2026-12-19-order-optimization-worklog.md](worklogs/2026-12-19-order-optimization-worklog.md) | 任务／计时与提交关联；不据此批准结算 |
| [docs/planning/worklogs/2026-12-19-worklog.json](worklogs/2026-12-19-worklog.json) | 任务／计时与提交关联；不据此批准结算 |
| [docs/planning/worklogs/2026-12-19-worklog.md](worklogs/2026-12-19-worklog.md) | 任务／计时与提交关联；不据此批准结算 |
| [docs/product/2026-09-24-requirements.md](../product/2026-09-24-requirements.md) | 需求、设计、改动、分类或范围关联核对 |
| [docs/product/2026-10-10-template-current-spec.md](../product/2026-10-10-template-current-spec.md) | 需求、设计、改动、分类或范围关联核对 |
| [docs/product/2026-10-16-purchase-request-finance-review.md](../product/2026-10-16-purchase-request-finance-review.md) | 需求、设计、改动、分类或范围关联核对 |
| [docs/product/2026-10-21-non-default-supplier-price-notice.md](../product/2026-10-21-non-default-supplier-price-notice.md) | 需求、设计、改动、分类或范围关联核对 |
| [docs/product/2026-10-21-procurement-withdrawal-and-returns.md](../product/2026-10-21-procurement-withdrawal-and-returns.md) | 需求、设计、改动、分类或范围关联核对 |
| [docs/product/2026-10-21-store-balances-and-group-authorization.md](../product/2026-10-21-store-balances-and-group-authorization.md) | 需求、设计、改动、分类或范围关联核对 |
| [docs/product/2026-12-01-index.md](../product/2026-12-01-index.md) | 目录、旧路径及重定向关联 |
| [docs/product/changes/2026-10-21-order-flow-refinements.md](../product/changes/2026-10-21-order-flow-refinements.md) | 需求、设计、改动、分类或范围关联核对 |
| [docs/product/changes/2026-11-25-receipt-loss-assessment.md](../product/changes/2026-11-25-receipt-loss-assessment.md) | 需求、设计、改动、分类或范围关联核对 |
| [docs/product/changes/2026-11-28-procurement-assessment.md](../product/changes/2026-11-28-procurement-assessment.md) | 需求、设计、改动、分类或范围关联核对 |
| [docs/product/changes/2026-11-29-to-30-feedback.md](../product/changes/2026-11-29-to-30-feedback.md) | 需求、设计、改动、分类或范围关联核对 |
| [docs/testing/2026-12-01-index.md](../testing/2026-12-01-index.md) | 验收与证据关联清点；未重新执行历史测试 |
| [docs/testing/acceptance/2026-09-27-acceptance-dashboard.md](../testing/acceptance/2026-09-27-acceptance-dashboard.md) | 验收与证据关联清点；未重新执行历史测试 |
| [docs/testing/acceptance/2026-09-27-billing-acceptance-seed.md](../testing/acceptance/2026-09-27-billing-acceptance-seed.md) | 验收与证据关联清点；未重新执行历史测试 |
| [docs/testing/acceptance/2026-09-27-main-flow-acceptance.md](../testing/acceptance/2026-09-27-main-flow-acceptance.md) | 验收与证据关联清点；未重新执行历史测试 |
| [docs/testing/acceptance/2026-10-05-privacy-legacy-acceptance.md](../testing/acceptance/2026-10-05-privacy-legacy-acceptance.md) | 验收与证据关联清点；未重新执行历史测试 |
| [docs/testing/acceptance/2026-10-07-finance-acceptance-matrix.md](../testing/acceptance/2026-10-07-finance-acceptance-matrix.md) | 验收与证据关联清点；未重新执行历史测试 |
| [docs/testing/acceptance/2026-10-07-formal-workspace-acceptance.md](../testing/acceptance/2026-10-07-formal-workspace-acceptance.md) | 验收与证据关联清点；未重新执行历史测试 |
| [docs/testing/acceptance/2026-10-07-local-native-visual-acceptance.md](../testing/acceptance/2026-10-07-local-native-visual-acceptance.md) | 验收与证据关联清点；未重新执行历史测试 |
| [docs/testing/acceptance/2026-10-07-local-operations-acceptance.md](../testing/acceptance/2026-10-07-local-operations-acceptance.md) | 验收与证据关联清点；未重新执行历史测试 |
| [docs/testing/acceptance/2026-10-07-master-data-audit-acceptance.md](../testing/acceptance/2026-10-07-master-data-audit-acceptance.md) | 验收与证据关联清点；未重新执行历史测试 |
| [docs/testing/acceptance/2026-10-10-account-management-acceptance.md](../testing/acceptance/2026-10-10-account-management-acceptance.md) | 验收与证据关联清点；未重新执行历史测试 |
| [docs/testing/acceptance/2026-10-10-local-business-acceptance.md](../testing/acceptance/2026-10-10-local-business-acceptance.md) | 验收与证据关联清点；未重新执行历史测试 |
| [docs/testing/acceptance/2026-10-10-miniprogram-five-role-regression.md](../testing/acceptance/2026-10-10-miniprogram-five-role-regression.md) | 验收与证据关联清点；未重新执行历史测试 |
| [docs/testing/acceptance/2026-10-10-miniprogram-server-test.md](../testing/acceptance/2026-10-10-miniprogram-server-test.md) | 验收与证据关联清点；未重新执行历史测试 |
| [docs/testing/acceptance/2026-10-11-admin-test-workbench.md](../testing/acceptance/2026-10-11-admin-test-workbench.md) | 验收与证据关联清点；未重新执行历史测试 |
| [docs/testing/acceptance/2026-10-12-online-acceptance-workbench.md](../testing/acceptance/2026-10-12-online-acceptance-workbench.md) | 验收与证据关联清点；未重新执行历史测试 |
| [docs/testing/acceptance/2026-10-12-server-scenario-acceptance.md](../testing/acceptance/2026-10-12-server-scenario-acceptance.md) | 验收与证据关联清点；未重新执行历史测试 |
| [docs/testing/acceptance/2026-10-14-numbered-local-test-data.md](../testing/acceptance/2026-10-14-numbered-local-test-data.md) | 验收与证据关联清点；未重新执行历史测试 |
| [docs/testing/acceptance/2026-11-11-supplier-cash-payment-acceptance.md](../testing/acceptance/2026-11-11-supplier-cash-payment-acceptance.md) | 验收与证据关联清点；未重新执行历史测试 |
| [docs/testing/acceptance/2026-11-27-normal-loss-acceptance.md](../testing/acceptance/2026-11-27-normal-loss-acceptance.md) | 验收与证据关联清点；未重新执行历史测试 |
| [docs/testing/acceptance/2026-12-08-procurement-iteration-acceptance.md](../testing/acceptance/2026-12-08-procurement-iteration-acceptance.md) | 验收与证据关联清点；未重新执行历史测试 |
| [docs/testing/milestone-4/2026-09-27-m4-exit-checklist.md](../testing/milestone-4/2026-09-27-m4-exit-checklist.md) | 验收与证据关联清点；未重新执行历史测试 |
| [docs/testing/milestone-4/2026-09-27-m4-manual-acceptance.md](../testing/milestone-4/2026-09-27-m4-manual-acceptance.md) | 验收与证据关联清点；未重新执行历史测试 |
| [docs/testing/milestone-6/2026-09-28-m6-external-evidence-templates.md](../testing/milestone-6/2026-09-28-m6-external-evidence-templates.md) | 验收与证据关联清点；未重新执行历史测试 |
| [docs/testing/milestone-6/2026-09-28-m6-production-readiness.md](../testing/milestone-6/2026-09-28-m6-production-readiness.md) | 验收与证据关联清点；未重新执行历史测试 |
| [docs/testing/milestone-6/2026-09-29-m6-customer-evidence-request.md](../testing/milestone-6/2026-09-29-m6-customer-evidence-request.md) | 验收与证据关联清点；未重新执行历史测试 |
| [docs/testing/milestone-6/2026-09-29-m6-local-evidence-handoff.md](../testing/milestone-6/2026-09-29-m6-local-evidence-handoff.md) | 验收与证据关联清点；未重新执行历史测试 |
| [docs/testing/milestone-6/2026-09-29-m6-production-runtime-guide.md](../testing/milestone-6/2026-09-29-m6-production-runtime-guide.md) | 验收与证据关联清点；未重新执行历史测试 |
| [docs/testing/milestone-6/2026-09-29-m6-storage-policy-guide.md](../testing/milestone-6/2026-09-29-m6-storage-policy-guide.md) | 验收与证据关联清点；未重新执行历史测试 |
| [docs/testing/milestone-6/2026-09-29-m6-wechat-device-evidence-guide.md](../testing/milestone-6/2026-09-29-m6-wechat-device-evidence-guide.md) | 验收与证据关联清点；未重新执行历史测试 |
| [docs/testing/milestone-6/evidence-templates/2026-09-28-customer-pilot-run.json](../testing/milestone-6/evidence-templates/2026-09-28-customer-pilot-run.json) | 验收与证据关联清点；未重新执行历史测试 |
| [docs/testing/milestone-6/evidence-templates/2026-09-28-production-initialization-signoff.json](../testing/milestone-6/evidence-templates/2026-09-28-production-initialization-signoff.json) | 验收与证据关联清点；未重新执行历史测试 |
| [docs/testing/milestone-6/evidence-templates/2026-09-28-production-recovery-drill.json](../testing/milestone-6/evidence-templates/2026-09-28-production-recovery-drill.json) | 验收与证据关联清点；未重新执行历史测试 |
| [docs/testing/milestone-6/evidence-templates/2026-09-28-production-storage-policy.json](../testing/milestone-6/evidence-templates/2026-09-28-production-storage-policy.json) | 验收与证据关联清点；未重新执行历史测试 |
| [docs/testing/milestone-6/evidence-templates/2026-09-28-wechat-device-manifest.json](../testing/milestone-6/evidence-templates/2026-09-28-wechat-device-manifest.json) | 验收与证据关联清点；未重新执行历史测试 |
| [docs/testing/milestone-6/evidence-templates/2026-09-29-production-runtime.json](../testing/milestone-6/evidence-templates/2026-09-29-production-runtime.json) | 验收与证据关联清点；未重新执行历史测试 |
| [docs/testing/regressions/2026-10-10-miniprogram.md](../testing/regressions/2026-10-10-miniprogram.md) | 验收与证据关联清点；未重新执行历史测试 |
| [docs/testing/regressions/2026-10-11-roles-and-admin.md](../testing/regressions/2026-10-11-roles-and-admin.md) | 验收与证据关联清点；未重新执行历史测试 |
