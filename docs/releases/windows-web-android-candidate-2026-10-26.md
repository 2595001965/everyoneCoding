# EveryoneCode Windows／Web／Android 内部候选与续作交接

日期：2026-10-26（Asia/Shanghai）；范围：**windows-web-android-v1 / 1.0.0**。原需求、全部任务／平台与暂停映射见[统一范围](windows-web-android-scope.md)和[机器清单](windows-web-android-scope.json)。**本记录是内部候选包与验收交接，尚未发布。**任务状态不因本文件改变，T045／T066 的当前纳入项门禁仍有效。

当前追加日期为2026-10-27（Asia/Shanghai）。下文早期07时快照、旧安装与当时pending描述保留其历史时点；当前包、实际安装、锁屏中断与续作以文末“2026-10-27当前候选与状态”及[检查点末尾](execution-checkpoint-2026-10-26.md)为准，不重复打开已经结束的旧picker。

## 早期已封存候选快照（历史记录）

以下两包来自同一个源指纹 **58db949c8da9553cb7d45bd775c68842b4d20a79168158609461928e35b0ea29**，实际工程构建退出0，459个编译产物。构建后又发现 Android 长期运行任务的真实心跳问题，后续可信退出诊断和监督路径仍在修复，因此这两个包是可追溯快照，不能代替最终修复后的制品。

| 制品 | 实际路径 | SHA-256 | 字节／状态 |
| --- | --- | --- | --- |
| Windows 初始内部包 0.1.0 | `C:\Users\hdl\ECRelease-20261026\0.1.0-2026-10-26T07-04-16-087Z\EveryoneCode-0.1.0-setup.exe` | `1963152fabe5b1d3a296e5be5984591042d92078b54533d86e3b75101e7d11ff` | 165427319；unsigned-internal |
| Windows 升级演练包 0.1.1 | `C:\Users\hdl\ECRelease-20261026\0.1.1-2026-10-26T07-10-02-960Z\EveryoneCode-0.1.1-setup.exe` | `e3eb986b5b0d83760389380d65bffbc8af61d62069a0e61ac136dffd8077db5a` | 165427318；unsigned-internal |

两包各1101文件重新读取与SHA校验一致、公开内容检查passed、范围声明含Windows／Web／Android与Apple暂停；两个payload仅`resources/app/package.json`版本不同。证据：[双包摘要](../../artifacts/evidence/T044/current-scope-native-2026-10-26T07-04-15-762Z/verification.json)、[逐文件重新核验](../../artifacts/evidence/T044/current-scope-native-2026-10-26T07-04-15-762Z/sealed-artifacts-audit.json)、[实际构建收据](../../artifacts/evidence/windows-web-android-v1/runs/2026-10-26T07-04-34-695Z-engineering.build/receipt.json)。这只证明记录快照的封装完整性，最终两包的安装／升级／卸载仍 **not_run**，签名和公开分发 **not_run**。没有下载或生产服务地址，不编造正式发布URL。

此前F:复制出现`UNKNOWN/-4094`、C:LocalCache深目录281字符导致makensis打不开模板文件，原日志保留。已提供`package-windows.mjs --output-root <绝对Windows目录>`，输出根resolve／realpath并使用全新version-stamp目录，存在即拒绝，不覆盖旧包；每包`output-location.json`保存默认／请求／实际路径，公开内容扫描及源码／产物守卫保持。短C目录解决本轮封装路径问题，未修改磁盘策略、系统长路径设置或防护。

## 早期真实Windows操作（历史记录，当前不再pending）

当前用户要求“重新打开”的自有安装验收使用较早快照 **f5afd5aa6de2338e5894973678e585ac52269ca4157c3ad990fd17d035422633**，与上表最终两包分开保留。原生安装exit0、Low安装器／目标／卸载器按预期21／22／21拒绝，运行中升级拒绝17，原路径沙箱启动、packaged 0.1.0和1101个已安装文件哈希通过。用户取消选择后原轮failed不回填；用户授权重新打开后复用了原安装／资料而未重装或重种。

- 当前精确安装：`C:\Users\hdl\AppData\Local\Packages\OpenAI.Codex_2p2nqsd0c76g0\LocalCache\Local\EC44-PajTVE\installed`。
- 原资料：同一LocalCache下`EveryoneCode-Acceptance\T044-installed-SqitIK\userData`，原项目／记忆／快照／额外源码均保留。
- 恢复观察PID：50752（再次操作前须按镜像路径及创建时间核对，PID不是永久身份）。
- 当前清单选择目标：`F:\code\program\everyonecode\artifacts\releases\0.1.1-2026-10-26T05-25-23-949Z\update.json`。
- 选择后在真实“安装未签名内部更新”确认框点“取消”，再按驱动`NATIVE_CLOSE_READY`正常关闭该精确窗口；驱动才执行原生直接升级、同路径重开、项目／记忆／快照／备份核对、再次正常关闭与卸载。

