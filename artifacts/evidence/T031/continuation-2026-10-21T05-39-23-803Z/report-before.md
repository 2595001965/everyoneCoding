# T031 执行报告

- 任务：页面/元素备注与对象关联面板，CTX-01、CTX-02、STRUCT-05；本次只实施 T031 及必要消费者修复，没有启动后续任务或额外 Agent。
- 日期/环境：2026-10-20～21，Asia/Shanghai；Windows x64、Node 24.21.0、pnpm 12.6.0、TypeScript 6.0.3、Electron 44.7.0 默认安全沙箱。证据时间为 UTC。
- 当前状态：**implemented / contractReady=true**。Android 启动健康问题已修复，生成项目3/3、普通导入项目2/2及三次真实冷启动健康复验通过；用户已明确没有真实 iOS 环境，验收继续 not_run，因此不标 done。只处理 T031，不启动后续任务。
- PRD：V1.1，SHA256 `672aa39151fdd34789fec44a430f66abc9469578d5148a8578f52c34ea3e41ff`；三端同期首发及原验收标准保持。

## 依赖选择与工作区保护

读取 coding README、通用指令、工程基线、任务卡/索引、PRD、验收说明、ADR/支持矩阵及已有报告，再核对实际存储、设计、记忆、上下文、运行映射和 IPC。适用目录没有 AGENTS.md 或 Git 元数据；没有用重置/清理代替差异核对。

开工依赖图的唯一 todo 可执行前沿是 **T031**：T018/T021/T027/T028 均 done；T030 为 implemented 且 contractReady=true，所用 ElementSelection、源码/页面映射和窄 IPC 已真实实现并通过本地契约验证，因此普通依赖政策允许使用，外部缺口继续继承。T011 仍受 T010.contractReady=false 限制；T045/T066 全部前置 done 门槛均未满足。选择依据不是编号。

开工保存793份文件哈希和逐文件副本到 `C:\Users\hdl\EveryoneCode-T031\source-backups\2026-10-20T13-50-29-017Z`，见 [kickoff.json](../../../artifacts/evidence/T031/kickoff.json)。每轮标准验证对源码和根清单做前后指纹核对，并保护此前所有任务的证据字节。原用户代码未整体还原；没有升级依赖版本、推送远端或操作生产服务。任务索引仅允许改 T031 的 status、contractReady、report。

## 实际交付与集成

