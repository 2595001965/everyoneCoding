# Provider 配置与系统凭据 v1（T012）

> 当前范围 windows-web-android-v1（2026-10-26）以[发布范围](../releases/windows-web-android-scope.md)及[机器清单](../releases/windows-web-android-scope.json)为准。下文保留原模块契约、格式和历史验证机制；旧“三端同期／全部前置 done”门槛由当前独立验收子项与有效证据替代。Apple 专属执行暂停且后台拒绝，原资料与证据可读／导出保留；所有非 Apple 和共享逻辑完整验收。

入口：`pnpm dev:desktop` →“模型与渠道”。先读取目录，保存 Provider，手动添加模型；选择“Provider / Model”后可保存用户/项目默认或固定本次配置。项目默认须先选择真实项目范围。未保存编辑会阻止切换范围和其他写入；读取目录是明确放弃当前配置编辑并读回保存版本。失败保留配置草稿；凭据输入在提交时清空，失败后需重新输入。

## 数据与消费者

复用 T002 `provider`/`model` 实体、`ModelRef`、`modelKey`、`Command/CommandResult` 和 T003 `LocalStore`。配置位于当前身份的 null 范围，组合身份仍为 Provider ID + Model ID；别名、端点和配置版本不是组合身份。增加向后兼容的可选 `provider.settings`、`model.settings`、identity/project 的 `defaultModel`，旧对象/历史/数据库版本继续可读，无 SQL 迁移。新字段由 contracts/domain、storage worker、providers、main/renderer、资料/记忆/项目等既有消费者统一消费。

Provider 配置包括来源、无凭据的 Base URL、独立端点、鉴权模式、100～120000ms 超时、0～5 重试元数据及受支持的必要请求参数。当前参数为 maxOutputTokens、reasoningEffort、anthropicVersion；实际请求参数和重试执行归 T013/T014。外部地址使用 HTTPS；HTTP 仅允许 localhost/127.0.0.1/::1，禁止 URL 内用户名、密码、查询和片段。

模型保存别名、端点、上下文 measurement、四项能力、输出/每分钟请求/Token 限额和精确十进制预算元数据。未声明值保持 unknown；用户声明能力标记 user-declared，不能经手动接口声明 verified-adapter。限额和预算尚不执行扣费或拦截，归后续预算/账本任务。每次保存使用实体版本 CAS，Provider 配置/凭据更新时同事务推进关联 ModelRef 配置版本；同名不同 Provider 可独立保存，同一 Provider 重复模型拒绝新建。

默认优先级：会话/Agent 显式 → 项目 → 用户 → 远程。已配置的高优先级项失效时明确拒绝，不静默换渠道或降级。默认引用在下一次解析时使用同一组合身份的最新配置；端点变化要求明确重选。`ProviderRepository.pin/resolve` 返回复制且校验后的完整 Provider/Model 快照、配置版本和时间；随后修改仓储不会改写已固定快照。T016 将把快照绑定实际请求，本任务没有假 Agent。

远程默认是可注入的版本化契约，包含状态、来源、版本、更新时间、有效期和可选默认。缓存过期/服务不可用会显式标 stale；本任务未配置远程目录网络或虚构远程内容。T052 负责刷新和最后有效缓存的持久化；刷新不得覆盖用户默认。

## 凭据与连接

`SecretVault` 仅在 main 使用系统 `safeStorage`，密文绑定 identityId/providerId，每次替换写新 UUID 文件并 fsync，然后通过 worker 的 CAS 更新 credentialRef。系统加密不可用就拒绝，无明文回退。renderer 只有写入、移除当前引用与使用凭据诊断三个入口，无解密/读取/导出接口；项目预览没有产品桥。用户输入属于一次性输入，保存后不会回传，正文/SQLite/诊断日志不存密钥。

Windows 的实际保护来自 DPAPI，针对同一 Windows 用户下其他程序不构成操作系统应用隔离。参见 [Electron safeStorage](https://www.electronjs.org/docs/latest/api/safe-storage)。产品 IPC 仍检查窗口、主 frame、打包 URL、参数和活动身份/项目。主进程的小型加密操作使用当前锁定版本的同步 API，文件 I/O 异步；SQLite 在独立 storage worker 中执行。

诊断明确发起一次 GET `{Base URL}/models`，按保存鉴权选择 Bearer 或 x-api-key/anthropic-version；不自动重试、不跟随重定向。读取上限 256 KiB / 200 模型，部分分页明确标记，非 JSON、坏 ID、重复、超限、响应中断都失败。地址层区分 DNS/TLS/连接/超时，鉴权层处理缺凭据/解密失败/401/403，协议层处理目录/格式问题，429/5xx 标服务层。支持取消和窗口关闭中止，公开诊断结果按身份保存在 userData/providers/diagnostics。

目录成功只证明目录接口；生成、流式、工具、用量、缓存能力保持 unknown。实现依据 [OpenAI 模型目录](https://developers.openai.com/api/reference/resources/models/methods/list) 与 [Claude 模型目录](https://platform.claude.com/docs/en/api/http/models)。具体模型调用及真实端点验收留在 T013/T014，受控协议服务器不计作真实模型验证。

## 故障与恢复

配置冲突先保留草稿，再读取保存版本；不要覆盖另一个窗口修改。保存失败或后台失联先读回 SQLite，不能断言没有提交。凭据文件与 SQLite 不是一个事务：应答丢失时保留新密文，可能已提交的引用不会被删除。旧密文也保留以供固定配置/历史核对；移除引用不会删除历史密文。本任务不自动清理孤立密文，避免误删活动请求配置，后续显式清理需核对引用与任务记录。

关闭客户端后备份 SQLite/journal/迁移副本及 secrets/providers。损坏、缺失或其他 Windows 用户不能解密的凭据保留原文件，重新配置新的凭据引用；不要把库恢复当作凭据迁移。密文不能跨 Windows 身份当作可用密钥，本机开发版/安装版身份迁移由 T044 验证。后端或诊断中断后先读回当前配置/保存的公开诊断，不自动重发调用。

配置扫描最多 2000 个身份对象，视图最多各 200 个 Provider/Model；一次原子更新最多 200 项（一个 Provider + 最多 199 个关联模型），超过上限明确拒绝，禁止把截断当成完整结果。

复现：`pnpm verify:task -- T012`。验收与外部待验项见 [T012 报告](../coding/reports/T012.md)。Web/Android/iOS 同期首发及 T045/T066 所有前置 done 门槛继续保持。
