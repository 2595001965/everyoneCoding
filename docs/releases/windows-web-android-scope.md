# EveryoneCode 本次发布范围：Windows／Web／Android

范围 ID：**windows-web-android-v1**；范围版本：**1.0.0**；决定／生效日期：**2026-10-26（Asia/Shanghai）**。源码当前产品版本：**0.1.0**；此处不声明发布完成，实际发布版本以通过门禁的最终制品／更新清单为准。机器依据为[同名 JSON 清单](windows-web-android-scope.json)，决策依据为用户本轮明确授权及[启动提示词 V2](../coding/启动提示词.md)；技术裁决见[ADR-0002](../architecture/ADR-0002-release-scope.md)。

## 决定与纳入边界

用户没有 iOS／Mac 设备，当前不安排 Apple 环境。暂停 iOS、远程 macOS／Xcode Runner 及仅服务 Apple 的开发、联调、预览、设备运行、构建、签名和验收；保留已有代码、契约、资料及历史证据。恢复必须同时具备用户明确恢复范围的指令和所需授权环境；不会自动恢复，也不反复要求采购／提供 Apple 设备。该决定覆盖原 PRD／任务包“三端同期、不得延后 iOS、每轮只做一项”等冲突限制，其他功能／真实验收／数据保护要求继续有效。

本次完整交付 Windows 桌面客户端、React Web、Flutter Android、共享能力、平台 API、用户门户／运营后台；包括账户与四种登录、模型渠道与两类协议、单／多 Agent、文档／五类记忆／上下文、拖拽设计、源码导入、代码生成／修改、调试／问题记忆、接口、Git／冲突、导出恢复、语义同步、价格／账本／预算、五来源导入、skill 和运维。S2～S4 继续纳入，不在演示闭环或 T045 后停止。

暂停不扩大为所有外部环境缺失。真实邮件／Google／GitHub／微信登录、模型调用、Git、五来源导入与 skill 调用、Android 原生、Windows 安装／更新／失败回退／退出恢复／签名、生产部署和健康检查仍按原需求完整验收。先核对现有安全配置、设备／模拟器和最新有效证据，只提出当前确实缺少的准确输入，并继续独立工作。

## 平台与受保护数据

| 平台／域 | 本次行为 | 必验边界 |
| --- | --- | --- |
| Windows 11 x64 客户端 | 纳入 | 安装后正常入口、全部功能 UI、更新交接、失败回退、退出恢复、签名、数据保护 |
| React Web | 纳入 | 从零／普通源码导入、真实运行与后端、元素备注、局部修改／排查、构建、资料恢复 |
| Flutter Android | 纳入 | 同上，必须真实设备或原生模拟器，不以 Flutter Web／静态图／协议 mock 替代 |
| 平台 API／门户／运营／PostgreSQL | 纳入 | 真实账户、价格／账本、部署、TLS／域名、备份／恢复、发布后访问与健康 |
| 共享契约／执行／认证／取消／unknown／恢复 | 纳入 | 所有非 Apple 消费者照常维护／回归，不因原实现位于 T029／T030 而豁免 |
| iOS／macOS／Xcode／Runner／Apple 签名 | Apple 专属操作暂停 | UI 隐藏或禁用并显示简洁原因；后台拒绝误触发，原结果保持原义 |
| 已有 Apple 项目源码／设计／文档／日志／历史 | 保护并保留可读／导出恢复 | 不触发 Apple 运行、不丢资料、不重放 unknown；T037／T043 及暂停开关回归覆盖 |

## 子项、任务状态与门禁

机器清单按任务、原验收条目、检查／平台和证据建立独立映射。混合任务拆出当前非 Apple／共享子项和 Apple 待恢复子项；这不是把整个 implemented 父任务当通过。T029／T030 的 Apple 专属执行排除本次必过集合，共享逻辑由 T004 和真实非 Apple 消费者继续验。所有任务都须审计，以下映射不是豁免白名单。

任务状态仍仅 **todo／in_progress／implemented／blocked／done**。暂停记录独立保存，不新增 paused／skipped。旧父范围未验完不得直接 done；引用迁移范围后，done 仅表示该引用范围全部验收通过。选择器覆盖 implemented、可解除 blocked 及证据过期的 done，无可执行 todo 不代表完成。

T045 改为 Windows 客户端中 Web／Android 联合验收；T066 改为全部非 Apple 功能完整回归与交付验收。当前门槛要求所有纳入前置子项真实 passed，且证据适用当前源码／制品版本；不机械要求含暂停 Apple 的旧父项全 done。执行 `node tooling/verify-release.mjs s1`／`full`（或 `pnpm verify:release -- s1|full`），`verify:task -- T045|T066` 必须进入实际聚合。严格外验不关闭；任何纳入项 failed／not_run／缺证／过期证据均非零且阻止发布。门禁回归必须证明：Apple 暂停不阻断；任一纳入项失败或未验仍阻断；混合非 Apple 子项不会误排除。

普通任务可复用实现与契约通过能力并继承真实外验欠项；最终发布必须清零当前欠项。证据保存环境、源码／制品版本、命令、退出码、passed／failed／not_run、真实请求／日志／截图及哈希。协议 mock 只证明协议，不冒充登录、邮件、模型、设备或发布成功。

## 重点混合任务的独立验收

| 任务 | 当前完整纳入 | Apple 待恢复／数据边界 |
| --- | --- | --- |
| T024／T026 | Flutter Android 生成／导入、Dart 分析、增量回写／映射／运行计划 | iOS 专属生成／执行／构建暂停；旧源码目录／契约保留 |
| T031～T034 | Web／Android 备注／结构／接口／后端定位 | iOS 原生元素操作暂停；共享 Dart／关系／历史继续验 |
| T035／T036／T038 | 真实模型三节点确认／计划／前后端生成、Web／Android 实际提交／修改 | iOS 执行暂停，不能整条阻断非 Apple 计划 |
| T037／T040／T043 | 全部共享变更／问题记忆／完整资料恢复，含旧 iOS 数据 | 只暂停 Apple 操作，不移除历史资料 |
| T039／T046～T049 | Web／Android 局部／全局排查、TS／共享 Dart 语义同步、接口修改／回归 | iOS 原生运行／构建暂停，共享逻辑不豁免 |
| T050／T051 | 真实多 Agent／Git／模型／预算／冲突与联合验证 | 不调度 Apple 专属任务，保留跨资料一致性 |
| T044 | Windows 安装／签名／正常入口／升级／失败回退／退出恢复 | Apple 专属安装／签名子项暂停 |
| T065 | 平台／门户／数据库／Windows 真实运维、备份恢复、生产健康 | Runner／launchd／Apple 签名／备份恢复专属演练暂停，保留说明 |

