# T002 公共契约 v1.0

> 当前范围 windows-web-android-v1（2026-10-26）以[发布范围](../releases/windows-web-android-scope.md)及[机器清单](../releases/windows-web-android-scope.json)为准。下文保留原模块契约、格式和历史验证机制；旧“三端同期／全部前置 done”门槛由当前独立验收子项与有效证据替代。Apple 专属执行暂停且后台拒绝，原资料与证据可读／导出保留；所有非 Apple 和共享逻辑完整验收。

日期：2026-10-11；适用基线：PRD V1.1、ADR-0001。实现入口为 `@everyonecode/contracts` 与 `@everyonecode/domain`，无第三方校验依赖。类型从实际运行时 schema 推导，进程之间传递校验后的 JSON；消费者不能另写一套 EntityRef/ModelRef/Command 类型。

## 身份与版本

`EntityRef` 必需字段：`identityId`、`projectId`（UUID 或显式 null）、`kind`、`stableId`、`version`。UUID v4 小写；版本是大于零的安全整数；实体还携带 `schemaVersion:1`。schemaVersion 是结构版本，ref.version 是资料版本，protocolVersion 是通信版本，三者不同。命名、路径、行号均不参与对象身份。历史引用保留所用版本，不因为更新当前资料而改写历史。

17 类实体：identity、project、feature、page、element、document、memory、relation、annotation、agent、task、changeset、provider、model、usage、interface、symbol。每类都有严格字段 schema 和导出类型。正式领域输入应使用 `entitySchema.parse`，包含结构与领域内的作用域校验；`entitySchemas` 是内部组合用的结构 schema，不替代完整领域校验。引用的存在性、唯一性与持久事务由 T003 等实现，T002 不连接数据库。

身份对象 self-owned；项目对象的 projectId 等于自身 stableId。identity/provider/model 与长期记忆使用 null 项目域；项目资料使用实际 projectId。关联不能跨身份，项目资料只引用自身项目或同身份的全局资料。长期记忆允许保留同身份不同项目的文档来源链接；T020 检索时仍须限制实际使用的项目资料范围，链接不授予跨项目执行权限。五类记忆与元素备注分别建模。annotation 保存作者、来源、时间、版本、对象引用与处理状态。

`renameEntity` 在预期版本一致时生成下一版本，保留 stableId 和所有无关字段；版本不符返回 CONFLICT。此函数是纯规则，不声称已经实现源码同步或存储事务。`linkFeaturePage` 建立独立 feature_page 关系；功能不持有唯一 pageId、页面不持有唯一 featureId，允许双方多对多。同名对象不作为去重依据。

`ModelRef={providerId,modelId,endpointType,configVersion}`，其中 modelId 是渠道实际标识；`modelKey` 使用 JSON 元组 `[providerId,modelId]`，避免分隔符歧义。端点和配置版本固定一次调用的快照，不能用切换配置改变模型归属。凭据只有 credentialRef，契约不包含 API key。

## 运行边界

| 契约 | 规则 |
| --- | --- |
| Command | commandId 与 requestId 分开，身份/项目、协议、名称、时间与 JSON payload 必需；目标若存在必须同域。泛型 Command 仅表达载荷，不授权任意执行；每个 handler 继续校验命令名称及自己的 payload |
| Correlation | requestId 必需；job/task/agent/toolExecution/changeSet/logicalRequest/attempt/causation 各自可选，缺失不补值；响应必须匹配原命令与关联标识 |
| JobEvent | eventId、jobId、sequence（从 1 开始）、UTC timestamp、phase、kind 与 payload；task/agent 允许系统作业省略；error 事件必须有结构化错误；事件与 correlation 不得矛盾。去重、序列持久化和恢复由 T004 实现 |
| ContractError | code/message/retryable，可选字段路径 issues 与 correlation；错误不回显载荷值或原始异常中的凭据 |
| SourceLocation | adapter/version、项目相对 path、revision、confidence；exact 需要 symbolId 或 anchor，行号仅展示；不可信映射必须说明原因，不能仅凭行号授予编辑能力 |
| ElementSelection | stableId 或临时 runtimeId；页面、target、sources、可信状态；组件与运行实例分开。exact 必须有稳定对象与可靠映射，否则保留降级原因 |
| Capability | detect/render/select/locate/edit/run/build 逐项声明 target、adapter/version 与状态；limited/unavailable/unknown 必须有原因，不从 render 推断 edit |
| UsageRecord | ref 的用量记录身份、logicalRequestId、attemptId、可选 upstreamRequestId、原始数据与分类测量独立。actual/estimated 带 value/source，unknown 带 reason 且禁止 value；缓存与 total 未提供则缺失，不默认 0、不在契约层相加 |
| ChangeSet | 基线、文件补丁、资料前后引用、影响、验证、外部副作用与恢复日志；update/delete 必须有 baseHash，create/update 必须有 content，相对路径不可逃出项目；实际应用与跨资料事务由 T037 实现 |