证据：[精确待办与恢复观察](../../artifacts/evidence/T044/current-scope-native-2026-10-26T05-16-48-135Z/pending-native-ui.json)、[原安装文件哈希](../../artifacts/evidence/T044/current-scope-native-2026-10-26T05-16-48-135Z/installed-payload-audit.json)、恢复目录`installer/ui-resume-2026-10-26T05-57-23-655Z`。原生computer-use helper在规定重试／重置后仍超时，已停止UI输入；不使用自造Win32 UI绕过，也不自动取消用户pending picker。当前没有已派发`update-attempt.json`，不能将状态未知的安装按“重试”重放。

**不能并行先卸载当前窗口**：升级清单选择是modal，强制关闭或卸载会打断用户pending操作，且安装器应拒绝占用中的EXE。可以独立核验包／安装文件哈希、注册读回和日志；这些已执行并保存。正常退出／卸载资料保留必须等当前picker／取消结果完成。若用户改为明确取消本轮验收，先通过真实UI正常退出并保存失败／取消事实，再核对精确自有注册和原生进程退出后运行其原生卸载器；不能默认停止其他Electron、删除资料或把强杀记为正常退出。

## 当时真实缺口与继续工作（后续变化见文末）

Apple专属iOS／远程macOS／Xcode／签名开发及验收暂停，原代码、资料与历史结果可读／导出保留；恢复需用户明确恢复范围且授权环境就绪。共享执行／认证／取消／unknown／恢复、Android和全部其他非Apple功能继续必验，不以Apple暂停排除整项。

用户“暂无，跳过，继续推进任务”表示暂不等待正式生产渠道、签名、真实登录等外部输入，继续独立开发；不是免验或passed。当前真实SMTP与Google／GitHub／微信授权、已定义范围内模型／工具／Git专项、正式签名／更新源认证、干净Windows／跨机、实际生产目标／域名／TLS／权限、部署和发布后访问须按最新收据逐项关闭。具体最新阻塞由[当前审计](current-evidence-audit.md)、T045／T066聚合报告列出，不能将本机PG／localhost／协议mock或本地包当真实发布。

当前Android再次出现guardian125且无目标X，已记录同步持久化回调约5950ms、心跳间隔6315ms；这代表真实运行失败／unknown，必须修复独立监督／持久化路径，保持3秒父死亡保护和目标退出守卫。[原生诊断](../../artifacts/evidence/T028/native/2026-10-26T07-30-25-395Z/host-exit-diagnostic.json)。此前执行内核10项、Web修复1项、账本12项、全局排查9项成功均保留各自快照，不能替代此长期原生场景。最终修复冻结后重跑受影响检查，重新build／双包／原安装全链校准。

## 当时命令与恢复方式（当前命令见文末及检查点）

现有picker等待中的驱动保持运行，不能同时启动第二份安装。已关闭而未派发更新的精确旧fixture可用下列入口恢复，先核对当前状态并保留原failed：

```powershell
node tests/reliability/resume-installed-ui.mjs artifacts/evidence/T044/current-scope-native-2026-10-26T05-16-48-135Z/installer artifacts/evidence/T044/current-scope-native-2026-10-26T05-16-48-135Z/initial-package.json artifacts/evidence/T044/current-scope-native-2026-10-26T05-16-48-135Z/upgrade-package.json
```

当前根修冻结后的最终校准从以下命令开始，所有非零退出保留，不自动把旧收据迁为passed：

```powershell
node tooling/verify-release.mjs full --check=engineering.build
node --use-system-ca --use-env-proxy tooling/release/package-windows.mjs --output-root C:\Users\hdl\ECRelease-20261026
node --use-system-ca --use-env-proxy tooling/release/package-windows.mjs --version 0.1.1 --output-root C:\Users\hdl\ECRelease-20261026
```

每次封包后立即把`artifacts/evidence/T044/latest-package.json`保存为本轮独立initial／upgrade JSON，核对同sourceHash／构建制品，公开内容检查及1101文件摘要；再经受控真实安装驱动验证。任务选择仍覆盖implemented、可解除blocked和过期done，不止寻找todo。

