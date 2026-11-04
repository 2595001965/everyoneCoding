# 环境输入与交付清单（T065）

Windows SDK 已提供[客户端profile路径设置](../operations/runtime-paths.md)，正常安装入口在 Worker 前加载白名单，保存后需重启；不打包或读取开发仓库 `.env`。本机已授权SDK迁移保留独立证据，不代表原生构建、签名或发布验收通过。

日期：2026-10-27，Asia/Shanghai；下表按当前证据更新，历史报告时点保留。交付为内部实现与部分真实验收结果；生产部署/域名/资源未创建，未公开分发。本次范围为 **windows-web-android-v1**：Windows 11 x64 客户端开发 React Web、Flutter Android，平台 API／门户和全部其他非 Apple 功能；Apple 专属工作暂停。以[统一范围](windows-web-android-scope.md)及[机器清单](windows-web-android-scope.json)为准。[任务报告](../coding/reports/T065.md)记录实际验证；最新续作以[检查点末尾](execution-checkpoint-2026-10-26.md)为准。[部署入口](../operations/README.md)和[恢复步骤](../operations/recovery.md)可交接给环境负责人执行。

## 可交付配置包

只交付版本化源码与锁文件、编译制品、`tooling/deploy/` 内的无密钥 profile/env模板、systemd/launchd/代理模板、操作手册、任务验证报告和已脱敏截图。编译/检查命令与摘要由每轮 `artifacts/evidence/T065/runs/<时间>/verification.json` 记录。模板中 `.invalid` 是待替换域名，不是真实服务；空字段不是已配置。

禁止把仓库 `.env`、填好值的环境文件、数据库 dump、userData/私有升级副本、Runner资料根、Keychain/证书、供应商token、真实OAuth回调code/state、邮件链接或本地收件箱放入交付包。私有灾备与公开完整项目导出属于不同资料；后者使用 T043 的过滤/一致性契约，不能据“配置模板无密钥”宣称任意目录都安全。

## 当前外部输入决定

用户本轮后续回复“暂无，跳过，继续推进任务”，只表示暂不等待正式发布／签名／真实登录所需外部输入，继续独立开发和验证；不表示免验、验收通过或实际已发布。这些纳入项保持真实 not_run／failed 并继续阻止最终发布，Apple 专属暂停清单保持独立。

继续完成所有不依赖这些输入的实现／验收／制品／发布材料；只在确需相应外部操作时通过安全配置渠道补充具体目标、权限或凭据，不能写进源码／报告／包。

## 环境负责人的最少输入

“负责人”是职责角色，未指定人员不捏造姓名或声称已授权资源。输入只经私有环境注入/安全保管渠道提供，不写回此清单。

| 输入/责任角色 | 最少输入与核对动作 | 当前演练边界 |
| --- | --- | --- |
| 平台/数据库运维 | 已授权主机、系统用户、测试/生产独立库和最低权限角色、PG18.6工具、CA、磁盘/备份保管位置、保留期、RPO/RTO | 本机全新原生PG与一致备份恢复实测；生产、异机、介质与灾难切换 not_run |
| 域名/TLS负责人 | 门户/API/Runner域名、证书链、续期方式、反向代理、网络访问策略；核对回调域与HTTPS | loopback实际HTTP/流式代理；Nginx/TLS/systemd安装 not_run |
| Apple 恢复条件（本次不索取） | 用户明确恢复范围，并已有获授权 macOS／Xcode／Runner／设备及所需签名环境 | T029／T030 及混合 Apple 子项暂停，原 not_run／failed 与协议证据保留，不能回填 passed |
| Windows发布负责人 | 代码签名证书与私有签名流程、正式分发／更新渠道、干净Windows/第二台设备、升级路径及备份恢复位置 | C盘内部0.1.0已真实安装、1112文件SHA匹配，包内Android3项passed；该14:17源码快照早于记忆/OAuth修复。升级GUI锁屏后超时exit1、未派发，资料不变；用户解锁待回复，最终新包／完整升级回退、签名／干净／跨机仍待验 |
| 邮件负责人 | SMTP TLS主机/凭据/发件身份、同源邮件门户URL、32字节邮件加密key、真实测试收件身份 | T008/T011真实投递/恢复链路待验；本地收件不计通过 |
| OAuth/微信应用负责人 | Google/GitHub应用ID/secret和精确redirect；微信网站应用/AppSecret、备案回调域、embedded href与真实测试身份 | T009/T010/T011公网HTTPS和真实授权/绑定待验；已有契约通过不消除外验 |
| 模型/计费负责人 | 已有授权模型配置继续通过安全渠道使用；仍需价格来源/币种/生效版本、供应商权威账单及历史unknown核对入口，按实际平台结算范围核验 | 模型配置已可用：真实Memory9、Agent三协议3、MultiAgent7、五来源Skill5项通过；当前消费者与证据已核SHA。实际价格／供应商invoice及历史unknown未闭，不把产品用量去重当供应商收费核账 |
| 财务/支付产品负责人 | 支付渠道、充值/退款/币种/发票策略及对应验收授权 | 仅已有审计人工入账/调整；未接自动支付，不冒充付款成功 |
| 工具迁移/技能负责人 | 已授权五来源样本与真实调用配置可用；仅需新增目标版本时补对应来源/版本及兼容证据 | 五来源实际导入各5场景已通过、五来源标准格式受控skill真实调用5项通过，不再列缺样本或缺调用配置。未知写入器／Harness v4等边界保留；导入旧广指纹因后续无关源码变化须按门禁重新校准，不能手改原证据 |
| Git/协同负责人 | 授权Git测试远端/私库与系统凭据辅助器，真实推拉及凭据边界所需权限 | 真实MultiAgent7场景含并发、隔离、冲突、模型合并回归及用量去重已通过；这不替代T041/T042授权远端认证、真实推拉、系统凭据与单独Git专项，不能因多Agent成功宣传外部Git通过 |