1. [AnnotationCenter](../../../packages/annotations/src/index.ts) 复用真实 LocalStore/SQLite、Annotation/EntityRef/ElementSelection/SourceLocation。项目、功能、页面、元素和接口可编辑正文、处理状态、问题记忆，查看作者、创建时间、来源和不可变版本。expectedVersion 与项目 revision/CAS 防止覆盖；物化对象和备注同批事务提交。创建 ID 可读回核对，重复请求不重复创建。
2. 核心模型增加可选 `annotationInfo.schemaVersion=1` 和页面/元素的 `designOrigin`。设计沿用原 UUID 和文档版本，当前成员列表决定可用性；删除的旧投影不能冒充可绑定对象。同名替换不会接管备注。显式重绑记录旧引用、原设计/运行观察及原因，保留作者、创建时间、来源和历史。旧资料可读；未知字段/未来版本拒绝写入。
3. [右侧对象面板](../../../apps/desktop/src/renderer/features/inspector/annotation-panel.tsx) 提供目录、正文/状态、目标/创建 ID、进度、错误、历史、待关联、显式重绑、问题引用、功能/页面关系、关联图、相关记忆/文档及共享实例影响。设计器与 Web/Android/iOS 运行面板均有跳转入口；草稿阻止隐藏属性区、切换范围和相邻模块写入。
4. 普通源码的运行观察不要求伪造稳定元素 ID。没有可靠身份时，可选择同端页面，或显式“登记普通源码的页面检查范围”，保留实例和源码为 pending 备注；登记只是用户声明逻辑范围，不生成应用页面或推断路由。无页面时 Android/iOS 仍可传入实际原始观察。后端核对身份、项目、端和页面一致性；没有目标也可编辑待关联记录。
5. `feature_page` Relation 支持多对多、幂等关联和归档解除。图中展示名称/短 ID、项目成员、元素所属页、已有上下游、适用记忆与文档。单对象不会经项目成员边展开整个项目。五类记忆沿用 MemoryCenter 的确认/排除规则；没有创建第二套上下文检索。
6. 共享设计定义显示真实页面、插入实例与嵌套路径；运行入口另显示当次真实 DOM/Inspector 的同源实例清单。运行 ID 不是永久身份；截断快照明确提示。共享模板在第二页面的合法实例也可保留其实际页面引用；设计路径不算原生运行证明。
7. 外部源码按当前根目录、相对路径、非链接文件和 SHA256 核对。删除、归档、映射丢失、文件或来源无法核对进入待关联，保留原文。经过适配器可靠重分析、同一稳定身份且当前文件哈希通过时，继续关联原 ID。T020 自动检索、显式增加/固定和发送前检查均排除 pending；备注不会自动升为长期记忆。
8. Web 可靠选择登记真实原映射 ID；旧预览备注从 Annotation 同步正文/版本。Vite 成功变换时同步已登记元素的源码版本，即使当前选择已清空，也不会因 HMR 留下旧哈希；保留用户名称/资料，删除映射不改绑。Android/iOS 页面映射忽略过时设计投影，以当前设计成员为准。
9. main/preload/storage worker 统一 `annotations.execute`，校验登记窗口、主 frame、产品 URL、参数数量、当前 scope 和响应关联。renderer 只获得窄协议；凭据过滤和问题引用范围检查沿用现有服务。
10. 加载时锁定输入，冲突/断连/超时/取消保留草稿。先读原 ID/历史再采用最新版本；取消不保证撤回事务，不自动重放结果未知请求。强制退出只保证已提交内容。容量超限明确拒绝，不返回不完整结果冒充成功。

具体使用、容量及恢复见 [annotations-v1.md](../../architecture/annotations-v1.md)。关系展示基于已有引用，不提前冒充 T032/T033 的语义提取。

## 验证与实际证据

复现本地聚合：`pnpm install --offline`，`pnpm verify:task -- T031 --strict-external`。每轮独立保存 `runs/<UTC>-verify`。严格模式因 Apple 必验缺口应非零退出；不能把本地全部 exit 0 说成完整验收通过。

