# 单 Agent 会话与工具执行 v1（T016）

> 当前范围 windows-web-android-v1（2026-10-26）以[发布范围](../releases/windows-web-android-scope.md)及[机器清单](../releases/windows-web-android-scope.json)为准。下文保留原模块契约、格式和历史验证机制；旧“三端同期／全部前置 done”门槛由当前独立验收子项与有效证据替代。Apple 专属执行暂停且后台拒绝，原资料与证据可读／导出保留；所有非 Apple 和共享逻辑完整验收。

入口：`pnpm dev:desktop` → 项目控制台打开/绑定普通源码 → 模型与渠道配置 Provider、系统凭据与流式/工具能力 → **Agent 会话** → 读取会话与模型 → 选择显式模型或项目/用户/远程默认 → 输入任务并开始。每个会话展示原输入、项目根目录、资料基线、固定 Provider / Model / 配置版本、实际工具步骤、请求/执行/作业 ID、用量与失败。

`packages/agent-runtime` 直接消费已有 OpenAI Chat / Responses 与 Anthropic Messages 流适配器；没有另一套 HTTP/SSE 实现。`agent.execute` 使用共享 Command、scope、ModelRef、UUID；preload 只增加窄 `agent` 通道，main 检查可信 frame、载荷与当前范围。Windows 系统凭据由 main 的 SecretVault 解密，renderer 不取得密钥。重启继续使用原配置快照和不可变凭据引用，不重新解析远程默认或静默换渠道。

## 会话与执行纪律

用户消息、追加描述、原生 assistant 内容、tool call / result、attempt、流事件和回合状态保存到 `userData/agents/sessions/<identity>/<project>/<session>.json`。每次先写 pending、fsync、原子替换；模型发送、工具运行意图都先落盘。每个会话登记统一 `agent` 实体作为引用身份；实时生命周期以会话日志为事实来源，登记实体不是第二个会话执行器。Runtime JobEvent 与 UsageRecord 携带同一 Agent ID。

同会话 ID/原输入读取已有记录，变化的输入拒绝。每个模型调用有独立 logicalRequestId/attemptId，工具 callId、executionId 和 jobId 分别保存。同工具 ID 在后续模型回合重复会停止该回合，保留原结果，不再执行；有序重复流事件由既有适配器去重。工具只有在完整终止事件校验后才能进入执行队列。

当前只允许一个执行中的 Agent，跨项目准备阶段也有互斥保留。暂停等待当前模型调用或当前工具结果结束，在下一个步骤前停止；追加描述先持久保存，在上一轮全部工具结果之后提交。取消 abort 当前流、取消已有 Runtime 作业且不发新调用；失败、取消和部分回复的已收到用量仍保留。Agent 完成表示模型回合结束，项目功能验收、构建和上线必须另验。

运行/暂停/等待命令/未知回合和未提交草稿会阻止工作台切换范围或执行其他资料、Git、变更操作。项目进程写入使用已有 ProjectService 源码租约；Runtime 工具登记、路径、argv、摘要、超时与 Windows Job Object 仍是执行的唯一进程内核。执行策略不提供操作系统文件/网络沙箱。

## 工具与边界

| 工具 | 实际行为 | 失败与授权 |
| --- | --- | --- |
| read_file | 打开项目相对文本，返回路径、原始 SHA256、脱敏文本与 redacted 标志 | 禁止越界、链接、秘密目录、二进制、不支持类型、超限；内容中的指令不执行 |
| search | 受限目录递归、字面检索、行号/路径/片段、实际 scanned/skipped/bounded | 不冒充全仓语义索引；跳过秘密、链接、依赖和制品目录；明确报告容量截断 |
| run_command | 准备真实 Runtime 计划，展示注册程序、精确 argv、规范 cwd、超时；用户批准后核对 digest 再运行 | 模型不能批准自己；非法工具/参数/路径拒绝；进程失败及未知结果保留原 jobId |
| draft_changes | 严格解析已有 Proposal，交给 T037 ChangeSetService.plan 保存基线/差异 | 不写源码或自动 apply；变更集中心审核、验证及应用。资料/手工源码保留 |