## 兼容与失败

1. 通信 `protocolVersion={major:1,minor:0}`；不同 major 拒绝 UNSUPPORTED_VERSION。同 major 的未来 minor 可接收已知结构，新增可选元数据只放入 extensions，原样保留且始终作为数据。
2. 新必需行为写入 requiredFeatures；本版仅识别 stable-refs、composite-model、request-correlation，其余拒绝 UNSUPPORTED_FEATURE。所有已知对象对额外字段严格拒绝 UNKNOWN_FIELD；不会猜测未知字段是否可忽略。因此增加业务字段须同步 schema/消费者并提升协议说明，不能仅提高 minor 后期待旧版吞掉字段。
3. 缺必需字段返回 MISSING_FIELD；不进行字符串/数字转换、不补默认值。可选字段缺失保持缺失；显式 undefined、非有限数、BigInt、Date、自定义原型、访问器、循环、稀疏数组与危险键拒绝 INVALID_JSON。JSON text 最多 1,000,000 字符，深度最多 40，节点最多 50,000，数组最多 10,000；非法/过大输入有明确错误。
4. `parseContractJson` 校验 entity/command/job-event envelope 及载荷；`serializeContract` 先验证再序列化。JSON 对象属性顺序无语义；缺失、null、0、unknown 的含义不同。JSON 重复键按原生 JSON.parse 规则采用最后值，调用方应输出无重复键的标准 JSON。
5. 新业务领域服务可以增加 schema 与适配器，但须同步公共入口、JSON 示例、消费者和契约测试。DesignDocument/ProjectAdapter/ProviderAdapter/价格/账本/导入业务由对应任务细化，本次没有实现这些服务。

## 实际消费与检查入口

desktop renderer/UI 使用共享 Command 和响应校验；sandbox preload 只转发未知数据，不复制业务类型、不提供文件或进程接口；main 限定当前窗口/主 frame/打包 URL 后调用共享 domain。平台 `/contracts/inspect` 限定 1.1 MB HTTP body，按同一 Command 与 handler 校验，非法 envelope 返回 400、完整合法请求返回关联的 CommandResult。接口只读、不持久化、不访问数据库。身份 ID 在此诊断请求中是临时关联范围，不是账户鉴权或创建身份；未来 T007/T005 必须增加真实身份授权。

桌面和门户的契约检查器可载入三个公开 JSON 示例、编辑、校验、查看结果与错误字段、取消并重试。规范化示例位于 `packages/contracts/src/examples.ts`，全部实体 fixture 位于 `tests/fixtures/entities.mjs`，两者明确是协议样本，不能作为业务完成或真实模型用量证据。

[公开 JSON 示例](contracts-v1.examples.json) 包含 17 类实体及 Command/JobEvent 共 19 个 envelope。完成构建后运行 `node tooling/export-contract-examples.mjs` 可从已验证的 fixture 重新导出；测试会实际校验这个文件，防止公开示例与契约漂移。

验证入口：`pnpm verify:task -- T002`；证据包含类型、lint、13 项核心/HTTP/worker/健康测试、真实 Electron 与 Edge UI、原工程诊断回归、制品哈希。外部工具/服务依旧继承 T001/T000 待验项，releaseReady 始终 false。T045/T066 的 all_done 条件不变。