| 检查 | 实际结果与证据 |
| --- | --- |
| 修复验收时完整冻结源码验证 | [Android 修复后串行轮通过](../../../artifacts/evidence/T031/runs/2026-10-21T02-05-16-941Z-verify/verification.json)：lint、typecheck、build、67/67契约/消费者及7个真实 Electron UI阶段，共11阶段全部 exit 0；当轮645份源码/根清单前后相同，15,284份前序证据哈希保持。[严格命令实际返回2](../../../artifacts/evidence/T031/android-boot-repair/verification-exit.json)，externalResult=incomplete，保留 iOS 缺口。[修复前66项通过轮](../../../artifacts/evidence/T031/runs/2026-10-21T01-19-06-845Z-verify/verification.json)与所有失败轮继续保留；后续并行改动上的检查单列，不能沿用本轮声称当前全工作区已通过 |
| 新增待关联契约专项 | [4/4通过](../../../artifacts/evidence/T031/runtime-pending-contracts-2.log)：三端、无伪造元素、上下文排除、原始来源、编辑、重绑、范围/平台/重复 ID/CAS 拒绝 |
| 真实 Electron 备注 UI | [8/8通过](../../../artifacts/evidence/T031/ui-runtime-pending/annotations-smoke.json)：三端设计保存/改名、页面范围草稿及登记、竞争冲突、图展开、删除同名替换与重绑、完整重启、实际 IPC 断连 |
| 真实 Web | [本轮9/9通过](../../../artifacts/evidence/T031/actual-web-attempt-5/preview-web-smoke.json)，进程 exit 0；实际 Vite、隔离 WebContentsView、可信 Chromium 输入和实际 HTTP 业务服务。统一备注、同源实例、HMR/刷新、删除待关联、无映射 Shadow 备注/无目标编辑、真实 POST/403、隔离边界、完整重启和 IPC 断连均验证 |
| 真实 Android 生成项目 | [第三轮备注功能3/3通过](../../../artifacts/evidence/T031/actual-android-attempt-3/android-annotations.json)，进程 exit 0、actualSourcesFrozen=true；实际 API36 x86_64 模拟器、VM/Inspector、Dart AST、Electron/SQLite。选择保存、刷新/改名/增量生成后原生重跑、客户端重启保持来源均验证，但原生帧含 System UI ANR。[第四轮](../../../artifacts/evidence/T031/actual-android-attempt-4/android-annotations.json) 再次真实保存备注，并取得无弹窗 UI 树/原生帧，第二次启动却未在限定时间得到 boot_completed，整体 failed、actualSourcesFrozen=false，不能作为整轮通过 |
| 真实 Android 普通导入项目 | [第三轮2/2通过](../../../artifacts/evidence/T031/actual-android-imported-attempt-3/android-annotations.json)，进程 exit 0、actualSourcesFrozen=true。真实目录复制导入、Android VM/Inspector/AST、实际 Electron 页面范围登记和 pending 备注、刷新及完整重开保留来源，无虚构元素。系统 ANR 曾实际出现，核对真实 UI 树后只点击已观察到的 Wait，原 XML 保留；恢复后 XML 与原生帧复核无弹窗，不算作从未发生故障 |
| 专用 Android AVD 对照复验 | [第二次驱动实际运行 failed](../../../artifacts/evidence/T031/actual-android-isolated-attempt-2/android-annotations.json)，进程 exit 1。新建独立 API36 AVD，实际日志确认 Google SwiftShader，3GB/4核及强制冷启动；原 AVD 未改。真实 ADB 已连通，但[120秒观察](../../../artifacts/evidence/T031/actual-android-isolated-attempt-2/before-run-1792546953241-boot-observations.json)内始终未得到 boot_completed=1，应用验收未开始，也未执行 Wait 恢复。原 failed/actualSourcesFrozen=false 记录保持；[独立交接复核](../../../artifacts/evidence/T031/native-continuation.json)另证645份最终源码未变、SQLite 自有任务 cancelled、自有模拟器进程与 ADB 设备均已消失 |
| Android 修复后生成项目 | [本轮3/3通过](../../../artifacts/evidence/T031/android-boot-repair/generated-3/android-annotations.json)，[进程 exit 0](../../../artifacts/evidence/T031/android-boot-repair/generated-3/host-exit.json)、actualSourcesFrozen=true。真实 API36 VM/Inspector/AST、原生元素选择→面板→SQLite、设计改名/增量生成后的第二次冷启动与原生重跑、客户端完整重启均通过；两次 boot ID 不同，启动前后无系统 ANR/崩溃、启动动画停止，未点击 Wait |
| Android 修复后普通导入项目 | [本轮2/2通过](../../../artifacts/evidence/T031/android-boot-repair/imported-3/android-annotations.json)，[进程 exit 0](../../../artifacts/evidence/T031/android-boot-repair/imported-3/host-exit.json)、actualSourcesFrozen=true。第三次真实冷启动，实际 Flutter 控件源码选择、显式页面范围、pending 备注及刷新/完整重启保持原始来源；没有伪造稳定元素 ID，启动前后均无 ANR，未恢复弹窗后冒充正常启动 |
| 后续并行改动上的当前消费者 | [3阶段通过](../../../artifacts/evidence/T031/android-boot-repair/current-integration-1/verification.json)：Android/备注契约、Android 真实 Electron 入口、备注真实 Electron UI；655份当前源码前后冻结。与原生通过清单相比有28份后续变更，5处 Android 修复源码仍逐字节相同。该检查不冒充新的原生运行或当前全工作区回归 |
| iOS 原生联合验收 | **not_run**；缺少已认证 macOS/Xcode/设备或模拟器环境，不以协议服务器/设计画布/Flutter Tester 替代 |

