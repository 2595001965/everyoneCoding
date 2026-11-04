# T060 实际尝试与修复

- 初始 `git status` 确认目录没有 Git 元数据；未初始化、reset 或覆盖工作区。改用开工副本/哈希核对本次必要变更。
- Node 直接 fetch 官方原始源码失败（系统信任链差异）。PowerShell Invoke-WebRequest 正常完成，未关闭 TLS 校验。旧 core/src/rollout/recorder.rs、core/src/skills/loader.rs 地址返回404，核对固定标签的官方文件树后改用 rollout/src/recorder.rs 与 ext/skills/src/loader，未编造缺失源码。
- 首轮专项为6通过1失败，原因是测试对 LocalStore.save 使用了错误形参，实际错误 `UNKNOWN_FIELD at $.schemaVersion`。改为既有 `{entity, expectedVersion}` 契约后7/7通过；保留原撤销冲突断言。初始定向lint发现两个未使用import并已移除。
- 先运行Electron首轮，4组行为通过。核对原生选择器发现旧入口只筛选JSON；补齐Codex JSONL/Markdown及OpenCode Markdown筛选，并在冻结轮增加真实main进程对话框options断言。对话框路径返回在测试边界注入，其余IPC/worker/文件/SQLite/界面/重启/撤销为真实链路。
- 原始未脱敏会话只执行生产预览/归一化，不持久化私有正文；脱敏完整样本执行真实导入/存储/撤销。两者明确区分，不以变造的未来版本/缺资源用例冒充真实工具产出。本次没有新外部模型请求、历史工具重放或skill脚本执行。

最终聚合结果以 `current-verification.json` 为准，之前单独通过的尝试不替代最终冻结检查。所有旧证据保留。
