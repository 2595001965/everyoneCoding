# T041 验证过程

- 初次类型检查发现 JobEvent.payload 需检查 JSON 形状，schema 派生字段 readonly 及 React useRef 必须有初始值；已修复，后续检查通过，不改共享实体契约。
- attempt-1 本地用例的 180 秒时间上限不足。真实 Windows Job Object helper 每个 Git 作业约 3 秒，完整本地远端流程实际约 273 秒。超时导致后续测试与尚未收尾的用例并发，终止了自己创建的测试进程树；没有操作用户目录。attempt-2 保留日志，改为合理执行时限，产品命令 30/120 秒上限没有改变，验收断言没有降低。
- 首次 UI（attempt-1-ui）及 attempt-2 单元验证实际发现 stash --include-untracked 后未跟踪文件仍在工作区，导致恢复计划被拒。独立复现位于 artifacts/runtime/T041-stash-probe-b6c670c4-2142-45b2-b27f-bfd1b7858568：git --literal-pathspecs stash push --include-untracked 退出 0，但 status 仍含 new 中文.txt。修复为仅文件类命令添加 --literal-pathspecs，并在贮藏后再次确认工作区干净才允许后续分支命令。原失败 JSON、截图与日志保留。
- 隔离测试仓库显式 core.autocrlf=false，避免本机全局行尾转换影响逐字节恢复断言；生产仓库不改 core.autocrlf。foreign-window 自动化补齐 await executeJavaScript，避免 finally 在检查返回前销毁窗口；来源拒绝断言保持。
- 最终标准聚合与新增非快进推送/真实合并冲突、脱敏分片验证另行记录；未用协议测试服务冒充真实模型认证或调用。
- attempt-3-aggregate 暴露源码租约查询在身份级范围调用 projectManagement，导致 T006 新建项目被拒。修复为无 projectId 时不读取项目配置；原 T006 全部断言保留。
- attempt-4-aggregate 暴露标准 workspace 内层 Node test 编排仍使用 180 秒总上限（外层 Git 清单已延长），中断了仍在执行的真实 Git 用例。将实际标准测试与验证器的 test 阶段时限统一为 20 分钟；单个产品 Git/HTTP 命令的超时、取消、进程树包含与验收断言均不放宽。已保留聚合与测试日志。
- attempt-5-aggregate 74 项中 73 项通过；AI 消费者在发出前被 saveSchema 拒绝，因为 task 没有额外 body 字段。改为已有 document.body 与关联 task 同批事务保存意图和结果，不修改公共实体契约。AI 用例改用独立真实 Git 仓库并补齐失败响应输出、任务/文档结果断言；ai-followup 专项 1/1 通过，真实模型仍 not_run。最终标准聚合重新执行，跨身份源码租约专项也纳入标准测试。
- 补充反向目录锁诊断发现 T006 本来就拒绝删除被另一个受管理项目引用的同根目录；无法进入假设中的删除确认竞态，没有修改生产代码。source-lease-duplicate-root-diagnostic.log（原命名 source-lease-reverse-before-fix.log 也保留）记录该实验的前提失败。专项分别断言 Git 运行中的拒绝原因和 Git 取消后原有重复目录保护的拒绝原因，source-lease-test.log 最新 1/1 通过。
- 完整回归运行期间补齐历史 SSH/其他 URL 内嵌密码脱敏，保持无密码 SSH 用户名可用。重新编译 runtime，真实仓库探测/跨分片 Node 输出/SQLite 专项 ssh-redaction-test.log 1/1 通过，未把样本密码放进进程 argv。该新增专项不在已启动的标准文件列表中，单独保留证据；最终构建、runtime 后续回归和静态检查使用更新后的实现。
- 最后一轮标准测试 75/75、前十项检查通过；engineering-smoke 的精确 bridge 白名单漏加 git，原聚合 CLI 退出 1，保存在 attempt-6-aggregate。补齐白名单，Node/foreign/window/沙箱拒绝断言不变。随后工程专项的浏览器恢复请求超时，失败截图、请求记录和日志保存在 attempt-7-engineering。把取消样本改为实际 Fastify HTTP 请求等待/释放并记录初始/恢复端点请求，没有放宽断言或产品超时；工程专项完整通过。finish-git-verification 退出 0，保留前十项实际通过结果并合入工程重跑通过，90 份当前制品前后哈希相同；未宣称再次完整聚合原生退出 0。
- 第一轮通过的长面板截图存在滚动容器裁切。只修改截图采集，改为滚动至 Git 标题并截取实际窗口；git-visual-check 第二轮 6/6 通过，恢复及重开窗口已实际查看，旧截图保留。最终 lint/typecheck、90 份制品哈希、T045/T066 all_done 拒绝及前序证据/任务索引审计通过；真实 AI/外部凭据认证保持 not_run。