## 全任务映射（67 张）

| 任务 | 原责任标题 | 当前处理 | 原范围与证据入口 |
| --- | --- | --- | --- |
| [T000](../coding/tasks/T000.md) | 验证工程基线、三端支持矩阵与外部依赖 | 纳入非 Apple／共享子项；仅明确 Apple 专属部分暂停 | [原报告](../coding/reports/T000.md)／[原卡](../coding/tasks/T000.md) |
| [T001](../coding/tasks/T001.md) | 初始化单仓库、依赖与检查命令 | 全部非 Apple 要求纳入 | [原报告](../coding/reports/T001.md)／[原卡](../coding/tasks/T001.md) |
| [T002](../coding/tasks/T002.md) | 定义核心领域模型与跨进程契约 | 全部非 Apple 要求纳入 | [原报告](../coding/reports/T002.md)／[原卡](../coding/tasks/T002.md) |
| [T003](../coding/tasks/T003.md) | 实现本地持久化、身份隔离与版本迁移 | 全部非 Apple 要求纳入 | [原报告](../coding/reports/T003.md)／[原卡](../coding/tasks/T003.md) |
| [T004](../coding/tasks/T004.md) | 实现后台任务、进程执行与恢复内核 | 全部非 Apple 要求纳入 | [原报告](../coding/reports/T004.md)／[原卡](../coding/tasks/T004.md) |
| [T005](../coding/tasks/T005.md) | 实现 Windows 工作台与受控 IPC | 全部非 Apple 要求纳入 | [原报告](../coding/reports/T005.md)／[原卡](../coding/tasks/T005.md) |
| [T006](../coding/tasks/T006.md) | 实现项目管理与运行环境控制台 | 纳入非 Apple／共享子项；仅明确 Apple 专属部分暂停 | [原报告](../coding/reports/T006.md)／[原卡](../coding/tasks/T006.md) |
| [T007](../coding/tasks/T007.md) | 建立平台 API、账户库与权限基础 | 全部非 Apple 要求纳入 | [原报告](../coding/reports/T007.md)／[原卡](../coding/tasks/T007.md) |
| [T008](../coding/tasks/T008.md) | 实现邮箱注册、验证、登录与恢复 | 全部非 Apple 要求纳入 | [原报告](../coding/reports/T008.md)／[原卡](../coding/tasks/T008.md) |
| [T009](../coding/tasks/T009.md) | 实现 Google 与 GitHub 登录及身份绑定 | 全部非 Apple 要求纳入 | [原报告](../coding/reports/T009.md)／[原卡](../coding/tasks/T009.md) |
| [T010](../coding/tasks/T010.md) | 实现微信登录与绑定 | 全部非 Apple 要求纳入 | [原报告](../coding/reports/T010.md)／[原卡](../coding/tasks/T010.md) |
| [T011](../coding/tasks/T011.md) | 接通桌面登录、本地身份及账户设置 | 全部非 Apple 要求纳入 | [原报告](../coding/reports/T011.md)／[原卡](../coding/tasks/T011.md) |
| [T012](../coding/tasks/T012.md) | 实现 Provider 配置、凭据与模型选择 | 全部非 Apple 要求纳入 | [原报告](../coding/reports/T012.md)／[原卡](../coding/tasks/T012.md) |
| [T013](../coding/tasks/T013.md) | 实现 OpenAI 格式两类端点适配 | 全部非 Apple 要求纳入 | [原报告](../coding/reports/T013.md)／[原卡](../coding/tasks/T013.md) |
| [T014](../coding/tasks/T014.md) | 实现 Anthropic 格式适配 | 全部非 Apple 要求纳入 | [原报告](../coding/reports/T014.md)／[原卡](../coding/tasks/T014.md) |
| [T015](../coding/tasks/T015.md) | 实现用量归一化与实时指标 | 全部非 Apple 要求纳入 | [原报告](../coding/reports/T015.md)／[原卡](../coding/tasks/T015.md) |
| [T016](../coding/tasks/T016.md) | 实现单 Agent 会话与工具执行循环 | 全部非 Apple 要求纳入 | [原报告](../coding/reports/T016.md)／[原卡](../coding/tasks/T016.md) |
| [T017](../coding/tasks/T017.md) | 实现文档中心、版本与确认状态 | 全部非 Apple 要求纳入 | [原报告](../coding/reports/T017.md)／[原卡](../coding/tasks/T017.md) |
| [T018](../coding/tasks/T018.md) | 实现五类记忆、文档关联与管理界面 | 全部非 Apple 要求纳入 | [原报告](../coding/reports/T018.md)／[原卡](../coding/tasks/T018.md) |
| [T019](../coding/tasks/T019.md) | 实现自动长期记忆与冲突处理 | 全部非 Apple 要求纳入 | [原报告](../coding/reports/T019.md)／[原卡](../coding/tasks/T019.md) |
| [T020](../coding/tasks/T020.md) | 实现对象上下文装配与检查器 | 全部非 Apple 要求纳入 | [原报告](../coding/reports/T020.md)／[原卡](../coding/tasks/T020.md) |
| [T021](../coding/tasks/T021.md) | 实现跨端设计模型、组件身份与历史 | 纳入非 Apple／共享子项；仅明确 Apple 专属部分暂停 | [原报告](../coding/reports/T021.md)／[原卡](../coding/tasks/T021.md) |
| [T022](../coding/tasks/T022.md) | 实现拖拽画布、属性与页面导航 | 纳入非 Apple／共享子项；仅明确 Apple 专属部分暂停 | [原报告](../coding/reports/T022.md)／[原卡](../coding/tasks/T022.md) |
| [T023](../coding/tasks/T023.md) | 实现 React Web 工程生成与增量回写 | 全部非 Apple 要求纳入 | [原报告](../coding/reports/T023.md)／[原卡](../coding/tasks/T023.md) |
| [T024](../coding/tasks/T024.md) | 实现 Flutter Android/iOS 工程生成 | 纳入非 Apple／共享子项；仅明确 Apple 专属部分暂停 | [原报告](../coding/reports/T024.md)／[原卡](../coding/tasks/T024.md) |
| [T025](../coding/tasks/T025.md) | 实现 Web 源码导入与项目识别 | 全部非 Apple 要求纳入 | [原报告](../coding/reports/T025.md)／[原卡](../coding/tasks/T025.md) |
| [T026](../coding/tasks/T026.md) | 实现 Flutter 源码导入与 Dart 分析桥 | 纳入非 Apple／共享子项；仅明确 Apple 专属部分暂停 | [原报告](../coding/reports/T026.md)／[原卡](../coding/tasks/T026.md) |
| [T027](../coding/tasks/T027.md) | 实现 Web 预览、DOM 选择与源码映射 | 全部非 Apple 要求纳入 | [原报告](../coding/reports/T027.md)／[原卡](../coding/tasks/T027.md) |
| [T028](../coding/tasks/T028.md) | 实现 Android 设备运行与元素调试 | 全部非 Apple 要求纳入 | [原报告](../coding/reports/T028.md)／[原卡](../coding/tasks/T028.md) |
| [T029](../coding/tasks/T029.md) | 实现远程 macOS 构建执行器 | Apple 专属暂停；共享逻辑按非 Apple 消费者验收 | [原报告](../coding/reports/T029.md)／[原卡](../coding/tasks/T029.md) |
| [T030](../coding/tasks/T030.md) | 实现 iOS 运行预览、元素映射与构建联调 | Apple 专属暂停；共享逻辑按非 Apple 消费者验收 | [原报告](../coding/reports/T030.md)／[原卡](../coding/tasks/T030.md) |
| [T031](../coding/tasks/T031.md) | 实现页面/元素备注与对象关联面板 | 纳入非 Apple／共享子项；仅明确 Apple 专属部分暂停 | [原报告](../coding/reports/T031.md)／[原卡](../coding/tasks/T031.md) |
| [T032](../coding/tasks/T032.md) | 实现分层逻辑结构提取与增量更新 | 纳入非 Apple／共享子项；仅明确 Apple 专属部分暂停 | [原报告](../coding/reports/T032.md)／[原卡](../coding/tasks/T032.md) |
| [T033](../coding/tasks/T033.md) | 实现前后端接口识别与依赖索引 | 纳入非 Apple／共享子项；仅明确 Apple 专属部分暂停 | [原报告](../coding/reports/T033.md)／[原卡](../coding/tasks/T033.md) |
| [T034](../coding/tasks/T034.md) | 实现接口中心与 Ctrl 后端跳转 | 纳入非 Apple／共享子项；仅明确 Apple 专属部分暂停 | [原报告](../coding/reports/T034.md)／[原卡](../coding/tasks/T034.md) |
| [T035](../coding/tasks/T035.md) | 实现需求—界面—技术方案 AI 工作流 | 纳入非 Apple／共享子项；仅明确 Apple 专属部分暂停 | [原报告](../coding/reports/T035.md)／[原卡](../coding/tasks/T035.md) |
| [T036](../coding/tasks/T036.md) | 实现实施计划、任务依赖与项目进度 | 纳入非 Apple／共享子项；仅明确 Apple 专属部分暂停 | [原报告](../coding/reports/T036.md)／[原卡](../coding/tasks/T036.md) |
| [T037](../coding/tasks/T037.md) | 实现变更集应用、快照与跨资料恢复 | 纳入非 Apple／共享子项；仅明确 Apple 专属部分暂停 | [原报告](../coding/reports/T037.md)／[原卡](../coding/tasks/T037.md) |
| [T038](../coding/tasks/T038.md) | 实现功能/页面/元素驱动的前后端生成 | 纳入非 Apple／共享子项；仅明确 Apple 专属部分暂停 | [原报告](../coding/reports/T038.md)／[原卡](../coding/tasks/T038.md) |
| [T039](../coding/tasks/T039.md) | 实现页面/功能/元素 Bug 排查与修复 | 纳入非 Apple／共享子项；仅明确 Apple 专属部分暂停 | [原报告](../coding/reports/T039.md)／[原卡](../coding/tasks/T039.md) |
| [T040](../coding/tasks/T040.md) | 实现重复 Debug 的问题记忆 | 纳入非 Apple／共享子项；仅明确 Apple 专属部分暂停 | [原报告](../coding/reports/T040.md)／[原卡](../coding/tasks/T040.md) |
| [T041](../coding/tasks/T041.md) | 实现 Git 基础可视化操作 | 全部非 Apple 要求纳入 | [原报告](../coding/reports/T041.md)／[原卡](../coding/tasks/T041.md) |
| [T042](../coding/tasks/T042.md) | 实现 Git 冲突解决与基线联动 | 全部非 Apple 要求纳入 | [原报告](../coding/reports/T042.md)／[原卡](../coding/tasks/T042.md) |
| [T043](../coding/tasks/T043.md) | 实现源码/完整资料导出和恢复 | 纳入非 Apple／共享子项；仅明确 Apple 专属部分暂停 | [原报告](../coding/reports/T043.md)／[原卡](../coding/tasks/T043.md) |
| [T044](../coding/tasks/T044.md) | 实现 Windows 打包、更新和可靠性验收 | 纳入非 Apple／共享子项；仅明确 Apple 专属部分暂停 | [原报告](../coding/reports/T044.md)／[原卡](../coding/tasks/T044.md) |
| [T045](../coding/tasks/T045.md) | 执行 Windows 客户端 Web/Android 联合验收与交付清单 | 纳入非 Apple／共享子项；仅明确 Apple 专属部分暂停 | [原报告](../coding/reports/T045.md)／[原卡](../coding/tasks/T045.md) |
| [T046](../coding/tasks/T046.md) | 实现 TypeScript/Dart 语义引用与代码改名 | 纳入非 Apple／共享子项；仅明确 Apple 专属部分暂停 | [原报告](../coding/reports/T046.md)／[原卡](../coding/tasks/T046.md) |
| [T047](../coding/tasks/T047.md) | 实现全局统一改名与跨资料一致性 | 纳入非 Apple／共享子项；仅明确 Apple 专属部分暂停 | [原报告](../coding/reports/T047.md)／[原卡](../coding/tasks/T047.md) |
| [T048](../coding/tasks/T048.md) | 实现指定位置接口增删与接口驱动功能 | 纳入非 Apple／共享子项；仅明确 Apple 专属部分暂停 | [原报告](../coding/reports/T048.md)／[原卡](../coding/tasks/T048.md) |
| [T049](../coding/tasks/T049.md) | 实现项目全局 Bug 排查 | 纳入非 Apple／共享子项；仅明确 Apple 专属部分暂停 | [原报告](../coding/reports/T049.md)／[原卡](../coding/tasks/T049.md) |
| [T050](../coding/tasks/T050.md) | 实现多窗口 Agent 调度与写入隔离 | 纳入非 Apple／共享子项；仅明确 Apple 专属部分暂停 | [原报告](../coding/reports/T050.md)／[原卡](../coding/tasks/T050.md) |
| [T051](../coding/tasks/T051.md) | 实现 Agent 合并、资料冲突与联合验证 | 纳入非 Apple／共享子项；仅明确 Apple 专属部分暂停 | [原报告](../coding/reports/T051.md)／[原卡](../coding/tasks/T051.md) |
| [T052](../coding/tasks/T052.md) | 实现远程模型目录、默认设置与定价管理 | 全部非 Apple 要求纳入 | [原报告](../coding/reports/T052.md)／[原卡](../coding/tasks/T052.md) |
| [T053](../coding/tasks/T053.md) | 实现价格来源、官网回退与费用计算 | 全部非 Apple 要求纳入 | [原报告](../coding/reports/T053.md)／[原卡](../coding/tasks/T053.md) |
| [T054](../coding/tasks/T054.md) | 实现账户余额账本与幂等结算 | 全部非 Apple 要求纳入 | [原报告](../coding/reports/T054.md)／[原卡](../coding/tasks/T054.md) |
| [T055](../coding/tasks/T055.md) | 实现平台模型网关、限流与用量结算 | 全部非 Apple 要求纳入 | [原报告](../coding/reports/T055.md)／[原卡](../coding/tasks/T055.md) |
| [T056](../coding/tasks/T056.md) | 实现服务端用户门户与运营后台 | 全部非 Apple 要求纳入 | [原报告](../coding/reports/T056.md)／[原卡](../coding/tasks/T056.md) |
| [T057](../coding/tasks/T057.md) | 实现统计、预算与跨 Agent 费用面板 | 全部非 Apple 要求纳入 | [原报告](../coding/reports/T057.md)／[原卡](../coding/tasks/T057.md) |
| [T058](../coding/tasks/T058.md) | 实现外部会话与 skill 导入框架 | 全部非 Apple 要求纳入 | [原报告](../coding/reports/T058.md)／[原卡](../coding/tasks/T058.md) |
| [T059](../coding/tasks/T059.md) | 实现 OpenCode 会话与 skill 适配器 | 全部非 Apple 要求纳入 | [原报告](../coding/reports/T059.md)／[原卡](../coding/tasks/T059.md) |
| [T060](../coding/tasks/T060.md) | 实现 Codex 会话与 skill 适配器 | 全部非 Apple 要求纳入 | [原报告](../coding/reports/T060.md)／[原卡](../coding/tasks/T060.md) |
| [T061](../coding/tasks/T061.md) | 实现 Claude Code 会话与 skill 适配器 | 全部非 Apple 要求纳入 | [原报告](../coding/reports/T061.md)／[原卡](../coding/tasks/T061.md) |
| [T062](../coding/tasks/T062.md) | 实现 WorkBuddy 会话与 skill 适配器 | 全部非 Apple 要求纳入 | [原报告](../coding/reports/T062.md)／[原卡](../coding/tasks/T062.md) |
| [T063](../coding/tasks/T063.md) | 实现 DeepSeek Harness 会话与 skill 适配器 | 全部非 Apple 要求纳入 | [原报告](../coding/reports/T063.md)／[原卡](../coding/tasks/T063.md) |
| [T064](../coding/tasks/T064.md) | 实现 skill 兼容检查、启用与调用 | 全部非 Apple 要求纳入 | [原报告](../coding/reports/T064.md)／[原卡](../coding/tasks/T064.md) |
| [T065](../coding/tasks/T065.md) | 编写部署、运维、恢复与环境交接说明 | 纳入非 Apple／共享子项；仅明确 Apple 专属部分暂停 | [原报告](../coding/reports/T065.md)／[原卡](../coding/tasks/T065.md) |
| [T066](../coding/tasks/T066.md) | 执行全部非 Apple 功能回归、需求覆盖与发布验收 | 纳入非 Apple／共享子项；仅明确 Apple 专属部分暂停 | [原报告](../coding/reports/T066.md)／[原卡](../coding/tasks/T066.md) |