共享组件双页面另有[补充代码](../../../artifacts/evidence/T031/shared-selection-check.mjs)和[结果](../../../artifacts/evidence/T031/shared-selection-check.json)：真实设计展开、源码哈希和 SQLite；选择为标明的契约输入，nativeRuntime=false，不算原生通过。

修复前 Android 第三轮生成项目与当时冻结源码只差 `tests/e2e/preview-web-smoke.mjs` 的连接等待修正；普通导入第三轮与当时冻结清单一致。此次修复又改变了5处 Android SDK 环境传递/启动参数及对应回归源码，不能把旧原生结果称为当前完整源码的复验。修复后的两类原生流程均使用 `2026-10-21T02-05-16-941Z-verify` 的同一645份清单并通过前后哈希守卫；Web 生产实现未改，当前完整本地轮另行重跑其消费者。执行脚本、原生帧视觉复核和哈希另存，不更改历史 failed 结论。

可视证据：[删除后显式重绑](../../../artifacts/evidence/T031/ui-runtime-pending/annotation-explicit-rebind.png)、[同源真实运行实例](../../../artifacts/evidence/T031/actual-web-attempt-5/T031-actual-shared-runtime-observations.png)、[生成项目首次无弹窗原生帧](../../../artifacts/evidence/T031/actual-android-attempt-4/Android-native-frame.png)、[普通导入恢复后的原生帧](../../../artifacts/evidence/T031/actual-android-imported-attempt-3/Android-imported-native-frame.png)。后两张为实际 ADB PNG，已通过 view_image 检视；[视觉复核与原图哈希](../../../artifacts/evidence/T031/native-frame-visual-qa.json)不声称第四轮重启已通过。

### 已发现并修正的失败

所有失败轮次保留，未删除用例或降低原断言：