## 验证与发布门禁

T065复用已实现且契约可用的前置能力；当前是否通过按独立子项和有效证据判定，不据父任务implemented或done推断。真实模型并发、三协议工具、当前记忆分类与五来源受控skill已有通过记录，不再列成缺配置或未执行；仍继承旧unknown费用、供应商账单、真实登录、授权远端Git、Windows完整升级回退／签名、云CI、生产部署、异机灾备及其他当前未验项。Apple专属外验单列暂停，不计本次阻塞。支付依原PRD已定义范围验收；旧历史缺工具不否定已有Android、Flutter、本机PostgreSQL和模型成功，后来的成功也不回填旧失败。

执行 `pnpm verify:task -- T065` 后，已运行阶段保留passed/failed，未运行阶段写not_run；`--strict-external`在外验未清零时退出2。本地配置/HTTP/浏览器/备份恢复通过不标生产部署通过。T045／T066 改为读取当前范围全部纳入子项及有效证据，不机械要求含暂停 Apple 的旧父任务全部 done，也不把 implemented 父任务直接当 passed。执行 `node tooling/verify-release.mjs s1|full`（或 `pnpm verify:release -- s1|full`）；任何纳入 failed／not_run／缺证／过期证据仍阻止发布。本清单不是生产成功声明；必须真实上传／分发或部署并验证下载／安装／服务访问、发布后健康及回滚资料后才可写已发布。

## 2026-10-27 当前材料与续作依据

真实调用原时点保持，16:14的双向消费者闭包重校没有新模型调用：[Memory9](../../artifacts/evidence/windows-web-android-v1/runs/2026-10-26T16-14-41-510Z-memory.extraction-revalidated/receipt.json)、[Agent3](../../artifacts/evidence/windows-web-android-v1/runs/2026-10-26T16-14-43-083Z-agent.tools-revalidated/receipt.json)、[MultiAgent7](../../artifacts/evidence/windows-web-android-v1/runs/2026-10-26T16-14-45-274Z-agents.real-revalidated/receipt.json)、[Skills5](../../artifacts/evidence/windows-web-android-v1/runs/2026-10-26T16-14-46-735Z-skills.real-revalidated/receipt.json)。本次只读复核当前来源与证据SHA均匹配；真实导入[OpenCode](../../artifacts/evidence/windows-web-android-v1/runs/2026-10-26T15-33-29-922Z-imports.opencode/receipt.json)、[Codex](../../artifacts/evidence/windows-web-android-v1/runs/2026-10-26T15-33-36-449Z-imports.codex/receipt.json)、[Claude Code](../../artifacts/evidence/windows-web-android-v1/runs/2026-10-26T15-33-44-533Z-imports.claude-code/receipt.json)、[WorkBuddy](../../artifacts/evidence/windows-web-android-v1/runs/2026-10-26T15-33-51-166Z-imports.workbuddy/receipt.json)、[DeepSeek Harness](../../artifacts/evidence/windows-web-android-v1/runs/2026-10-26T15-33-56-913Z-imports.deepseek-harness/receipt.json)各5场景原轮passed；当前广指纹有后续OAuth／测试夹具变更，原成功保留但需正式门禁重校，不能自动改成当前passed。

