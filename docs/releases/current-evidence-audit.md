# 当前证据与环境审计（Windows / Web / Android）

范围：`windows-web-android-v1`；产品源码版本：0.1.0；核对日期：2026-10-26（Asia/Shanghai）；机器记录：2026-10-26T03:59:53.067Z。本文件是证据索引和事实审计，不构成验收通过或正式发布。Apple 专属工作依用户决定暂停。

## 当前事实

目录没有 Git 元数据，未初始化或重建 Git。审计只读取现有源码、报告、证据与配置的安全元数据；未读取或导出密钥值，未发送邮件/OAuth/模型请求、未操作生产资源、未进行发布。机器清单见 [release-scope-audit.json](../../artifacts/evidence/release-scope-audit.json)。

- Windows 安装注册和原路径沙箱启动已修复。T044 最新原生无调试器交接、自动重启、项目/记忆/快照及双备份保留、原生卸载均有真实通过证据。T065 和旧环境交接内“注册仍失败”的句子已过期。最新聚合仍 local=incomplete / external=incomplete：Playwright 安装回归 firstWindow 超时仍未关闭，干净 Windows、物理断电、正式签名与分发仍未验。[当前指针](../../artifacts/evidence/T044/current-verification.json)、[真实原生完成核对](../../artifacts/evidence/T044/native-resume-2026-10-26T00-33-01-362Z/runs/unlock-fixed/completion/native-update-handoff.json)。
- T010 的 2026-10-25 recheck 聚合本地全部通过，根目录的早期 TypeScript/lint 失败不是当前结论；真实微信授权仍未验。[复验](../../artifacts/evidence/T010/recheck-2026-10-25/aggregate/verification.json)。
- T016/T019 的根 verification 保留原全量失败，最终独立专项分别通过；T019 real-attempt-8 才是坐标缺陷修复后的真实分类证据。保留旧失败，不把多个独立轮拼为一次标准完整通过。[T016](../../artifacts/evidence/T016/final-5-checks.json)、[T019](../../artifacts/evidence/T019/final-7/checks.json)、[真实分类](../../artifacts/evidence/T019/real-attempt-8/external.json)。
- T055 最新真实两个渠道和平台结算已经通过，旧失败和旧 unknown 记录仍保留；供应商现金账单核对并未由平台余额检查替代。[最新聚合](../../artifacts/evidence/T055/verification.json)。
- Flutter、JDK、Android SDK、ADB 与原生模拟器实际可用。当前设备列表为空，已有 AVD `EveryoneCode_API36`，`emulator -list-avds` 退出0，可自行启动既有 AVD；不能写成缺少全部 Android 环境。T028 八个原生场景均有历史 passed，T038 中文提交及新规则错误保留输入也有原生 passed。
- T028 原生证明包含 623 份源码和 60 份制品。当前源码 488 份匹配、135 份变化、0 份缺失；制品 60 份匹配、0 份变化、0 份缺失。变化包含 Android service/environment/pages、设备面板和原生执行脚本，旧证明不能直接作为当前发布通过，应以当前消费者重新原生验收。完整逐路径差异见机器清单。
- T026 只有 flutter-import.json 仍存在，报告中的 locate-log.txt / diagnostics.txt 不存在；done/contractReady=false 不补造缺失证据。后来 T028/T046 等消费者通过保持各自范围，当前门禁应补充可复现证据。

## 可用配置与真实缺口

仓库 .env 只含 Electron/SDK/JDK/AVD/Flutter 七项路径配置。SMTP、Google/GitHub/微信、OpenAI Chat/Responses/Messages 专用验收变量、平台 DB/gateway、T038 凭据与 CSC 签名变量在 Process/User/Machine 均无配置引用。本次只检查变量是否存在，未打印值；此前进程内使用的授权凭据未持久保存，不能通过历史报告恢复。已有非秘密模型渠道配置可以继续复用，但当前真实调用需安全注入凭据。

当前用户证书库未发现 Code Signing EKU 证书；signtool 不在 PATH。部署目录只有 loopback test profile 与 .invalid 生产模板，未找到已配置的正式主机/域名/发布渠道；不存在实际公开发布证据。这些是具体输入缺口，不能据此免除其他独立实现或本机验收。

