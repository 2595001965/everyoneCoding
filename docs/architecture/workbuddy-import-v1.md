# WorkBuddy 只读导入 v1（T062）

> 当前范围 windows-web-android-v1（2026-10-26）以[发布范围](../releases/windows-web-android-scope.md)及[机器清单](../releases/windows-web-android-scope.json)为准。下文保留原模块契约、格式和历史验证机制；旧“三端同期／全部前置 done”门槛由当前独立验收子项与有效证据替代。Apple 专属执行暂停且后台拒绝，原资料与证据可读／导出保留；所有非 Apple 和共享逻辑完整验收。

2026-10-24，PRD V1.1。沿用 ADR-0001、T058 的身份、原子持久化、摘要、上下文参考与恢复契约。

本机 WorkBuddy.exe 的 ProductVersion 为 5.9.0.0，renderer-version/startup-seed-version 为 5.9.0；官方[更新日志](https://www.codebuddy.cn/docs/workbuddy/Changelog)也列出该版本。核对两份真实本地完整会话和已安装 nvm-windows-shim-trust skill。脱敏副本与源 SHA256、字段保留说明见 tests/fixtures/importers/workbuddy/provenance.json；原文件预览不提交，仅保存脱敏核对收据。

**应用版本不等于历史文件写入版本。** JSONL 没有写入器/格式版本，sourceVersion 明确为 jsonl-unversioned，envelope.writerVersion=unknown；5.9.0 是核对环境。仅支持已观察的 session-meta + codebuddy.ai/hostKind=unopted 结构。出现 version/schemaVersion/formatVersion 标记一律拒绝，不猜含义；未来无版本且形似旧格式的变化无法可靠判断，预览明确警告。不是官方承诺的稳定导出协议，也不据此声明 CodeBuddy 或全部 WorkBuddy 版本兼容。

会话按原文件顺序归档，消息 input_text/output_text 转为原角色文本；function_call/function_call_result 按 callId 和名称核对，保留原 arguments/output。reasoning、快照、标题、重发分支与积分记录保留事件，未知记录/块为 unknown。毫秒时间显式转换为 ISO；缺时间/模型/用量保持未知。工具未完成、assistant incomplete/in_progress 保留中断；不恢复原活动分支、会话句柄、进程或工具执行。原 parentId 等全部保留在 raw，不猜测为父会话。

providerData.rawUsage、providerData.usage 和 message.usage 保留逐记录快照，不做相加、不写当前 usage/ledger。附件只留元数据，不访问原路径或下载 URL。原始字段完整保留并经 T058 凭据门禁，不合格来源逐项拒绝。

Skill 是独立路径。官方[技能说明](https://open.workbuddy.cn/docs/skill)描述 SKILL.md、YAML/Markdown 和 references/scripts/templates 资源；本机已安装 skill 可无包版本，明确标为 skill-unversioned。保留原文、未知 frontmatter、包版本、作用域及 user-invocable/disable-model-invocation；包版本不等于 WorkBuddy 版本。工具、MCP、hooks、参数/动态命令需要兼容转换，不继承原权限或用户全局开关。所有导入 skill 固定 enabled=false / pending-check，T064 才能检查启用。脚本复制为字节，从未执行。

## 桌面操作与失败恢复

项目控制台 → 外部会话与 skill 导入 → 读取导入记录 → WorkBuddy。选择项目/个人 skill 作用域，手动选择来源文件或目录，再预览、部分勾选、选重复策略并提交。支持搜索、历史会话新任务参考、原始副本/资源、报告和撤销。

历史用量采用可展开区域保留完整原始数据，默认收起，避免较长快照撑宽列表；展开不会重新计算或结算费用。

- 会话选择 `.workbuddy/projects/<项目编码>/<sessionId>.jsonl` 的完整、停止写入副本；可选择具体项目目录、自定义资料根或单个 JSONL。目录仅发现 UUID.jsonl、projects 和支持的 skill 根。
- Skill 选择 `.workbuddy/skills`、项目 `.workbuddy/skills` / `.agents/skills`、自定义 skill 根或单个 SKILL.md。原路径摘要加作用域作来源身份；同名不同作用域/路径独立，同一原路径单文件/目录扫描去重。
- 不读取目录中的 workbuddy.db、settings、keyblob、账户、用户配置或父目录。不能选择整台机器作为扫描根。资源越界/敏感路径拒绝；缺资源逐项报告且保持禁用。
- 无可读格式时不尝试解密或访问密钥；先在原 WorkBuddy 解锁/核对权限，再提供可读完整副本。数据库、加密备份、ZIP、Markdown 摘要不冒充会话。无支持文件给 NO_SUPPORTED_FILES 和操作提示。
- 损坏、超限、未知角色/状态/版本、重复记录/工具 ID、混合会话逐项失败；其他有效文件仍可选择导入，失败诊断不计成功。修复副本后重新选择，不修改原文件。
- 预览是内存冻结副本，重启需重新选择；提交后先核对批次，不盲目重提。相同 ID/摘要跳过，变化按跳过/覆盖新版本/并存处理；重新排列 JSON 键不增加记录。
- 撤销核对全部目标版本，后续有用户修改则整批拒绝，保留数据和历史，通过已有资料历史/备份核对。取消不能撤回已提交事务。

T058 容量继续生效：50 来源文件、单文件512KiB、总2MiB、1000条记录/规范消息、每项30资源/64KiB、单项80万字符。不会截断以伪造成功；更大的会话须等待容量扩展，不能截取片段冒充完整来源。

## 验证与未完成边界

`pnpm verify:task -- T062 [--strict-external]` 执行静态、类型、生产构建、真实 SQLite/消费者契约与 Electron UI。严格模式在本地通过且继承外验仍 incomplete 时退出2。测试中的未来格式、坏文件、缺资源及专有调用策略是从真实样本明确变造的异常条件，不冒称其他真实版本。

继承 T058 经 T043 的 Apple 原生/构建签名等外验，以及 Provider/Agent 完整链路、其他原报告的邮件/OAuth、Git私库、物理Android/生产签名、Windows发布/部署和历史证据缺口。DeepSeek Harness/T064兼容调用仍未通过。本任务不改变三端首发要求，T045/T066 仍须全部前置 done。