[内部候选](windows-web-android-candidate-2026-10-26.md)记录C:/Users/hdl/ECRelease-final-20261026的两包及实际安装。包内资源／Android3项与1112文件SHA通过只属于14:17快照，早于记忆作用域和OAuth修复，不能称最新版最终已验。GUI后续锁屏超时exit1、无update派发且原资料复核不变，用户解锁尚待回复；具体精确恢复命令、前提与剩余工程任务以[执行检查点末尾](execution-checkpoint-2026-10-26.md)为准。未获解锁回复不发原生输入、不绕过锁屏；继续其他独立工作。无Git、Apple暂停、未发布及用户暂不等待外部输入的边界保持。

## 2026-10-27 continuation evidence

本轮新增：范围校验修复 22/22、工程 lint/typecheck/build 当前收据通过；T048 真实 API model 与 Android native 5 场景、T024 Flutter 负例、T009/T055 OAuth/Gateway 本地集成、T065 operations.local、memory extraction 和五来源导入均有当前证据。Runtime MessagePort 竞态修复已由协议 3/3、source-import 9/9、真实进程 5/5 验证，完整 engineering.test 正在以最终源码重跑。

当前仍未发布。T044 安装升级原生文件选择器多轮失去可操作窗口并超时，未派发更新；真实公网邮箱/Google/GitHub/微信、供应商现金账单、授权远端 Git、Windows 签名/干净机/跨机回退、生产部署/域名/分发渠道和四项 joint.* 联合验收仍保持 not_run 或未通过。Apple 专属操作继续暂停，不计入本次阻塞，但不回填 passed。


## 2026-10-29 当前续作（覆盖此前当前/待办描述）

[最新验收与交付记录](verification-2026-10-29.md)：工程659/659、真实Debug含Android原生、接口/改名原生、Windows原测试安装的实际选择/取消、0.1.1升级自动重启、0.1.0回退、extract-payload失败19后的手动兼容安装器恢复、正常退出及原生卸载/资料保护已通过。当前原测试安装已恢复0.1.0，1112载荷哈希匹配，原数据库/源码/记忆/快照/标记和私有备份保留，默认产品profile未动。不要再将这些成功项列为缺环境或未执行。

91检查passed/0failed/16not_run；148/196当前验收子项通过。四组joint.*及真实邮件/OAuth/微信、授权远端Git、供应商核账、干净Windows/签名/物理故障、生产/异机灾备/实际分发仍未闭合。用户确认仍暂无新增正式配置，已明确允许原测试窗口操作；这不豁免其余门禁。Apple继续暂停，无正式地址/部署/分发，未发布。准确当前输入与证据见最新记录及机器审计，历史失败原样保留。


## 2026-10-29 安装版后端来源与恢复续作

用户再次确认暂无新增正式外部配置，继续独立工作，不豁免任何门禁。本轮0.1.0内部包已实际安装，预览可显式授权独立API来源；同一事项项目的真实POST、SQLite、备注记忆、导出恢复和原生重启退出0有新证据。全测662/662通过；当前宽闭包收据正在复验，不能将此前91passed当本版本当前结果。见[续作与准确边界](continuation-2026-10-29.md)。无正式签名、公开分发/生产地址，未发布；Apple暂停不变。


## 2026-10-29 最终续作索引

当前87passed/3failed/17not_run；UI 61/61、全测662/662通过，未发布。以[本轮最终快照](continuation-2026-10-29.md)和[逐项机器审计](../../artifacts/evidence/current/joint-installed-20261029/final-audit.json)覆盖此前“当前”统计。Windows现有本地系统代理被隔离验证进程使用，未改变系统配置；官网UI验收需要标准Node代理启动选项。新增API候选修正了Android/宿主地址分支并经原生恢复和构建补验；原模型失败与unknown保留。
