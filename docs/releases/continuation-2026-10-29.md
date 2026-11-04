# 2026-10-29 非 Apple 续作验收记录

范围 `windows-web-android-v1/1.0.0`，源码版本 `0.1.0`。**未发布**；无正式下载或服务地址。Apple 专属功能及验收继续暂停，81 个子项单列保留。

## 实际变更

发现安装版生成页面的 API 使用独立端口，而隔离预览只允许前端来源，导致真实业务请求被阻止。新增“允许的后端地址”输入：用户明确填写最多四个 HTTPS/本机 HTTP origin，仅对这些来源开放 Fetch/XHR。默认隔离、脚本/frame/导航限制、CORS 和产品 IPC 边界保留。

策略测试 3/3 通过；真实 Chromium 回归证明默认后端阻断、授权后 GET/POST 成功、跨源 frame 仍被阻断。当前 T027.ui [收据](../../artifacts/evidence/windows-web-android-v1/runs/2026-10-29T01-06-49-756Z-T027.ui/receipt.json)退出 0。

## 安装版联合业务证据

- [Web 生成](../../artifacts/evidence/current/joint-installed-20261029/web-generated-3/codegen-web-smoke.json)：7 项通过，涵盖生成、运行/后端、校验/权限错误/取消/重试、局部回写保留手写代码、构建和重启。
- [Android 生成](../../artifacts/evidence/current/joint-installed-20261029/android-generated-2/flutter-smoke.json)：5 项通过，涵盖依赖、分析、组件交互、局部回写、冲突保护和重启；该轮不冒充原生设备/模拟器发布验收。
- [安装版实际业务](../../artifacts/evidence/current/joint-installed-20261029/web-business-fixed-4/verification.json)：实际 DOM 源码定位、元素备注、页面记忆和授权后真实 POST/SQLite 读回通过；该脚本随后导出等待失败，整体仍保留 failed。
- [完整资料导出及恢复目录](../../artifacts/evidence/current/joint-installed-20261029/web-export-3)：实际完成导出/恢复，脚本随后重启等待失败，旧失败保留。此前自有预览任务被明确取消，无模型重放。
- [原生恢复补验](../../artifacts/evidence/current/joint-installed-20261029/native-recovery/verification.json)：普通安装入口重启后读取恢复项目、页面记忆和一致源码哈希；通过真实窗口关闭，退出码 0。没有主进程调试器，没有生命周期替换。
- [真实模型三阶段](../../artifacts/evidence/current/joint-installed-20261029/web-generated-workflow-2/workflow-external.json)：需求、Web/Android 界面、技术方案生成/确认通过；原轮因空项目固定任务数假设而整体 failed，原记录保留。后续[安装版重启核对](../../artifacts/evidence/current/joint-installed-20261029/native-workflow/actual-restarted-workflow-plan.json)证明三确认、计划覆盖/依赖、accepted=0；[原请求记录复核](../../artifacts/evidence/current/joint-installed-20261029/native-workflow/model-provenance.json)无新模型请求。该补验会话的正常关闭等待超时，仍保留 [failed](../../artifacts/evidence/current/joint-installed-20261029/native-workflow/failure.json)，不宣称该会话正常退出。

首轮连接中断的 unknown 请求保持原状态；未重放、未回填免费或成功。默认产品 profile 未改动。所有运行数据均为自有隔离验收项目。

## 工程与制品

当前源码全测 **662/662 passed，0 failed/cancelled/skipped/todo，退出 0**。[收据](../../artifacts/evidence/windows-web-android-v1/runs/2026-10-29T03-05-40-891Z-engineering.test-direct-record/receipt.json)绑定实际命令、进程创建时间、完整源码指纹和真实终端摘要；终端日志仅保存尾段，未声称全量 stdout。

新未签名内部安装包：[EveryoneCode 0.1.0](../../artifacts/releases/0.1.0-2026-10-29T00-49-04-669Z/EveryoneCode-0.1.0-setup.exe)，168702566 字节，SHA-256 `8687014fc3b7e36afa5fab8f472171323349533e0c6390b70cfa537e7b29b365`。实际安装目录 `C:\Users\hdl\EC44-Final-20261026\installed`；1113 载荷文件一致，既有用户数据库/源码/标记哈希未变，见[安装证据](../../artifacts/evidence/current/joint-installed-20261029/new-installed-payload.json)。这是内部验收包，未上传/分发或部署。

## 当前门禁与剩余工作