| 欠项 | 对应任务 | 最少补充/执行 |
| --- | --- | --- |
| 真实邮箱与三类登录 | T008～T011 | 私有注入 SMTP/应用配置、精确 HTTPS 回调与受控身份；真实授权/扫码由用户完成必要操作 |
| 模型/AI/五来源 skill/预算并发 | T013/T014/T035/T038/T039/T041/T042/T048～T051/T057/T064 | 复用现有非秘密渠道配置，隐藏 stdin 或安全进程注入授权密钥与能力声明；未知请求按原 ID 核对 |
| 当前 Android 证据 | T028/T045/T066 | 直接使用现有 AVD/SDK 重新运行当前源码的生成与导入样本，无需新设备采购 |
| 正式 Windows 分发 | T044/T045/T065/T066 | 已授权签名流程/材料、可信更新源/分发目标、干净 Windows 及故障验收环境 |
| 生产/门户/运维灾备 | T065/T066 | 明确已有主机/系统用户、独立数据库/最低权限角色、域名/TLS、备份保管与安全访问渠道 |
| 工具版本兼容边界 | T059～T064 | 原工具可读授权样本和实际 writer 版本；当前显式拒绝/降级结果不可宣传为全格式支持 |

Apple 所需设备/Runner/签名材料属于独立暂停清单，不列入本次缺口，也不重复索要。恢复须用户明确恢复范围且环境就绪。

## 逐任务证据索引

下表保留索引状态。local=passed 只描述被选中的那份证据，external=incomplete 含历史广泛继承，必须由当前范围逐子项拆分核对；本表不会把 done 当作当前发布全部通过，也不会把泛化 doctor 的旧缺工具描述当成当前环境事实。T016/T019 等独立最终分项与原标准失败在机器清单同时保留。