- 首轮真实 UI 暴露编辑版本异步加载覆盖刚输入内容，已锁定加载期间输入；[失败](../../../artifacts/evidence/T031/ui-attempt-1/annotations-smoke.json)与后续通过记录均保留。
- 首轮聚合65项中64通过：新增失效检查改变 T020 原源码版本错误的优先顺序；调整顺序后同时保留两项检查。对象键收窄、映射字段被删除、跨 scope 选择亦有专项验证。
- 多轮阶段全部通过但期间仍修改源码，冻结守卫如实将 localResult 记 failed。历史有效冻结轮 [2026-10-20T14-32-47-055Z](../../../artifacts/evidence/T031/runs/2026-10-20T14-32-47-055Z-verify/verification.json) 为当时源码11阶段/65项通过；新增改动必须使用本轮结果，不能挪用旧结论。
- [真实 Web 第二轮](../../../artifacts/evidence/T031/actual-web-attempt-2/preview-web-smoke.json) 暴露未选中元素在 HMR 后的旧源码哈希；修复实际 transform 同步后第三轮7项通过。本轮新增共享实例/待关联 UI 后再复验。第四轮读到 HMR 的中间空快照，补充验证等待完整 DOM 恢复，所有边界断言保持。
- [Android 第一轮](../../../artifacts/evidence/T031/actual-android/android-annotations.json) 已经真实选中并保存备注，但生成器正确拒绝仍有运行任务的项目；验证流程修正为确认应用和自有模拟器任务均终止后再增量回写，没有绕过项目运行保护。
- [Android 第二轮](../../../artifacts/evidence/T031/actual-android-attempt-2/android-annotations.json) 的真实选择保存、改名/增量生成/原生重跑和客户端重启均通过，但并行修改源码触发指纹失败，整体仍 failed。本轮冻结后重跑，不能把该轮直接改成 passed。
- 第三轮的 VM/备注断言和源码指纹均通过，但人工查看原生帧发现模拟器 System UI 的 ANR 对话框；该帧原样保留，不作为无故障设备画面。补充检查实际等待 boot_completed、核对 Android UI 树的系统 ANR/崩溃对话框，记录真实恢复和第四轮失败；没有修改图像掩盖弹窗。
- [普通 Flutter 首轮](../../../artifacts/evidence/T031/actual-android-imported-attempt-1/android-annotations.json) 已真实保存 pending 备注，但验证脚本把选择前对象组的运行 ID 当作选择后 ID，断言 failed。实际 Inspector 会 disposeGroup 后重新分配临时 ID；验证修正为严格核对返回选择中的 selected、原源码哈希和控件 anchor，并为每轮新备注使用唯一正文标记，避免拿上一轮记录充数。产品不将这些临时 ID 当成稳定元素身份。
- 冻结轮 `2026-10-21T00-50-22-521Z` 的源码及前序证据守卫均 true，前7阶段通过，但旧 Web UI 消费者在连接初始化尚未结束时立即读取，返回 INTERNAL，整体 failed。消费者测试现等待实际连接按钮完成操作后再读，原 DOM/业务/源码断言保持；仅改该测试文件，生产源码未变，必须再跑完整聚合。
- 普通 Flutter 第二轮在应用启动前的设备健康检查未取得实际 UI 层级 XML，整体 failed；保留诊断，补充有界重试并使用 shell 可写的 `/data/local/tmp`，不会用空 XML 当作“没有弹窗”。
- 专用 AVD 复验没有解决启动故障。先从真实日志发现 OpenGL 回退警告，再用同一已安装镜像创建 T031 独立 AVD；实际日志确认 SwiftShader 后仍在 boot_completed 健康门槛失败，因此该警告不能被当成已证实的单一根因。首次创建命令缺少工具目录 JVM 参数、首次驱动读取脚本路径失败的记录也保留；修正验证工具后才真正启动设备，没有把启动前失败算作原生功能结果。

## 尚未通过及继承的验证

T030/T029 的认证 macOS/Xcode/iOS 模拟器/设备，真实运行选择、备注刷新/改名、原生构建/签名和 Apple 故障路径继续 not_run。本次复查 Windows 进程及根 `.env` 的指定键，均没有 `EVERYONECODE_IOS_VERIFY_CONFIG` 或 `MACOS_RUNNER_URL`，见[只记录布尔值的复核](../../../artifacts/evidence/T031/apple-environment-check.json)；没有读取或输出其他凭据。用户随后明确答复“没有”，[本轮交接](../../../artifacts/evidence/T031/native-continuation.json)记录该答复；不重复索取、不用协议场景补写原生通过。

生成项目第四轮、专用 SwiftShader AVD 与旧普通导入的故障/恢复记录继续保留；后续修复已在当前配置的 `EveryoneCode_API36` 上完成三次真实冷启动与两类应用的健康复验，当前 Android 项不再列为未完成。结果适用于本机 Intel Arc 140V、现有 API36 x86_64 镜像及已记录的 GLES 配置，不外推到其他 GPU、Vulkan 应用、ARM64 真机或 iOS。T031 自身仍须补齐真实 Apple 选择、备注刷新/改名验收才能改 done。

T028 已有 API36 原生与实际业务证据保持，本任务新增面板的原生复验单独记录。其物理 ARM64/USB、原生插件网络、生产签名边界继续继承。T007/T054 实际 PostgreSQL/账本、T055 自身真实渠道已通过的事实不撤销，不再误报 SDK/数据库未安装。

其余继承项保持：T026 最终 T046/T047/T050 共享消费者；尚未完成的真实邮件与 Google/GitHub/微信应用及回调（T010.contractReady=false）；Provider/Agent/上游完整外验；T041 真实 AI 提交建议、系统凭据管理器及外部私库认证；Windows 安装/更新/签名/新机器/云 CI；五类授权版本/导入样本；部署、运维恢复和商业支付输入；T005/T006/T017 已披露历史证据缺口。现有哈希保护不能重建已丢失字节。

