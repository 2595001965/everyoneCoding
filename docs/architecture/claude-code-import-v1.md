# Claude Code 只读导入 v1（T061）

> 当前范围 windows-web-android-v1（2026-10-26）以[发布范围](../releases/windows-web-android-scope.md)及[机器清单](../releases/windows-web-android-scope.json)为准。下文保留原模块契约、格式和历史验证机制；旧“三端同期／全部前置 done”门槛由当前独立验收子项与有效证据替代。Apple 专属执行暂停且后台拒绝，原资料与证据可读／导出保留；所有非 Apple 和共享逻辑完整验收。

桌面入口：项目控制台 → 外部会话与 skill 导入 → 读取导入记录 → Claude Code。

## 支持范围和来源

只声明两个真实样本的写入版本：**2.1.280、2.1.299**。本机 `claude --version` 为 2.1.285，不据此推断旧文件版本。每条有版本的记录都必须属于支持清单；未来、缺失、混合不支持版本明确拒绝。不是所有 Claude Code 2.x 格式的兼容承诺。

版本/样本及来源哈希：[provenance](../../tests/fixtures/importers/claude-code/provenance.json)、[原文件只读检查](../../artifacts/evidence/T061/native-source-check/actual-source-read.json)。前者是原本机会话完整脱敏副本，没有拼接、增加或删除记录/内容块；后者用生产适配器和 ImportCenter 实际扫描未脱敏源文件，只保存哈希、计数及工具关联，不持久化私有正文。

查验的官方资料：

- [Claude Code skills](https://code.claude.com/docs/en/skills)：目录型 SKILL.md、legacy commands、调用限制、配套资源和专有扩展。
- [会话说明](https://code.claude.com/docs/en/agent-sdk/sessions)、[设置范围](https://code.claude.com/docs/en/settings)。
- [官方 Python Agent SDK sessions.py 固定提交](https://github.com/anthropics/claude-agent-sdk-python/blob/163f50ed56fa8c3fd9346148b6e56e7696794b58/src/claude_agent_sdk/_internal/sessions.py)：CLAUDE_CONFIG_DIR、projects/编码目录、UUID/parentUuid、角色/内容块及活动链语义。源码用于核对结构，**不据此声称所有对应 CLI 版本通过**。
- 可复验副本、精确 URL 和 SHA256：[sources.json](../../artifacts/evidence/T061/official/sources.json)。

## 来源选择

1. 手动选择一个完整 JSONL 文件，或 `.claude` / `CLAUDE_CONFIG_DIR` 覆盖根、其 `projects` 目录、编码项目目录的稳定副本。目录发现只接受 UUID 文件名的 `.jsonl`；手动文件选择允许其他文件名。
2. 选定项目根或 `.claude` 时发现其中的 `skills`、`commands`；可选择 `skills`、自定义 skill 根、单个 skill 目录或 `SKILL.md`。legacy 命令可从 `.claude/commands` 的父根发现，或单选命令 `.md` 文件。**直接选择 commands 目录不扫描其顶层任意 Markdown**；请改选 `.claude` 或单文件，避免把 README 当成命令。
3. 个人/项目作用域由来源选择框显式指定；不会读取配置、祖先目录或原始工作目录自动扩大范围。个人和项目同名资料使用不同 namespace；同作用域不同路径也保留不同来源身份。
4. 不发现 `.credentials.json`、settings/config、history.jsonl、sessions 注册表或数据库；不打开附件路径，不自动执行 hooks/历史工具/skill 脚本。发现时也不跟随符号/硬链接。

自动发现不覆盖插件缓存、同步私有存储、subagents/tool-results、云会话、压缩或分页日志。可将授权的完整单个来源或 skill 副本放入选定根；不能将不支持格式随意改后缀冒充支持。

## 历史转换

保持文件行顺序，再按一行中的内容块顺序展平；全部原始行/字段及 UUID、parentUuid、isSidechain、原时间与工具原输入输出保留。文件内含多个旧分支时也按归档顺序保留；这是**历史归档，不是官方 SDK 的活动链恢复**。原始图可在详情核对，历史参考始终作为不可信资料加载。

普通 user/assistant 文本保留角色；isMeta/isSidechain/isCompactSummary 文本为事件。assistant tool_use 与 user 封套内 tool_result 按工具 ID 配对，user 中看似命令的普通文本仍是文本。未知事件/块显示 unknown 并报告；未配对结果名称未知，未返回调用标为中断；不重放。图片、附件、推理块和其他元数据仅作为历史数据，不重建未保存推理。

拒绝混合 sessionId、重复 UUID/工具 ID/结果、缺失父消息或前后乱序、角色矛盾、损坏编码/JSONL。不能读取外部文件替缺失父消息补段。缺时间/用量/模型保持未知；同一 response 的多内容块携带重复用量快照时，保留为 `raw-assistant-block-snapshots-not-additive`，不相加、不写当前 Usage/Ledger/记忆。

## Skill、兼容与资源

保留原 Markdown（含 frontmatter）、正文、scope、资源字节/哈希及原调用限制。支持 YAML 或无 frontmatter 的目录 skill 和 legacy Markdown 命令；名称缺失时使用实际目录/命令文件名。YAML 重复字段、无效类型/别名、空正文等明确失败。

`disable-model-invocation`、`user-invocable` 转为现有 invocation 策略。`allowed-tools` 保留名称/权限表达式，`disallowed-tools`、context/agent/hooks/model/effort/paths、动态命令、参数/目录替换及工具/MCP能力逐项列为待转换依赖。不会导入原授权。

目录 skill 保存其根内资源；legacy 命令只保存显式链接资源，避免复制同目录其他命令。缺文件逐项显示 missing，链接、敏感/越界路径拒绝并报告；外部 URL 只保留原文本，不下载。所有 skill 都是 `enabled=false / compatibility=pending-check`，待 T064 检查/启用，不显示“完全兼容”。

## 失败、去重与恢复

复用 T058 的冻结预览、部分选择、原ID+内容摘要、跳过/新版本覆盖/并存、SQLite事务/CAS、批次记录及撤销。会话去重不依赖拷贝路径；skill 来源身份使用选定的规范路径和scope，不按名称合并。来源变化先显示冲突；成功、跳过和失败分别计数。

来源上限继承 T058：50文件、每文件512KiB、合计2MiB、每会话1000规范消息、每项30资源/合计64KiB、每归档80万字符，另有共享JSON节点/深度及存储容量约束。超限拒绝，不截断。大文件请选完整较小会话或手工交换格式；后者明确不属于原工具完整格式验收。

扫描/选择取消不提交。预览在重启后失效，重新选择；提交响应不明先读取批次核对，不能盲重试。撤销核对全部对象版本，后续用户修改使整批拒绝；保留SQLite、journal、不可变历史和源码，再通过资料历史/备份核对。所有源文件始终只读。

复验：`pnpm verify:task -- T061`；`--strict-external` 在本地通过但继承外验未完成时退出2。真实 Apple、Provider、OAuth、其他工具及 T064 等未通过项保留于验证清单；不改变 Web/Android/iOS 同期首发和 T045/T066 的 all_done 门槛。