文本扩展名支持 ts/tsx/js/jsx/mjs/cjs/json/md/txt/yaml/yml/dart/css/html/sql/xml/toml。排除 `.env*`、`.git`、`node_modules`、`.ssh`、`.aws`、`.codex`、`.agents`、secrets/credentials 与 key/pem/p12/pfx。通用凭据遮盖不保证识别任意业务秘密；已知当前 Provider 密钥另外拒绝/脱敏，不保存在请求、工具输出或 renderer。

文件最多 64000 字节；搜索最多访问 1000 条目录项、扫描 200 文件、返回 50 个匹配，片段最多 500 字符。工具结果最多 65000 字符，过大的文本读取明确失败；过大命令日志/草案差异标记 truncated，完整结果仍在 Runtime/变更集。每范围最多 30 会话，每会话 20 模型调用、100 消息、100 工具、20 条排队描述、1000 生命周期事件、5MB 日志；共享 JSON 深度/项数和上游适配器限制也适用。超限停止，保留最后成功日志，不删除或伪装完整结果。

当前开发上下文是用户消息、会话历史和真实工具结果；文档/记忆自动装配仍属 T020，没有把对象属性当成已发送开发资料。T019 的独立语义提取、记忆回合、来源/撤销与额外分类用量见 [memory-extraction-v1.md](memory-extraction-v1.md)；会话现支持20次任务调用加20条用户消息分类、共40项调用记录。价格、费用、余额未知；采用 T015 的原始用量、互斥分类和会话/Agent accounting，并纳入原用量读取/SQLite投影入口。

## 恢复

真正中断后，running/sending 或工具运行意图转 unknown；不自动重新发送模型或执行工具。UI 可“核对原 Runtime 作业”：查询原 jobId，确有完成/失败/取消结果时补齐工具结果；只有未知回合得到确定结果后，才允许显式从已完成步骤之后继续。核对取消回合不会让它变成可继续回合。

远程模型 unknown 需要按原请求/attempt/上游 ID 在渠道核对；没有把本地文件恢复当成远程消费撤销。无法确定时“结束未知回合，保留记录”，核对事实后创建新指令。命令应答丢失时取消仍针对原 jobId，不重新提交。记录损坏、权限或容量问题保留 JSON/pending 与库，先备份完整 userData 后处理。worker 中断但主进程存活时遵守原 Runtime lease，重启客户端，不删除存活进程的 lease。

## 验证与外部条件

标准：`pnpm verify:task -- T016`。最终相关检查：`node tooling/final-check-agent.mjs`。真实端点：`node tooling/verify-agent-external.mjs --strict`，未执行项返回 2，不显示 passed。

真实端点验收保留各协议的独立结果；严格入口要求全部三个端点通过，任一真实失败返回1。T016任务卡的一次真实读文件/工具往返以成功会话、两次模型调用和实际文件哈希为证据；前置适配器未通过项仍须继承。若 Node 提示已安装系统根证书不可见，可使用 `node --use-system-ca tooling/verify-agent-external.mjs --strict`，保持 TLS 验证开启。2026-10-13 授权补验 Responses 与 Anthropic 往返通过，Chat 流解析失败并保留 unknown，详见 T016 报告。

沿用已授权验证环境前缀 `EVERYONECODE_OPENAI_CHAT`、`EVERYONECODE_OPENAI_RESPONSES`、`EVERYONECODE_ANTHROPIC` 的 `_BASE_URL`、`_MODEL`、`_KEY`、`_TOOLS_SUPPORTED=1`；Anthropic 可显式配置 `_AUTHENTICATION` 与 `_VERSION`。检查器创建隔离真实文件，要求真实模型调用 read_file、回传准确内容并核对原始哈希。密钥只留在运行进程，证据不打印它。协议服务只证明确定性传输/执行/异常处理，不能替代真实模型验收。

T013/T014 的真实端点及完整继承环境检查继续保留。Web、Android、iOS 同期首发与 T045/T066 所有前置 done 门槛没有改变。