源码/设计失配先重定位再显式重绑；结果未知先读同一创建 ID，不自动重放。损坏时保留 SQLite、journal、设计和备注历史，逐文件合并开工备份与用户后续修改，不整体还原或清空资料。T045/T066 的 all_done 发布门槛及三端同期首发要求保持。

## 最终交接核对

[handoff.json](../../../artifacts/evidence/T031/handoff.json) 核对原生复验当时的645份冻结清单、5处 Android 修复源码仍与通过轮一致、15,284份前序证据未改及 PRD 哈希。最终交接发现原生验收之后另有 T032/桌面入口/适配器/锁文件等并行修改，全部保留；当前消费者按655份清单另行通过检查，不声称全工作区仍等于原生通过清单。本次 Android 修复没有写入任务索引，T031 保持 implemented / contractReady=true；其他任务当前差异以交接的 concurrentTaskDeltas 如实记录，不整体还原。此前其余66项未变及首次登记15,282份证据的核对保存在[修复前交接副本](../../../artifacts/evidence/T031/android-boot-repair/source-before-verified/artifacts--evidence--T031--handoff.json)。当前交接保存历史补充结果、三次原生启动及原图指纹；当前编译产物另标明为并行集成后的制品，不冒充旧原生运行的二进制。T045/T066 的全部前置 done 条件仍不成立，此交付不代表三端首发验收完成。

此前独立 AVD 续验只补充环境对照，未改生产源码；其[前一交接](../../../artifacts/evidence/T031/handoff-before-isolated-avd.json)和[前一报告](../../../artifacts/evidence/T031/report-before-isolated-avd.md)另存。以下为用户明确要求修复 Android 后的新增工作，未启动 T032 或其他任务。

## Android 启动健康修复（2026-10-21）

实际诊断区分了三件事，未把主机 OpenGL 回退提示当成唯一根因：

1. [Vulkan 关闭对照](../../../artifacts/evidence/T031/android-boot-repair/diagnostic-1/result.json) 可以完成启动；[默认 Vulkan 对照](../../../artifacts/evidence/T031/android-boot-repair/diagnostic-2-vulkan-control/result.json) 再次出现真实 System UI ANR。日志显示即使默认特性文件为 off，Emulator 仍会自动启用 Vulkan；需要明确的用户覆盖值。
2. 仅写 `ANDROID_USER_HOME/advancedFeatures.ini` 不够。[窗口化失败轮](../../../artifacts/evidence/T031/android-boot-repair/diagnostic-3-configured-windowed/result.json) 的日志显示未加载该文件；显式传入 `ANDROID_EMULATOR_HOME` 后，[窗口化对照](../../../artifacts/evidence/T031/android-boot-repair/diagnostic-4-emulator-home/result.json) 才实际读取用户配置并得到最终 `gfxstreamFeature:Vulkan = 0`。因此修复 SDK 探测和受控启动器的配置目录传递。
3. SwiftShader 的启动通过仍不足以证明应用健康：[应用复验](../../../artifacts/evidence/T031/android-boot-repair/generated-2/android-annotations.json) 在备注保存后观察到系统 ANR，整轮 failed。随后取得[真实系统 ANR 记录](../../../artifacts/evidence/T031/android-boot-repair/diagnostic-5-host-gles/historical-system-app-anr.txt)：System UI Keyguard 服务执行超时约20秒，CPU总占用约90%，其中内核占用约81%，图形合成进程占用较高，主线程等待调度约15.7秒。切换本机 Intel 主机 GLES 后，[窗口化冷启动对照](../../../artifacts/evidence/T031/android-boot-repair/diagnostic-5-host-gles/result.json) 约28.4秒完成，后续真实应用整轮复验均通过。

代码修改限定为5个已有文件：