| 任务 | 索引状态 | 选中证据本地结果 | 外部结果 | 证据 |
| --- | --- | --- | --- | --- |
| T000 | done | passed | not_established_by_this_file | [spikes/baseline/evidence/handoff.json](../../spikes/baseline/evidence/handoff.json) |
| T001 | done | passed | incomplete | [artifacts/evidence/T001/verification.json](../../artifacts/evidence/T001/verification.json) |
| T002 | done | passed | incomplete | [artifacts/evidence/T002/verification.json](../../artifacts/evidence/T002/verification.json) |
| T003 | done | passed | incomplete | [artifacts/evidence/T003/verification.json](../../artifacts/evidence/T003/verification.json) |
| T004 | done | passed | incomplete | [artifacts/evidence/T004/verification.json](../../artifacts/evidence/T004/verification.json) |
| T005 | done | passed | incomplete | [artifacts/evidence/T005/verification.json](../../artifacts/evidence/T005/verification.json) |
| T006 | done | passed | incomplete | [artifacts/evidence/T006/verification.json](../../artifacts/evidence/T006/verification.json) |
| T007 | done | passed | incomplete | [artifacts/evidence/T007/verification.json](../../artifacts/evidence/T007/verification.json) |
| T008 | implemented | passed | incomplete | [artifacts/evidence/T008/verification.json](../../artifacts/evidence/T008/verification.json) |
| T009 | implemented | not_run / 缺少聚合证据 | 未建立 | — |
| T010 | implemented | passed | incomplete | [artifacts/evidence/T010/recheck-2026-10-25/aggregate/verification.json](../../artifacts/evidence/T010/recheck-2026-10-25/aggregate/verification.json) |
| T011 | implemented | passed | incomplete | [artifacts/evidence/T011/run-2026-10-25T07-50-01-689Z/verification.json](../../artifacts/evidence/T011/run-2026-10-25T07-50-01-689Z/verification.json) |
| T012 | done | passed | incomplete | [artifacts/evidence/T012/verification.json](../../artifacts/evidence/T012/verification.json) |
| T013 | implemented | passed | incomplete | [artifacts/evidence/T013/runs/2026-10-26T01-49-55.356Z-0a5630ea/verification.json](../../artifacts/evidence/T013/runs/2026-10-26T01-49-55.356Z-0a5630ea/verification.json) |
| T014 | implemented | passed | incomplete | [artifacts/evidence/T014/runs/2026-10-26T02-32-59.931Z-eea6a27a/verification.json](../../artifacts/evidence/T014/runs/2026-10-26T02-32-59.931Z-eea6a27a/verification.json) |
| T015 | done | passed | incomplete | [artifacts/evidence/T015/verification.json](../../artifacts/evidence/T015/verification.json) |
| T016 | done | passed | incomplete | [artifacts/evidence/T016/final-5-checks.json](../../artifacts/evidence/T016/final-5-checks.json) |
| T017 | done | passed | incomplete | [artifacts/evidence/T017/verification.json](../../artifacts/evidence/T017/verification.json) |
| T018 | done | passed | incomplete | [artifacts/evidence/T018/verification.json](../../artifacts/evidence/T018/verification.json) |
| T019 | done | passed | not_established_by_this_file | [artifacts/evidence/T019/final-7/checks.json](../../artifacts/evidence/T019/final-7/checks.json) |
| T020 | done | passed | incomplete | [artifacts/evidence/T020/verification.json](../../artifacts/evidence/T020/verification.json) |
| T021 | done | passed | incomplete | [artifacts/evidence/T021/verification.json](../../artifacts/evidence/T021/verification.json) |
| T022 | done | passed | incomplete | [artifacts/evidence/T022/verification.json](../../artifacts/evidence/T022/verification.json) |
| T023 | done | passed | incomplete | [artifacts/evidence/T023/verification.json](../../artifacts/evidence/T023/verification.json) |
| T024 | done | passed | incomplete | [artifacts/evidence/T024/verification.json](../../artifacts/evidence/T024/verification.json) |
| T025 | done | passed | incomplete | [artifacts/evidence/T025/verification.json](../../artifacts/evidence/T025/verification.json) |
| T026 | done | not_run | not_established_by_this_file | [artifacts/evidence/T026/flutter-import.json](../../artifacts/evidence/T026/flutter-import.json) |
| T027 | done | passed | incomplete | [artifacts/evidence/T027/verification.json](../../artifacts/evidence/T027/verification.json) |
| T028 | done | passed | incomplete | [artifacts/evidence/T028/verification.json](../../artifacts/evidence/T028/verification.json) |
| T029 | implemented | passed | incomplete | [artifacts/evidence/T029/current-verification.json](../../artifacts/evidence/T029/current-verification.json) |
| T030 | implemented | passed | incomplete | [artifacts/evidence/T030/current-verification.json](../../artifacts/evidence/T030/current-verification.json) |
| T031 | implemented | passed | incomplete | [artifacts/evidence/T031/current-verification.json](../../artifacts/evidence/T031/current-verification.json) |
| T032 | implemented | failed | incomplete | [artifacts/evidence/T032/runs/2026-10-21T05-07-18-435Z-verify/verification.json](../../artifacts/evidence/T032/runs/2026-10-21T05-07-18-435Z-verify/verification.json) |
| T033 | implemented | passed | incomplete | [artifacts/evidence/T033/runs/2026-10-21T07-00-28-813Z-verify/verification.json](../../artifacts/evidence/T033/runs/2026-10-21T07-00-28-813Z-verify/verification.json) |
| T034 | implemented | passed | incomplete | [artifacts/evidence/T034/runs/2026-10-21T13-16-37-732Z-verify/verification.json](../../artifacts/evidence/T034/runs/2026-10-21T13-16-37-732Z-verify/verification.json) |
| T035 | implemented | passed | incomplete | [artifacts/evidence/T035/current-verification.json](../../artifacts/evidence/T035/current-verification.json) |
| T036 | implemented | passed | incomplete | [artifacts/evidence/T036/current-verification.json](../../artifacts/evidence/T036/current-verification.json) |
| T037 | done | passed | incomplete | [artifacts/evidence/T037/verification.json](../../artifacts/evidence/T037/verification.json) |
| T038 | implemented | passed | incomplete | [artifacts/evidence/T038/current-verification.json](../../artifacts/evidence/T038/current-verification.json) |
| T039 | implemented | passed | incomplete | [artifacts/evidence/T039/current-verification.json](../../artifacts/evidence/T039/current-verification.json) |
| T040 | done | passed | incomplete | [artifacts/evidence/T040/current-verification.json](../../artifacts/evidence/T040/current-verification.json) |
| T041 | implemented | passed | incomplete | [artifacts/evidence/T041/verification.json](../../artifacts/evidence/T041/verification.json) |
| T042 | implemented | passed | incomplete | [artifacts/evidence/T042/verification.json](../../artifacts/evidence/T042/verification.json) |
| T043 | implemented | not_run / 缺少聚合证据 | 未建立 | [artifacts/evidence/T043/latest-verification.json](../../artifacts/evidence/T043/latest-verification.json) |
| T044 | implemented | incomplete | incomplete | [artifacts/evidence/T044/current-verification.json](../../artifacts/evidence/T044/current-verification.json) |
| T045 | in_progress | not_run / 缺少聚合证据 | 未建立 | — |
| T046 | implemented | passed | incomplete | [artifacts/evidence/T046/runs/2026-10-23T08-47-28-561Z-verify/verification.json](../../artifacts/evidence/T046/runs/2026-10-23T08-47-28-561Z-verify/verification.json) |
| T047 | implemented | passed | incomplete | [artifacts/evidence/T047/runs/2026-10-23T11-09-03-129Z-verify/verification.json](../../artifacts/evidence/T047/runs/2026-10-23T11-09-03-129Z-verify/verification.json) |
| T048 | implemented | passed | incomplete | [artifacts/evidence/T048/runs/2026-10-25T04-03-48-906Z-verify/verification.json](../../artifacts/evidence/T048/runs/2026-10-25T04-03-48-906Z-verify/verification.json) |
| T049 | implemented | passed | incomplete | [artifacts/evidence/T049/current-verification.json](../../artifacts/evidence/T049/current-verification.json) |
| T050 | implemented | passed | incomplete | [artifacts/evidence/T050/current-verification.json](../../artifacts/evidence/T050/current-verification.json) |
| T051 | implemented | passed | incomplete | [artifacts/evidence/T051/current-verification.json](../../artifacts/evidence/T051/current-verification.json) |
| T052 | done | passed | incomplete | [artifacts/evidence/T052/verification.json](../../artifacts/evidence/T052/verification.json) |
| T053 | done | passed | incomplete | [artifacts/evidence/T053/verification.json](../../artifacts/evidence/T053/verification.json) |
| T054 | done | passed | incomplete | [artifacts/evidence/T054/verification.json](../../artifacts/evidence/T054/verification.json) |
| T055 | done | passed | incomplete | [artifacts/evidence/T055/verification.json](../../artifacts/evidence/T055/verification.json) |
| T056 | done | passed | incomplete | [artifacts/evidence/T056/current-verification.json](../../artifacts/evidence/T056/current-verification.json) |
| T057 | implemented | passed | incomplete | [artifacts/evidence/T057/current-verification.json](../../artifacts/evidence/T057/current-verification.json) |
| T058 | done | passed | incomplete | [artifacts/evidence/T058/current-verification.json](../../artifacts/evidence/T058/current-verification.json) |
| T059 | implemented | passed | incomplete | [artifacts/evidence/T059/current-verification.json](../../artifacts/evidence/T059/current-verification.json) |
| T060 | implemented | passed | incomplete | [artifacts/evidence/T060/current-verification.json](../../artifacts/evidence/T060/current-verification.json) |
| T061 | implemented | passed | incomplete | [artifacts/evidence/T061/current-verification.json](../../artifacts/evidence/T061/current-verification.json) |
| T062 | implemented | passed | incomplete | [artifacts/evidence/T062/current-verification.json](../../artifacts/evidence/T062/current-verification.json) |
| T063 | implemented | passed | incomplete | [artifacts/evidence/T063/current-verification.json](../../artifacts/evidence/T063/current-verification.json) |
| T064 | implemented | passed | incomplete | [artifacts/evidence/T064/current-verification.json](../../artifacts/evidence/T064/current-verification.json) |
| T065 | implemented | passed | incomplete | [artifacts/evidence/T065/current-verification.json](../../artifacts/evidence/T065/current-verification.json) |
| T066 | in_progress | not_run / 缺少聚合证据 | 未建立 | — |

