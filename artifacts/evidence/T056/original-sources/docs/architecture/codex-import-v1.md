# Codex 会话与 skill 导入 v1（T060）

2026-10-23，Asia/Shanghai。复用 [T058 导入框架](importers-v1.md)，入口为桌面「项目控制台 → 外部会话与 skill 导入 → 读取导入记录 → Codex」。没有增加模型调用、登录操作或脚本执行。

## 依据和支持矩阵

先检查实际 `codex --version`（0.156.1）、本地选定 rollout 首行及已安装 skill，再核对官方资料。CLI 和桌面写入器不同，不能用 CLI 安装版本替换桌面记录的 cli_version。

| 来源 | 支持 | 真实证据/边界 |
| --- | --- | --- |
| CLI 0.156.1 | 完整、独立 rollout JSONL | 本机原始20行，生产预览及归一化通过；脱敏副本保留全部记录及结构，含角色/时间/逐请求用量 |
| 桌面 0.163.0-alpha.10.2 | 已核对的完整、独立 rollout JSONL | 本机原始53行，含 function/custom tool调用与结果6条及3个用量记录；其他alpha版本不推定兼容 |
| 目录型 SKILL.md | 无版本降级资料导入 | 实际已安装 skill-installer 的正文、agents/openai.yaml及7个资源；无工具版本证据，全部禁用待T064 |
| 其他/缺失版本、exec --json、history.jsonl、SQLite、压缩/缺段 | 拒绝并报告 | 不猜账户、数据库或事件流导出格式；history_base 引用外部前缀的文件明确拒绝 |

官方资料：[配置与CODEX_HOME](https://learn.chatgpt.com/docs/config-file/config-advanced#config-and-state-locations)、[skill目录、调用策略与依赖](https://learn.chatgpt.com/docs/build-skills)。源码固定 [openai/codex rust-v0.156.1](https://github.com/openai/codex/tree/b412ff32c417f855c2b2d1581b77058eed87c84b)，实际读取 protocol/src/protocol.rs 的 SessionMeta、protocol/src/models.rs 的 ResponseItem、rollout/src/recorder.rs 的目录/ordinal、ext/skills/src/loader 的正文/元数据。源码与哈希保存在 `artifacts/evidence/T060/official`。桌面alpha兼容由该版本本地真实样本核对，不宣称所有私有事件均有稳定公开协议。

## 选择范围与安全

用户手动选择文件或根目录。默认 Codex 本地资料根为 CODEX_HOME（通常 ~/.codex），覆盖值由用户显式选择；不读取个人config来扩大授权。所选根内识别 sessions/archived_sessions 日期目录、顶层 rollout-*.jsonl、.codex/skills、.agents/skills、skills、.system 或显式自定义skill根/单个SKILL.md。可在项目内选择项目作用域，在个人/内置目录副本选择个人作用域；原路径和元数据仍保留。

单选仅文件所属根可读，资源限定在skill目录。目录发现不读auth.json/config.toml/history.jsonl/state库；不查父目录、下载附件或跟随history_base。系统/项目scope与原工具的账户/授权不是一回事。符号链接/硬链接拒绝，需用户选择普通副本；即使Codex自己支持链接，也不扩大本产品授权范围。

来源50文件、单文件512KiB、总来源2MiB、1000条JSONL记录；每项30个资源、资源合计64KiB、归档80万字符等继续受T058限制。超限明确拒绝，不截断。复制正在写入的大型会话应先停止写入或取一致副本；未闭合JSON/空行/非法UTF-8/重复或乱序ordinal均失败。凭据字段/文本拦截仍生效，先脱敏副本。

## 归一化、去重及恢复

raw保存每行JSON及未知字段。response_item/message 才转换为历史用户/助手/system文本；developer角色保存在明确的event数据中。event_msg的消息、item_completed、工具日志等镜像保留为event，避免重复生成普通消息/工具。function_call/custom_tool_call与output按call_id关联，原namespace、输入字符串、结构化输出、状态保留在tool.data；未匹配结果告警，不伪造调用；未返回调用标记中断，不伪造成功。未知事件保留unknown并告警，不解密或重建原推理。所有数据经T020历史参考通道使用，不成为新system/tool授权。

时间使用原记录，不补时间；项目保存cwd及raw根信息，模型保存turn_context及来源；父线程/分叉关系保存parent_thread_id/forked_from_id和raw。历史逐response_id用量原样保存，token_count与累计数仅在原始事件中，不能与逐请求数据相加；没有用量就是未知。导入不创建memory/usage/ledger。

会话去重键为adapter=codex + namespace=codex-thread + 原thread id，不依赖桌面/CLI入口、路径或项目显示名。相同ID和摘要跨根/复制/重启零新增；不同内容显式选择跳过、覆盖新版本或并存。不会按名字合并两个线程。skill去重键为原规范路径哈希+个人/项目scope；共享路径重复发现零新增，同名不同路径不覆盖，复制到新路径视为另一个来源。

保留SKILL原frontmatter/body和agents/openai.yaml，读取policy.allow_implicit_invocation及工具依赖；资源保存字节/hash，缺资源/越界资源明确报告。读取策略元数据失败拒绝该skill，不默默回退为可调用。config中的禁用列表和权限不继承；全部enabled=false、compatibility=pending-check。扫描不执行其脚本、不安装依赖。

冻结预览、部分选择、逐项报告、仅保存失败报告、取消、搜索、历史参考、事务/CAS、重启核对及撤销复用T058。未提交预览重启后重新选择；提交结果不明先读批次，不能盲重提。后续用户修改导致整批撤销拒绝，保持当前资料及不可变历史，核对备份后恢复。

## 可复现验证

`pnpm verify:task -- T060 --strict-external`：静态/类型/构建、真实脱敏样本专项、T058/T059及存储/上下文/Agent/导出恢复消费者、Electron入口/取消/版本失败/部分导入/重复/重启撤销和既有界面。外验未全通过时严格模式退出2；本地失败退出1。日志不把历史真实样本当本次真实模型请求。

`node tooling/capture-codex.mjs --session <所选真实rollout> --skill <所选已安装skill目录> --out <新的样本目录>` 生成脱敏样本及原始/脱敏哈希收据；可重复--session，原文只在内存，事件未增删。只读命令 `node tooling/check-codex-source.mjs --session <所选真实rollout> --out <收据目录>` 对原始文件执行生产预览/归一化，证据仅保存哈希和计数，不持久化私有正文。本次未脱敏原文件收据在 `artifacts/evidence/T060/native-source-check/actual-source-read.json`。

该适配器的可导入历史资料不等于原Codex任务可恢复，也不证明T064启用执行、三端首发或完整产品外验通过。