## 全需求映射（171 项）

所有编号保留。DESIGN-07／DESIGN-09／IMPORT-11／DEBUG-11 的原 Apple 子句明确暂停；WIN-04／GEN-08 及其他混合要求只分离 Apple 专属操作，非 Apple／共享部分仍完整必验。逐检查项 ID 和实际证据由机器清单保存，下表为责任映射，不表示通过。未编号业务规则及 NFR 同样属于 T066，不能因未列成编号而遗漏。

| 需求 | 原实现责任 | 当前范围 |
| --- | --- | --- |
| WIN-01 | [T001](../coding/tasks/T001.md)、[T005](../coding/tasks/T005.md)、[T044](../coding/tasks/T044.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| WIN-02 | [T006](../coding/tasks/T006.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| WIN-03 | [T005](../coding/tasks/T005.md)、[T006](../coding/tasks/T006.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| WIN-04 | [T004](../coding/tasks/T004.md)、[T006](../coding/tasks/T006.md)、[T029](../coding/tasks/T029.md) | 非 Apple／共享部分完整纳入；按平台映射保留 Apple 待恢复 |
| WIN-05 | [T003](../coding/tasks/T003.md)、[T004](../coding/tasks/T004.md)、[T006](../coding/tasks/T006.md)、[T044](../coding/tasks/T044.md) | 非 Apple／共享部分完整纳入；按平台映射保留 Apple 待恢复 |
| WIN-06 | [T000](../coding/tasks/T000.md)、[T003](../coding/tasks/T003.md)、[T044](../coding/tasks/T044.md)、[T065](../coding/tasks/T065.md) | 非 Apple／共享部分完整纳入；按平台映射保留 Apple 待恢复 |
| AUTH-01 | [T008](../coding/tasks/T008.md)、[T009](../coding/tasks/T009.md)、[T010](../coding/tasks/T010.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| AUTH-02 | [T008](../coding/tasks/T008.md)、[T011](../coding/tasks/T011.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| AUTH-03 | [T007](../coding/tasks/T007.md)、[T008](../coding/tasks/T008.md)、[T009](../coding/tasks/T009.md)、[T010](../coding/tasks/T010.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| AUTH-04 | [T009](../coding/tasks/T009.md)、[T010](../coding/tasks/T010.md)、[T011](../coding/tasks/T011.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| AUTH-05 | [T009](../coding/tasks/T009.md)、[T010](../coding/tasks/T010.md)、[T011](../coding/tasks/T011.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| AUTH-06 | [T007](../coding/tasks/T007.md)、[T011](../coding/tasks/T011.md)、[T056](../coding/tasks/T056.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| DOC-01 | [T035](../coding/tasks/T035.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| DOC-02 | [T017](../coding/tasks/T017.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| DOC-03 | [T017](../coding/tasks/T017.md)、[T035](../coding/tasks/T035.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| DOC-04 | [T035](../coding/tasks/T035.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| DOC-05 | [T036](../coding/tasks/T036.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| DOC-06 | [T017](../coding/tasks/T017.md)、[T035](../coding/tasks/T035.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| DOC-07 | [T017](../coding/tasks/T017.md)、[T035](../coding/tasks/T035.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| DOC-08 | [T017](../coding/tasks/T017.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| DESIGN-01 | [T022](../coding/tasks/T022.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| DESIGN-02 | [T022](../coding/tasks/T022.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| DESIGN-03 | [T021](../coding/tasks/T021.md)、[T022](../coding/tasks/T022.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| DESIGN-04 | [T023](../coding/tasks/T023.md)、[T024](../coding/tasks/T024.md)、[T035](../coding/tasks/T035.md) | 非 Apple／共享部分完整纳入；按平台映射保留 Apple 待恢复 |
| DESIGN-05 | [T022](../coding/tasks/T022.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| DESIGN-06 | [T021](../coding/tasks/T021.md)、[T023](../coding/tasks/T023.md)、[T024](../coding/tasks/T024.md)、[T026](../coding/tasks/T026.md) | 非 Apple／共享部分完整纳入；按平台映射保留 Apple 待恢复 |
| DESIGN-07 | [T000](../coding/tasks/T000.md)、[T021](../coding/tasks/T021.md)、[T024](../coding/tasks/T024.md)、[T026](../coding/tasks/T026.md)、[T028](../coding/tasks/T028.md)、[T030](../coding/tasks/T030.md) | 非 Apple／共享部分完整纳入；按平台映射保留 Apple 待恢复 |
| DESIGN-08 | [T021](../coding/tasks/T021.md)、[T022](../coding/tasks/T022.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| DESIGN-09 | [T000](../coding/tasks/T000.md)、[T021](../coding/tasks/T021.md)、[T022](../coding/tasks/T022.md)、[T023](../coding/tasks/T023.md)、[T024](../coding/tasks/T024.md)、[T028](../coding/tasks/T028.md)、[T030](../coding/tasks/T030.md)、[T045](../coding/tasks/T045.md) | 非 Apple／共享部分完整纳入；按平台映射保留 Apple 待恢复 |
| CTX-01 | [T031](../coding/tasks/T031.md) | 非 Apple／共享部分完整纳入；按平台映射保留 Apple 待恢复 |
| CTX-02 | [T002](../coding/tasks/T002.md)、[T031](../coding/tasks/T031.md) | 非 Apple／共享部分完整纳入；按平台映射保留 Apple 待恢复 |
| CTX-03 | [T020](../coding/tasks/T020.md)、[T038](../coding/tasks/T038.md) | 非 Apple／共享部分完整纳入；按平台映射保留 Apple 待恢复 |
| CTX-04 | [T020](../coding/tasks/T020.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| CTX-05 | [T005](../coding/tasks/T005.md)、[T020](../coding/tasks/T020.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| CTX-06 | [T020](../coding/tasks/T020.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| CTX-07 | [T020](../coding/tasks/T020.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| CTX-08 | [T020](../coding/tasks/T020.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| CTX-09 | [T020](../coding/tasks/T020.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| MEM-01 | [T003](../coding/tasks/T003.md)、[T018](../coding/tasks/T018.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| MEM-02 | [T019](../coding/tasks/T019.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| MEM-03 | [T019](../coding/tasks/T019.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| MEM-04 | [T018](../coding/tasks/T018.md)、[T019](../coding/tasks/T019.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| MEM-05 | [T018](../coding/tasks/T018.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| MEM-06 | [T018](../coding/tasks/T018.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| MEM-07 | [T018](../coding/tasks/T018.md)、[T019](../coding/tasks/T019.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| MEM-08 | [T018](../coding/tasks/T018.md)、[T019](../coding/tasks/T019.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| MEM-09 | [T040](../coding/tasks/T040.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| MEM-10 | [T040](../coding/tasks/T040.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| MEM-11 | [T040](../coding/tasks/T040.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| MEM-12 | [T040](../coding/tasks/T040.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| MEM-13 | [T040](../coding/tasks/T040.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| STRUCT-01 | [T032](../coding/tasks/T032.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| STRUCT-02 | [T032](../coding/tasks/T032.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| STRUCT-03 | [T002](../coding/tasks/T002.md)、[T021](../coding/tasks/T021.md)、[T032](../coding/tasks/T032.md) | 非 Apple／共享部分完整纳入；按平台映射保留 Apple 待恢复 |
| STRUCT-04 | [T032](../coding/tasks/T032.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| STRUCT-05 | [T031](../coding/tasks/T031.md)、[T032](../coding/tasks/T032.md) | 非 Apple／共享部分完整纳入；按平台映射保留 Apple 待恢复 |
| STRUCT-06 | [T032](../coding/tasks/T032.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| GEN-01 | [T023](../coding/tasks/T023.md)、[T024](../coding/tasks/T024.md)、[T035](../coding/tasks/T035.md)、[T038](../coding/tasks/T038.md) | 非 Apple／共享部分完整纳入；按平台映射保留 Apple 待恢复 |
| GEN-02 | [T004](../coding/tasks/T004.md)、[T016](../coding/tasks/T016.md)、[T036](../coding/tasks/T036.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| GEN-03 | [T038](../coding/tasks/T038.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| GEN-04 | [T037](../coding/tasks/T037.md)、[T038](../coding/tasks/T038.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| GEN-05 | [T037](../coding/tasks/T037.md)、[T038](../coding/tasks/T038.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| GEN-06 | [T038](../coding/tasks/T038.md)、[T039](../coding/tasks/T039.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| GEN-07 | [T036](../coding/tasks/T036.md)、[T038](../coding/tasks/T038.md)、[T039](../coding/tasks/T039.md)、[T045](../coding/tasks/T045.md) | 非 Apple／共享部分完整纳入；按平台映射保留 Apple 待恢复 |
| GEN-08 | [T004](../coding/tasks/T004.md)、[T016](../coding/tasks/T016.md)、[T029](../coding/tasks/T029.md)、[T037](../coding/tasks/T037.md) | 非 Apple／共享部分完整纳入；按平台映射保留 Apple 待恢复 |
| GEN-09 | [T038](../coding/tasks/T038.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| IMPORT-01 | [T025](../coding/tasks/T025.md)、[T026](../coding/tasks/T026.md)、[T043](../coding/tasks/T043.md) | 非 Apple／共享部分完整纳入；按平台映射保留 Apple 待恢复 |
| IMPORT-02 | [T025](../coding/tasks/T025.md)、[T026](../coding/tasks/T026.md) | 非 Apple／共享部分完整纳入；按平台映射保留 Apple 待恢复 |
| IMPORT-03 | [T006](../coding/tasks/T006.md)、[T025](../coding/tasks/T025.md)、[T026](../coding/tasks/T026.md) | 非 Apple／共享部分完整纳入；按平台映射保留 Apple 待恢复 |
| IMPORT-04 | [T006](../coding/tasks/T006.md)、[T027](../coding/tasks/T027.md)、[T028](../coding/tasks/T028.md)、[T030](../coding/tasks/T030.md) | 非 Apple／共享部分完整纳入；按平台映射保留 Apple 待恢复 |
| IMPORT-05 | [T027](../coding/tasks/T027.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| IMPORT-06 | [T027](../coding/tasks/T027.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| IMPORT-07 | [T027](../coding/tasks/T027.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| IMPORT-08 | [T023](../coding/tasks/T023.md)、[T027](../coding/tasks/T027.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| IMPORT-09 | [T004](../coding/tasks/T004.md)、[T025](../coding/tasks/T025.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| IMPORT-10 | [T025](../coding/tasks/T025.md)、[T026](../coding/tasks/T026.md) | 非 Apple／共享部分完整纳入；按平台映射保留 Apple 待恢复 |
| IMPORT-11 | [T000](../coding/tasks/T000.md)、[T026](../coding/tasks/T026.md)、[T028](../coding/tasks/T028.md)、[T030](../coding/tasks/T030.md) | 非 Apple／共享部分完整纳入；按平台映射保留 Apple 待恢复 |
| API-01 | [T033](../coding/tasks/T033.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| API-02 | [T033](../coding/tasks/T033.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| API-03 | [T033](../coding/tasks/T033.md)、[T034](../coding/tasks/T034.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| API-04 | [T034](../coding/tasks/T034.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| API-05 | [T025](../coding/tasks/T025.md)、[T033](../coding/tasks/T033.md)、[T034](../coding/tasks/T034.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| API-06 | [T048](../coding/tasks/T048.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| API-07 | [T048](../coding/tasks/T048.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| API-08 | [T048](../coding/tasks/T048.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| API-09 | [T048](../coding/tasks/T048.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| API-10 | [T033](../coding/tasks/T033.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| DEBUG-01 | [T027](../coding/tasks/T027.md)、[T028](../coding/tasks/T028.md)、[T030](../coding/tasks/T030.md) | 非 Apple／共享部分完整纳入；按平台映射保留 Apple 待恢复 |
| DEBUG-02 | [T027](../coding/tasks/T027.md)、[T028](../coding/tasks/T028.md)、[T030](../coding/tasks/T030.md) | 非 Apple／共享部分完整纳入；按平台映射保留 Apple 待恢复 |
| DEBUG-03 | [T027](../coding/tasks/T027.md)、[T028](../coding/tasks/T028.md)、[T030](../coding/tasks/T030.md)、[T034](../coding/tasks/T034.md) | 非 Apple／共享部分完整纳入；按平台映射保留 Apple 待恢复 |
| DEBUG-04 | [T034](../coding/tasks/T034.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| DEBUG-05 | [T039](../coding/tasks/T039.md)、[T049](../coding/tasks/T049.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| DEBUG-06 | [T039](../coding/tasks/T039.md)、[T049](../coding/tasks/T049.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| DEBUG-07 | [T039](../coding/tasks/T039.md)、[T049](../coding/tasks/T049.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| DEBUG-08 | [T039](../coding/tasks/T039.md)、[T049](../coding/tasks/T049.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| DEBUG-09 | [T039](../coding/tasks/T039.md)、[T040](../coding/tasks/T040.md)、[T049](../coding/tasks/T049.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| DEBUG-10 | [T049](../coding/tasks/T049.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| DEBUG-11 | [T000](../coding/tasks/T000.md)、[T028](../coding/tasks/T028.md)、[T029](../coding/tasks/T029.md)、[T030](../coding/tasks/T030.md)、[T045](../coding/tasks/T045.md) | 非 Apple／共享部分完整纳入；按平台映射保留 Apple 待恢复 |
| GIT-01 | [T041](../coding/tasks/T041.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| GIT-02 | [T041](../coding/tasks/T041.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| GIT-03 | [T042](../coding/tasks/T042.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| GIT-04 | [T041](../coding/tasks/T041.md)、[T042](../coding/tasks/T042.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| GIT-05 | [T042](../coding/tasks/T042.md)、[T050](../coding/tasks/T050.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| GIT-06 | [T041](../coding/tasks/T041.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| GIT-07 | [T041](../coding/tasks/T041.md)、[T042](../coding/tasks/T042.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| SYNC-01 | [T002](../coding/tasks/T002.md)、[T003](../coding/tasks/T003.md)、[T021](../coding/tasks/T021.md)、[T046](../coding/tasks/T046.md) | 非 Apple／共享部分完整纳入；按平台映射保留 Apple 待恢复 |
| SYNC-02 | [T046](../coding/tasks/T046.md)、[T047](../coding/tasks/T047.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| SYNC-03 | [T046](../coding/tasks/T046.md)、[T047](../coding/tasks/T047.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| SYNC-04 | [T037](../coding/tasks/T037.md)、[T046](../coding/tasks/T046.md)、[T047](../coding/tasks/T047.md) | 非 Apple／共享部分完整纳入；按平台映射保留 Apple 待恢复 |
| SYNC-05 | [T046](../coding/tasks/T046.md)、[T047](../coding/tasks/T047.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| SYNC-06 | [T047](../coding/tasks/T047.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| SYNC-07 | [T037](../coding/tasks/T037.md)、[T047](../coding/tasks/T047.md) | 非 Apple／共享部分完整纳入；按平台映射保留 Apple 待恢复 |
| SYNC-08 | [T037](../coding/tasks/T037.md)、[T047](../coding/tasks/T047.md) | 非 Apple／共享部分完整纳入；按平台映射保留 Apple 待恢复 |
| SYNC-09 | [T046](../coding/tasks/T046.md)、[T047](../coding/tasks/T047.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| SYNC-10 | [T047](../coding/tasks/T047.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| MODEL-01 | [T013](../coding/tasks/T013.md)、[T014](../coding/tasks/T014.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| MODEL-02 | [T012](../coding/tasks/T012.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| MODEL-03 | [T012](../coding/tasks/T012.md)、[T013](../coding/tasks/T013.md)、[T014](../coding/tasks/T014.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| MODEL-04 | [T012](../coding/tasks/T012.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| MODEL-05 | [T052](../coding/tasks/T052.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| MODEL-06 | [T052](../coding/tasks/T052.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| MODEL-07 | [T012](../coding/tasks/T012.md)、[T052](../coding/tasks/T052.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| MODEL-08 | [T012](../coding/tasks/T012.md)、[T052](../coding/tasks/T052.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| MODEL-09 | [T013](../coding/tasks/T013.md)、[T014](../coding/tasks/T014.md)、[T055](../coding/tasks/T055.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| SERVER-01 | [T056](../coding/tasks/T056.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| SERVER-02 | [T052](../coding/tasks/T052.md)、[T056](../coding/tasks/T056.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| SERVER-03 | [T052](../coding/tasks/T052.md)、[T053](../coding/tasks/T053.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| SERVER-04 | [T052](../coding/tasks/T052.md)、[T053](../coding/tasks/T053.md)、[T054](../coding/tasks/T054.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| SERVER-05 | [T055](../coding/tasks/T055.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| SERVER-06 | [T054](../coding/tasks/T054.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| SERVER-07 | [T054](../coding/tasks/T054.md)、[T056](../coding/tasks/T056.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| SERVER-08 | [T052](../coding/tasks/T052.md)、[T055](../coding/tasks/T055.md)、[T056](../coding/tasks/T056.md)、[T065](../coding/tasks/T065.md) | 非 Apple／共享部分完整纳入；按平台映射保留 Apple 待恢复 |
| SERVER-09 | [T054](../coding/tasks/T054.md)、[T055](../coding/tasks/T055.md)、[T065](../coding/tasks/T065.md) | 非 Apple／共享部分完整纳入；按平台映射保留 Apple 待恢复 |
| SERVER-10 | [T007](../coding/tasks/T007.md)、[T055](../coding/tasks/T055.md)、[T065](../coding/tasks/T065.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| USAGE-01 | [T015](../coding/tasks/T015.md)、[T055](../coding/tasks/T055.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| USAGE-02 | [T013](../coding/tasks/T013.md)、[T014](../coding/tasks/T014.md)、[T015](../coding/tasks/T015.md)、[T055](../coding/tasks/T055.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| USAGE-03 | [T014](../coding/tasks/T014.md)、[T015](../coding/tasks/T015.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| USAGE-04 | [T013](../coding/tasks/T013.md)、[T014](../coding/tasks/T014.md)、[T015](../coding/tasks/T015.md)、[T055](../coding/tasks/T055.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| USAGE-05 | [T015](../coding/tasks/T015.md)、[T057](../coding/tasks/T057.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| USAGE-06 | [T057](../coding/tasks/T057.md)、[T058](../coding/tasks/T058.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| USAGE-07 | [T053](../coding/tasks/T053.md)、[T057](../coding/tasks/T057.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| USAGE-08 | [T054](../coding/tasks/T054.md)、[T057](../coding/tasks/T057.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| USAGE-09 | [T015](../coding/tasks/T015.md)、[T057](../coding/tasks/T057.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| AGENT-01 | [T050](../coding/tasks/T050.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| AGENT-02 | [T016](../coding/tasks/T016.md)、[T050](../coding/tasks/T050.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| AGENT-03 | [T050](../coding/tasks/T050.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| AGENT-04 | [T050](../coding/tasks/T050.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| AGENT-05 | [T051](../coding/tasks/T051.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| AGENT-06 | [T051](../coding/tasks/T051.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| AGENT-07 | [T051](../coding/tasks/T051.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| AGENT-08 | [T050](../coding/tasks/T050.md)、[T051](../coding/tasks/T051.md)、[T057](../coding/tasks/T057.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| MIGRATE-01 | [T058](../coding/tasks/T058.md)、[T059](../coding/tasks/T059.md)、[T060](../coding/tasks/T060.md)、[T061](../coding/tasks/T061.md)、[T062](../coding/tasks/T062.md)、[T063](../coding/tasks/T063.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| MIGRATE-02 | [T058](../coding/tasks/T058.md)、[T059](../coding/tasks/T059.md)、[T060](../coding/tasks/T060.md)、[T061](../coding/tasks/T061.md)、[T062](../coding/tasks/T062.md)、[T063](../coding/tasks/T063.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| MIGRATE-03 | [T058](../coding/tasks/T058.md)、[T059](../coding/tasks/T059.md)、[T060](../coding/tasks/T060.md)、[T061](../coding/tasks/T061.md)、[T062](../coding/tasks/T062.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| MIGRATE-04 | [T058](../coding/tasks/T058.md)、[T059](../coding/tasks/T059.md)、[T060](../coding/tasks/T060.md)、[T061](../coding/tasks/T061.md)、[T062](../coding/tasks/T062.md)、[T063](../coding/tasks/T063.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| MIGRATE-05 | [T058](../coding/tasks/T058.md)、[T064](../coding/tasks/T064.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| MIGRATE-06 | [T058](../coding/tasks/T058.md)、[T059](../coding/tasks/T059.md)、[T060](../coding/tasks/T060.md)、[T061](../coding/tasks/T061.md)、[T062](../coding/tasks/T062.md)、[T063](../coding/tasks/T063.md)、[T064](../coding/tasks/T064.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| MIGRATE-07 | [T058](../coding/tasks/T058.md)、[T059](../coding/tasks/T059.md)、[T060](../coding/tasks/T060.md)、[T061](../coding/tasks/T061.md)、[T062](../coding/tasks/T062.md)、[T063](../coding/tasks/T063.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| MIGRATE-08 | [T058](../coding/tasks/T058.md)、[T064](../coding/tasks/T064.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| MIGRATE-09 | [T058](../coding/tasks/T058.md)、[T059](../coding/tasks/T059.md)、[T060](../coding/tasks/T060.md)、[T061](../coding/tasks/T061.md)、[T062](../coding/tasks/T062.md)、[T063](../coding/tasks/T063.md)、[T064](../coding/tasks/T064.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| MIGRATE-10 | [T063](../coding/tasks/T063.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| MIGRATE-11 | [T063](../coding/tasks/T063.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| MIGRATE-12 | [T063](../coding/tasks/T063.md)、[T064](../coding/tasks/T064.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| MIGRATE-13 | [T063](../coding/tasks/T063.md)、[T064](../coding/tasks/T064.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| EXPORT-01 | [T043](../coding/tasks/T043.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| EXPORT-02 | [T043](../coding/tasks/T043.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| EXPORT-03 | [T043](../coding/tasks/T043.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| EXPORT-04 | [T043](../coding/tasks/T043.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| EXPORT-05 | [T043](../coding/tasks/T043.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| EXPORT-06 | [T043](../coding/tasks/T043.md) | 完整纳入；原跨平台场景仅暂停明确 Apple 专属执行 |
| EXPORT-07 | [T037](../coding/tasks/T037.md)、[T043](../coding/tasks/T043.md)、[T065](../coding/tasks/T065.md) | 非 Apple／共享部分完整纳入；按平台映射保留 Apple 待恢复 |

## AC-01～AC-21 与非功能要求

AC-01～AC-08、AC-10～AC-19 的全部非 Apple 行为完整纳入。AC-02／03／07 涉及目标端时分别执行 Web／Android；AC-09 动态预览只暂停 iOS／Runner 专属执行；AC-20 的 Apple Runner 故障验收暂停，非 Apple 数据／进程／模型／未知结果恢复继续；AC-21 保留原三端对应，当前执行 Web／Android 两端全部场景，iOS 子项待恢复。各 AC 责任映射见[执行验收说明](../coding/02-执行顺序与验收.md)，机器清单保存独立平台子项与证据。

易用性／所有入口状态与恢复、性能与资源、稳定性／迁移／崩溃、身份隔离／凭据／预览与执行边界、框架／协议兼容、脱敏诊断／可复现运维等非功能要求全部按本次非 Apple 实际消费者验收。Windows 性能样本不冒充 Android 原生性能；本机恢复不冒充跨机／生产灾备。

## 当前命令与输入决定

`verify:task -- Txxx` 默认读取当前范围并运行该任务当前本地检查；T045／T066 默认执行证据聚合。`node tooling/verify-release.mjs s1|full --run-local` 运行全部纳入本地检查，`--run-external` 运行具备执行器的当前真实外验，`--check=<检查ID>` 只重跑指定纳入项。`Txxx.ui` 对应任务 UI，原验收子项以 `Txxx.acN.current`／`Txxx.acN.apple` 映射；实际 ID 以 JSON 清单为准。历史验证器仅通过 `--historical` 显式复现，当前 Apple 执行仍拒绝，不借历史入口恢复范围。

用户本轮后续回复“暂无，跳过，继续推进任务”，只表示暂不等待正式发布／签名／真实登录所需外部输入，继续独立开发和验证；不表示免验、验收通过或实际已发布。这些纳入项保持真实 not_run／failed 并继续阻止最终发布，Apple 专属暂停清单保持独立。

## 原始证据与历史保留

原 PRD V1.1 SHA256 为 `672aa39151fdd34789fec44a430f66abc9469578d5148a8578f52c34ea3e41ff`；原三端启动词保存在[启动提示词 V1](../coding/启动提示词-v1-三端首发.md)。原任务卡／说明在本轮修改前按原字节保存至 `artifacts/evidence/release-scope-docs-2026-10-26/before/`，变更摘要见该目录父级 `changes.json`。原报告不覆盖，按任务逐条追加当前结果。

[ADR-0001](../architecture/ADR-0001.md)、[T029 报告](../coding/reports/T029.md)、[T030 报告](../coding/reports/T030.md)、[支持矩阵](../engineering/support-matrix.md)保留原 Apple 待验与协议证据。早期 Flutter／Android／PostgreSQL 未安装和后续已修复 Windows 失败不当作当前现状；最新成功也不篡改历史失败。缺失／过期证据须补验，不能复制旧结论充数。当前目录缺 Git 元数据时如实记录，不重建／reset／覆盖用户成果。

## 实际发布与恢复条件

沿用已有且已授权渠道／账户／环境，门禁通过后完成版本、构建、适用签名、更新清单、发布说明、安装／升级／失败回退、平台与门户部署和发布后检查。公开包逐文件审计，不包含 .env、真实凭据、私有数据库 dump／备份、用户数据。发布能力矩阵只声明本次已通过能力，明确 Apple 暂停。

实际上传／分发或部署成功，并验证下载、安装／服务访问和发布后健康后，才可写“已发布”。本地包、发布草稿、localhost 或测试部署各如实记录；缺少具体渠道、主机、域名、签名或权限时完成所有独立工作后仅请求所缺输入，不猜测目标、不购买资源或注册账户。回滚按[Windows 运维](../operations/windows-client.md)、[平台恢复](../operations/recovery.md)使用对应版本及私有一致备份，unknown／费用不盲重放或归零。

Apple 恢复须用户明确恢复范围，且授权设备／Runner／工具链／必要签名材料就绪。恢复时建立新的范围版本，重新激活原子项／依赖／UI／后台能力并按原完整场景补验；保留本次范围及发布证据，不追溯把暂停写成 passed。


当前执行状态更新至2026-10-29，见[最新验收与发布记录](verification-2026-10-29.md)和[发布状态](publication-status-2026-10-29.md)。范围与机器门禁沿用1.0.0，未重新迁移；91检查通过不等于当前全范围通过，四个joint及外部项仍阻止发布。


## 2026-10-29 安装版后端来源与恢复续作

范围清单与Apple暂停边界沿用，不重建机器映射。本轮新增预览后端授权与安装版同一项目恢复证据，当前源码全测662/662通过；发布门禁仍未通过。宽闭包历史收据因桌面消费者变化而失效，继续逐项刷新；不能继续引用此前91passed为当前总数。详见[续作记录](continuation-2026-10-29.md)，最终统计以机器当前指针为准。未发布，无正式地址。