03:30 UTC 的严格聚合：T045/s1 当前 19/133 子项通过、114 阻塞，57 Apple 暂停；T066 当前 19/196 子项通过、177 阻塞，81 Apple 暂停，releaseReady=false。该时点包含后续源码变化使历史宽闭包收据过期的检查，不能把早先 91 passed 继续当作本版本当前结果。本轮剩余本地复验正在逐项更新独立收据，最终数字以当前机器聚合指针为准。

仍需关闭四个 `joint.*` 完整机器收据、受影响外验的当前源码复验，以及真实邮件/Google/GitHub/微信、授权 Git 远端、供应商对账、Windows 签名/干净机/物理故障、生产主机/域名/TLS/灾备和实际分发。用户确认本轮暂无新增正式配置，不构成豁免；不得据本地包或上述子项成功宣称已发布。

续作：沿用 `artifacts/evidence/current/joint-installed-20261029/` 的同一项目及不可变原始记录，不重放 unknown。`node tooling/verify-release.mjs full --run-local --strict-external` 会跳过仍有效的 passed 收据；之后执行 `node tooling/verify-task.mjs T045 --strict-external`、`node tooling/verify-task.mjs T066 --strict-external` 和 `node tooling/release/sync-scope-status.mjs`。发布必须等待当前范围门禁真实通过及具体渠道/权限就绪。


## 当前最终快照（2026-10-29）

87/107检查passed，3failed，17not_run；UI 61/61当前通过。196个纳入验收子项127通过、69未闭合；81个Apple子项单列暂停。releaseReady=false，未发布，无正式下载/服务地址。

失败检查：workflow.model、debug.model、agents.real。未验或旧证据失效：auth.mail、auth.google、auth.github、auth.wechat、git.remote、billing.reconciliation、windows.installed、windows.clean、windows.signing、windows.fault、operations.production、operations.recovery、distribution.published、joint.web.generated、joint.web.imported、joint.android.generated、joint.android.imported。

当前通过的新证据还包括Android原生8项、生成业务完整恢复5项（复用4个成功子项，仅续验恢复）、API原生5项（明确原生地址规则后真实生成修正候选，复用3个成功子项，仅续验恢复/构建）、原生语义改名与跨资料恢复4项、61组UI，以及受现有系统代理与标准Node代理选项支持的真实官网价格同步。此前连接unknown、错误API地址分支、VM超时和原生关闭等待超时全部保留，没有重放或写成通过。

完整171需求/21AC/4NFR机器审计：[final-audit.json](../../artifacts/evidence/current/joint-installed-20261029/final-audit.json)。本轮变更、制品、原始证据与精确边界见[续作记录](continuation-2026-10-29.md)。剩余外部输入仍为真实邮件/OAuth/微信、授权Git远端、供应商核账、签名/独立Windows环境、生产主机/域名/TLS/灾备和分发渠道；工作流/Debug/多Agent真实模型欠项、当前包完整安装升级外验及四组joint完整收据继续跟踪，不把分散子项冒充完整通过。


## 精确剩余失败与制品交接

工作流的技术阶段请求因connection进入unknown，已确认的需求/界面保留；Debug页面/功能/全局/恢复四项通过，失败记忆阶段的真实模型响应含不支持字段proposal.failureMemory而被契约拒绝；多Agent并发首阶段收到供应商流内错误，其余六个场景未运行。上述三项均继续阻止发布，不能用UI协议样本或其他成功模型调用代替。原始记录与链接见[remaining-failures.json](../../artifacts/evidence/current/joint-installed-20261029/remaining-failures.json)。下一轮应使用受校验的阶段续验入口保留已通过阶段，核对供应商unknown请求与用量，不盲重放旧请求，也不放宽schema。

[制品清单](../../artifacts/evidence/current/joint-installed-20261029/artifact-inventory.json)列出Windows安装器、Android业务样例APK、本地Web样例、平台API与门户编译目录及适用哈希。APK为模拟器联调业务样例，非EveryoneCode独立Android客户端；签名/服务部署/公开分发仍未执行。源码无Git元数据，以源码和编译清单指纹定位本轮。

回滚/恢复按[Windows客户端说明](../operations/windows-client.md)及[平台恢复说明](../operations/recovery.md)：正常退出并保留匹配的私有备份、SQLite和原始unknown记录，使用已核验兼容安装器或公开资料恢复；不删除用户资料、不手改schema/哈希，不重放未知远程副作用。本轮没有正式发布，因而没有生产发布后的健康检查或线上回滚成功声明。