## 证据绑定建议与续验

每个当前范围子项绑定：`scopeId + taskId + acceptanceId + platforms + evidence path + SHA256 + result + recordedAt + command/exitCode + source/artifact fingerprints`。Apple 专属子项独立显示 suspendedScope；不要用任务父状态整体排除混合非 Apple 子项。检查器退出0只证明脚本执行成功，必须读取子结果中的 failed/not_run/partial；旧失败被后来的实际同范围通过取代时保存 supersedes 映射。证据缺失或关键消费者源码变化需要补验。

下一条可独立执行命令：`node tooling/verify-task.mjs -- T009`（现已具备 spawn/原生PG/Electron 环境，旧 EPERM 非现状）；它只补本地契约/UI，不冒充真实 OAuth。Android 接着按 `tooling/verify-android-external.mjs` 的当前原生证明格式，用已授权 AVD 重跑并保存新证明。Windows 保留最新原生交接通过，修复并重跑标准 Playwright 安装回归；发布目标/签名缺口并不豁免该本地失败。


## 本轮后续证据更新

追加时间：2026/10/26 14:12:55（Asia/Shanghai）。上文为开工时的只读快照。用户随后已提供并授权真实合聚模型连接，由主代理安全配置；初始专用变量为空不再表示当前缺少模型输入，本审计不保存任何凭据值。