回退先停止新增调用并核对在途／unknown，保留精确请求ID、费用和任务历史；Windows正常退出后保存与旧版本匹配的私有一致备份，使用其兼容客户端与备份副本恢复到新资料目录，禁止直接降schema、手工改摘要或覆盖后续用户成果。源码／全资料用T043公开完整导出恢复；平台PostgreSQL按[一致恢复说明](../operations/recovery.md)恢复到新的隔离空库并逐表／账本核对，再执行有授权的切流。未知供应商结果和费用不归零、不盲重放。Windows安装器仅移除记录的程序payload，额外用户文件／userData／项目保留；失败时保留日志和目录，不通过递归删用户目录“清理”。详见[Windows运维](../operations/windows-client.md)和[环境交接](environment-handoff.md)。

实际上传／分发或部署成功、下载／安装或服务访问及发布后检查通过前，发布状态始终 **not_run／未通过**；不得将本次当前范围通过写成原三端全通过。

## 2026-10-26 后续状态追加

上述PID50752的窗口随后在选择步骤关闭，恢复轮于08:20:59 UTC保存`Target page/context closed`失败；其已打开原生进程句柄观察确认精确镜像退出0。原资料复用核对通过，升级／卸载没有执行，旧failed不回填。目前该轮不再是pending picker，安装／原资料仍保留；后续重新打开只按用户明确请求和受控恢复入口进行，不自动重放。正常退出子项已有这份事实，卸载资料保留可在确认无进程占用、无已派发更新后独立核对，但仍标not_run；若继续保留此fixture用于升级演练，不能先卸载后伪称是同一次完整升级。

Agent加密Responses预算已按[新契约](../architecture/responses-context-budget-v1.md)修复并37项冻结回归通过。五来源标准格式受控skill随后已获真实模型验证，主代理[重校收据](../../artifacts/evidence/windows-web-android-v1/runs/2026-10-26T10-01-31-421Z-skills.real-revalidated/receipt.json)复核397个消费者字节及全部实际call／源文件证据，保留原not_run／时间，没有追加收费请求；不将该结果扩大为所有原插件兼容。

独立监督内核已完成新增14项真实Windows回归，最终Android全场景仍由最新原生证据判定；本文件上表58db949c两包依然仅是其封存快照，新Agent／内核变更需要最终源码与制品校准，未发布结论保持。

## 2026-10-27当前候选与状态

以下是较新的实际内部候选，均位于 `C:/Users/hdl/ECRelease-final-20261026`，绑定14:17源码快照 `4a82f349c49f23361dfa49a93c6eea39b66c00849d484b6b7582cf567e8936f6`。它们晚于上方07时历史包，但早于可信记忆作用域和OAuth数据库时钟等后续修复；不是当前最新源码的最终已验版本。`final`只是本地目录名，不表示正式发布或全门禁通过。本次只读重新计算两安装包SHA与记录一致。

| 当前内部制品 | 实际路径 | SHA-256 | 字节／实际边界 |
| --- | --- | --- | --- |
| 0.1.0初始包 | `C:/Users/hdl/ECRelease-final-20261026/0.1.0-2026-10-26T14-26-07-073Z/EveryoneCode-0.1.0-setup.exe` | `28c98b06de2250b9316d69268f2ee538ca1e96d5826823fc218fdf96d09dc7e5` | 168699775；unsigned-internal，已实际安装该快照 |
| 0.1.1升级演练包 | `C:/Users/hdl/ECRelease-final-20261026/0.1.1-2026-10-26T14-29-22-339Z/EveryoneCode-0.1.1-setup.exe` | `6840ca33907003a17d89565a9e64fae331dedc7598422c1548b5fed06a433d0a` | 168699772；unsigned-internal，仅封包，当前GUI轮未派发更新 |

封包证据为[双包结果](../../artifacts/evidence/T044/current-scope-native-2026-10-26T14-26-06-222Z/verification.json)、[初始清单](../../artifacts/evidence/T044/current-scope-native-2026-10-26T14-26-06-222Z/initial-package.json)及[升级清单](../../artifacts/evidence/T044/current-scope-native-2026-10-26T14-26-06-222Z/upgrade-package.json)。每包1112文件，扫描未含已配置密钥／私有资料；该事实仅覆盖被扫描的精确快照，不推广到任意目录。

[实际安装记录](../../artifacts/evidence/T044/current-scope-native-2026-10-26T14-26-06-222Z/installed-fixture.json)已确认原自有测试安装经原生卸载保留旧数据库、源码和额外文件，新0.1.0安装于 `C:/Users/hdl/EC44-Final-20261026/installed/EveryoneCode.exe`，注册版本0.1.0、1112个payload文件SHA匹配。继续使用原测试资料目录 `C:/Users/hdl/AppData/Local/Packages/OpenAI.Codex_2p2nqsd0c76g0/LocalCache/Local/EveryoneCode-Acceptance/T044-installed-SqitIK/userData`，没有触碰默认用户产品profile，也没有重种原project／memory／snapshot。上方旧 `EC44-PajTVE` 路径是历史安装，不再作为当前程序入口。

