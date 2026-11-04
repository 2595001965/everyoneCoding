# ADR-0002：Windows／Web／Android 本次发布范围

日期：2026-10-26；状态：用户已确认；范围：windows-web-android-v1；对应源码版本：0.1.0（非发布声明）。

用户没有 iOS／Mac 设备，当前不安排 Apple 环境，已明确授权暂停 iOS、远程 macOS／Xcode Runner 及仅服务 Apple 的开发／联调／预览／运行／构建／签名／验收，同时完整交付 Windows 客户端、React Web、Flutter Android、共享能力、平台 API／门户／运营及全部其他非 Apple 功能。此决定覆盖 ADR-0001／PRD 原三端同期限制。技术栈、安全、数据保护、真实性和证据要求不变。

统一范围、全需求／任务／平台映射、原证据和恢复条件见[发布范围](../releases/windows-web-android-scope.md)及[机器清单](../releases/windows-web-android-scope.json)。Apple 历史源码／契约／资料／报告不删除，不将未验改 passed；恢复须用户明确恢复且授权环境就绪。已有 iOS 资料仍可读、可完整导出和恢复。

T029／T030 Apple 专属子项不进入本次必验集合；共享执行／认证／取消／unknown／恢复由所有非 Apple 消费者继续验证。混合任务按原验收条目和独立子项、平台、证据汇总，不因传递依赖含 Apple 就排除整项。T045 改为 Windows 中 Web／Android 联合验收，T066 改为所有非 Apple 完整回归与交付验收。任务状态仍只有既有五种；旧父任务未完成全部旧范围不得直接 done。

验收聚合和选择器读取当前范围，任何纳入项 failed／not_run／无有效证据仍阻止发布。选择范围包括 implemented／可解除 blocked／失效证据的 done。真实登录、邮件、模型、Git、五来源／skill、Android 原生、Windows 安装／升级／失败回退／签名、生产运维不获豁免。用户已授权使用已有合法渠道完成实际发布，缺具体资源只请求所缺输入并继续独立工作；不得把本地包、草稿或 localhost 当已发布。