T026 原丢失的定位/诊断部分已独立补充当前实际证据：[3项本地复验](../../artifacts/evidence/T026/current-android-import/2026-10-26T06-05-16-853Z/verification.json)。它运行真实锁定Dart AST、当前导入适配器与源码SHA映射，Android计划可用，Apple元数据只读/能力暂停，重复Widget、动态构建和未声明插件均明确诊断；不声明原生构建或修改任务状态。

T028 新增可复现真实原生驱动，生成/导入两份样本的8项实验全部实际通过，含201/422、SQLite重启、原生release APK/无桥/权限拒绝与构建故障恢复。但[该完整轮](../../artifacts/evidence/T028/native/2026-10-26T04-48-40-226Z/native-acceptance.json)整体仍为failed/sourceFrozen=false：工作台消费者在执行期间变化，随后又观察到共享Runtime未知退出故障，其宿主机制仍在专项核对；最终必须在当前内核冻结后完整重跑，不能把旧hash迁移为通过。

另外修复真实Flutter app.dtd诊断事件无末尾斜杠的loopback能力URI日志脱敏；[2项回归](../../artifacts/evidence/T028/runtime-redaction-fix/runtime-redaction.json)实际包含Windows受控进程、分片Unicode stdout/stderr与持久事件。它不消除共享Runtime未知退出或旧Git测试超时，当前原生门禁仍未关闭。


后续决定性原生诊断：当前 [07-30 轮](../../artifacts/evidence/T028/native/2026-10-26T07-30-25-395Z/host-exit-diagnostic.json) sourceFrozen=true，release 阶段 helper OS125／无目标 X，父心跳空窗6315ms、同步回调5950ms。当前根修方向为独立可信监督 Worker，保持3秒保护和严格退出校验。完整进度、真实失败和下一条命令已追加至 [T028报告](../coding/reports/T028.md)；原生最终门禁仍未通过。T026最新可复现 [3项证据](../../artifacts/evidence/T026/current-android-import/2026-10-26T06-41-54-418Z/verification.json) sourceFrozen=true，命令为 `node artifacts/evidence/T026/current-android-import/reproduce.mjs`。


11-23轮记录时点的Native分层验收形成完整[335源码／实际JS＋405证据证明](../../artifacts/evidence/T028/native-acceptance.json)，[严格外验退出0](../../artifacts/evidence/T028/current-strict-2026-10-26/invocation.json)。原始整轮因main消费者变动failed未回填；执行Core逐文件严格不变，新main／StructurePanel消费者在该轮通过真实项目切换、VM备注、活跃断连、退出重开与旧实例拒绝。此后无关context／AI分支重建assembled renderer，当前门禁必须等待最终字节及消费层追加校准，不将原时点的退出0当作后来字节自动通过，详见T028最新报告。

额外[普通源码导入原生备注](../../artifacts/evidence/T028/imported-note/2026-10-26T12-16-23-253Z/verification.json)也已真实passed/sourceFrozen=true：源码精确但无稳定元素时，UI保存待关联备注并在重启后保留原实例来源，不伪造关联。该轮实际renderer为f5b425a4…；最终统一新bundle／AI分支构建仍需精确校准，原通过时点和原字节快照保留，不将其当生产签名／发布成功。