[包内Android真实证据](../../artifacts/evidence/T028/packaged-client/2026-10-26T14-45-22-137Z/installed-android-evidence.json)为3／3 passed：正常已安装主进程读取profile SDK、不注入开发SDK环境，从零AOT生成；包内Windows JobObject helper执行Flutter pub／analyze；实际Android运行与原生AOT支持的稳定Dart映射。1112文件SHA前后保持；该轮PID53892经正常WM_CLOSE退出0、未强杀、未用main debugger。这是确定的安装快照及三个消费者通过，不替代后续记忆／OAuth修复、完整Android场景、升级／回退／卸载、生产签名或发布。

## 最新原生GUI中断与准确续作

后续[GUI轮失败](../../artifacts/evidence/T044/current-scope-native-2026-10-26T14-26-06-222Z/native-gui-2026-10-26T15-22-34-165Z/failure.json)遇Windows锁屏，官方工具截图已保存，技能要求停止并请用户自行解锁；用户问题尚待回复。本轮没有发送原生输入，选择／取消观察超时exit1；PID47420随后已不存在、session.clean=false，不宣称正常退出，也不猜测进程消失原因。`update-attempt.json`不存在，更新未派发，不能重放未知安装。

[中断后只读保全核验](../../artifacts/evidence/T044/current-scope-native-2026-10-26T14-26-06-222Z/native-gui-2026-10-26T15-22-34-165Z/interrupted-preservation.json)确认原project、memory、snapshot与源码均未变化，原资料未重种；失败和锁屏截图均保留。只有收到用户解锁回复并重新观察唯一精确安装窗口后，才能按现有受控入口续作：

```powershell
node artifacts/evidence/T044/windows-gui-handoff.mjs artifacts/evidence/T044/current-scope-native-2026-10-26T14-26-06-222Z/native-gui-2026-10-26T15-22-34-165Z
```

不再沿用上方07时旧picker等待／恢复命令，不绕过锁屏、不取消用户操作、不修改系统保护、不覆盖原资料。当前完整升级交接、取消确认、回退、最终卸载保留仍未验完；原安装和Android通过不能代替它们。最新进程／窗口状态、资源压力及下条可执行命令以[执行检查点末尾](execution-checkpoint-2026-10-26.md)为准。

## 当前已通过能力与剩余发布输入

模型已安全配置，不能再列“未配置模型”或“没有Android环境”为当前阻塞。真实[Memory9](../../artifacts/evidence/windows-web-android-v1/runs/2026-10-26T16-14-41-510Z-memory.extraction-revalidated/receipt.json)、[Agent3](../../artifacts/evidence/windows-web-android-v1/runs/2026-10-26T16-14-43-083Z-agent.tools-revalidated/receipt.json)、[MultiAgent7](../../artifacts/evidence/windows-web-android-v1/runs/2026-10-26T16-14-45-274Z-agents.real-revalidated/receipt.json)、[Skills5](../../artifacts/evidence/windows-web-android-v1/runs/2026-10-26T16-14-46-735Z-skills.real-revalidated/receipt.json)通过记录已按实际消费者闭包零新模型调用重校，本次来源／证据SHA复核匹配；原调用时间与失败均保留。五来源实际导入各5场景已有passed记录，详见[环境交接当前表](environment-handoff.md)；其旧广源码指纹因后续OAuth／测试夹具变化仍需门禁重校，不把已实现且实跑成功的导入写成缺功能或自动回填当前passed。受控标准来源skill与任意原插件兼容边界分开。

实际多Agent合并／回归及14底层请求去重已验证，供应商实际价格／invoice和历史unknown仍未闭合，不能称外部收费已核账。仍缺真实邮件／Google／GitHub／微信授权、授权Git远端及系统凭据边界、Windows正式签名／分发更新源、干净／异机验证、生产主机／域名／TLS／权限、异机灾备与实际发布后访问。用户已要求“暂无，跳过，继续推进任务”，故暂不等待这些输入、继续独立任务；对应验收仍未通过，不购买／猜测资源或当作豁免。

Apple专属继续暂停；无Git事实保持。最后源码冻结后仍须新包与受影响验收、完整工程／联合门禁及实际分发部署。当前无正式下载／生产服务地址、未发布；不能将内部包、已安装快照、localhost或部分当前子项通过写成全scope或原三端全部完成。