- [SDK 环境白名单](../../../tooling/android/environment.mjs) 支持显式 `ANDROID_EMULATOR_HOME`，仍不将 Provider/OAuth 等其他 `.env` 值注入验证工具。
- [SDK 探测](../../../packages/mobile-runtime/src/android/environment.ts) 保留独立模拟器配置目录，未设置时显式回退到 Android 用户目录。
- [Android 启动计划](../../../packages/mobile-runtime/src/android/service.ts) 把同一目录保存为已审核 argv 的 `-EmulatorUserRoot`，不从 renderer 接收任意命令。
- [PowerShell 启动器](../../../tooling/android/run-tool.ps1) 根据该参数设置实际 `ANDROID_EMULATOR_HOME`，兼容旧计划的 Android 用户目录回退。
- [消费者回归](../../../tests/runtime/mobile-runtime.test.mjs) 验证独立目录、默认回退、`.env` 显式覆盖优先级、已审核参数及无关环境不泄漏；当前合计67项全部通过。

本机 SDK 用户配置显式 `Vulkan=off`；实际验收 AVD 使用主机 GLES、3GB/4核和冷启动。原配置在[配置备份与首次改动](../../../artifacts/evidence/T031/android-boot-repair/configuration/configuration.json)及[主机 GLES 改动](../../../artifacts/evidence/T031/android-boot-repair/configuration/host-gles.json)中逐文件记录；没有清空 userdata、删除旧快照、升级 SDK 或修改根 `.env`。代码没有强制其他机器关闭 Vulkan。目录语义与排障参数参照 [Android 官方环境变量](https://developer.android.com/tools/variables)及[官方模拟器排障](https://developer.android.com/studio/run/emulator-troubleshooting)。

修复后复验脚本：[生成项目](../../../artifacts/evidence/T031/actual-android-repaired-generated-v3-check.mjs)、[普通导入](../../../artifacts/evidence/T031/actual-android-repaired-imported-v3-check.mjs)。从已有桌面入口审核/授权真实模拟器和 Flutter 任务；`sys.boot_completed` 仍须在原120秒上限内出现，额外检查 boot ID、启动动画、System UI PID、实际 UI 树和当前启动的 `dumpsys activity lastanr`。实际 Android 16 空 ANR 记录返回 `<no ANR has occurred since boot>`；[首次复验](../../../artifacts/evidence/T031/android-boot-repair/generated-1/android-annotations.json) 因验证工具只识别旧文案而 failed，修正为只接受两种明确的空记录格式，空值/未知/实际 ANR 均拒绝。该失败与后续真实 ANR 失败均原样保留。

原生画面已逐张用 view_image 复核：[首次真实备注](../../../artifacts/evidence/T031/android-boot-repair/generated-3/Android-native-frame.png)、[改名后原生重跑](../../../artifacts/evidence/T031/android-boot-repair/generated-3/Android-renamed-native-frame.png)、[普通导入控件](../../../artifacts/evidence/T031/android-boot-repair/imported-3/Android-imported-native-frame.png)，[视觉复核与 SHA256](../../../artifacts/evidence/T031/android-boot-repair/native-visual-qa.json)保存原图指纹。两类验证均 exact-source-frozen，三次 boot ID 不同，6次启动前/后健康检查均无 ANR；没有自动点击 Wait，没有增加启动上限，没有用 Flutter Tester/协议夹具或设计画布替代 Android。

[修复交接](../../../artifacts/evidence/T031/android-boot-repair/handoff.json)由[核对脚本](../../../artifacts/evidence/T031/android-boot-repair/finalize.mjs)复核实际结果、修复源码、旧证据、任务状态与进程清理。原生通过后检测到的并行修改触发了第一次最终守卫失败，该失败没有被改成“源码全都一致”；随后保留这些修改，补做当前 Android/备注契约及两个真实入口检查，记录新旧验证范围。实现和本机 Android 启动健康修复已交付，剩余真实 iOS 项继续 not_run。
