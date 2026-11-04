# 跨端设计模型与历史（T021）

> 当前范围 windows-web-android-v1（2026-10-26）以[发布范围](../releases/windows-web-android-scope.md)及[机器清单](../releases/windows-web-android-scope.json)为准。下文保留原模块契约、格式和历史验证机制；旧“三端同期／全部前置 done”门槛由当前独立验收子项与有效证据替代。Apple 专属执行暂停且后台拒绝，原资料与证据可读／导出保留；所有非 Apple 和共享逻辑完整验收。

日期：2026-10-11；基线 ADR-0001。入口：`pnpm dev:desktop` → 选择项目 → “设计模型”；旧窗口布局可从“打开工作台标签”打开。这里可以创建 Web、Android、iOS 设计，编辑 JSON，提交设计事务，检查共享组件影响，撤销/重做，保存/恢复快照，执行转换前预检。拖拽画布、源码生成、导入分析及原生运行由后续任务接入。

## 公共契约和身份

`@everyonecode/design-schema` 的运行时 schema 推导 `DesignDocument`/`DesignNode`，复用 T002 `StableId`、`EntityRef`、`SourceLocation`、目标与 JSON 校验。设计 `ref` 是 T003 中实际 `document` 实体的引用，`documentType=other`；设计树作为其版本化正文保存。页面、节点、状态都使用同一 UUID 身份规则，设计聚合拥有这些子对象。组件 ID 直接复用模板根节点 ID；插入节点有独立稳定 ID，不生成第二份模板身份。名称和路由不参与 ID。

节点支持 container/text/button/input/list/instance/custom 语义，声明布局、属性、平台扩展、事件、状态绑定及实例覆盖。每页声明路由和根节点；独立组件根不属于页面。子对象身份属于 `design.ref` 所指的聚合版本，不能把它们当作已独立写入 T003 entries 的 page/element 记录；后续关联消费者须携带设计 owner/version 和子对象 ID，或在自己的集成任务中显式建立投影，沿用这些 ID。T021 不创建冒充已导入源码对象的记录。

树校验拒绝缺节点、多父、环、孤立节点、重复路由/ID、错误状态/事件目标、递归组件和越界覆盖。实例只能覆盖直接模板中的节点属性与平台扩展，不能覆盖 ID、结构或事件。`componentReferences` 枚举直接和间接受影响的所有定义引用，含尚未放进页面的模板；`componentInstances` 枚举页面展开后的实例路径，保留嵌套插入 ID。`RuntimeOccurrence` 单独定义 templateNodeId/instancePath/runtimeId；展开计划没有编造真实运行时 ID，真实 DOM/Widget 调试观测仍属 T027/T028/T030。

## 事务和持久历史

`DesignEngine(LocalStore)` 复用 T003 的范围校验、单实体 SQLite 事务、CAS、完整历史、迁移备份与范围快照。`create/read/list/commit/move/snapshot/restore/recordSources` 是真实可调用服务。设计状态正文格式为 `everyonecode.design`，状态 schemaVersion=1、设计 schemaVersion=2；这里的版本与 SQLite user_version=4 独立。本任务不修改已应用迁移 SQL 或创建第二个数据库。

一次 commit 验证完整替换设计和 expectedVersion，保留身份/项目/目标，再原子保存设计、undo/redo 指针及快照清单。无效事务和过期写入不改变当前状态；多项 JSON 编辑作为一个事务撤销。撤销、重做和快照恢复都保存新文档版本，历史不可变；新分支清空 redo 指针。读取 T003 的文档或范围恢复后，以外层文档 ref.version 为 CAS 权威版本，继续保留原设计子对象 ID。历史指针通过新增 `LocalStore.historyVersion` 精确读取，老快照不受历史列表 200 项窗口限制。

undo/redo 指针各最多 100；快照最多 100，达到上限明确拒绝而不静默删快照。文档目录遵守 T003 的单页 200 项限制；最多 100 页面、2000 节点、200 组件/状态，树及展开深度 30、展开总数 10000。T002 的 JSON 深度/项数及 1MB 文本上限仍有效，可能先于单项容量触发。超限保留编辑文本；可将设计拆分为多个聚合，不要删掉错误来宣称生成通过。容量/性能的产品级验证仍属 T044。

## 设计迁移和源码映射

本任务明确提供内部 v1 契约（节点 `properties`）到 v2（`props`）迁移，所有平台扩展、节点身份及源码描述保留；输入副本不会被修改，未来版本拒绝。历史读取先做纯迁移，下一次保存写当前结构，原正文仍在历史中。该 v1 是本任务定义的兼容格式和可复现样本，不能解释为已经兼容任意旧 React/Dart 工程或曾发布过的旧客户端。

`sources` 按 nodeId/target 保存 T002 SourceLocation，包括适配器/版本、项目相对路径、代码 revision、符号或锚点、confidence/reason，行号仅用于显示。`recordSources` 供后续受信生成器/分析器提交证据描述；它不开放 renderer 任意源码操作，也不凭此授予编辑权限。普通设计提交和设计历史恢复把映射标为 stale；后续源码消费者还必须核对实际文件 revision，不能只看用户 JSON 中的 confidence。T021 只保存映射描述，不宣称已完成 TS/Dart 符号映射。

## Web / Flutter 转换契约

`planConversion(design,target)` 返回带设计版本的 `react-web` 或 `flutter` 契约计划，adapterVersion=`design-contract-1`。这是双方设计语义的声明边界，不是生成器构建版本或 SDK 验收。目标必须和设计一致；创建独立三端设计，不把 Android/iOS 自动当成 Web。所有扩展在设计 JSON 往返中保留，只有当前目标支持的扩展才进入转换。

当前契约支持显式路由、container/text/button/input、flow 布局、声明尺寸/轴/间距/对齐、text/value/placeholder/disabled 属性、对应类型的直接状态绑定、按钮 activate/input change 的 navigate/set-state（保持 string/boolean 状态类型）。Web 扩展为字符串 ariaLabel/testId，Flutter Android/iOS 扩展为字符串 semanticsLabel。消费者拿到有序 occurrence key/parentKey、原模板 ID、页面和实例路径、合并覆盖后的属性/扩展及完整语义节点；实例插入包装节点也保留，其布局不会在模板展开时消失。页面/状态/源码描述从精确 designRef 对应版本取得。

grid/absolute/custom 布局、动态 list/custom 节点、自定义/提交事件、嵌套绑定、未知属性/扩展、没有明确嵌套路径契约的插入覆盖均在生成前返回字段及节点诊断。未使用的模板和覆盖同样检查。只要有诊断，`ready=false` 且 occurrences=[]。`ready=true` 仅表示这份设计满足声明的转换契约，T023/T024 仍须生成真实源码并执行 Web/Flutter 工具验证；T021 没有运行 Flutter Web 或把静态 JSON 当成移动预览。

## 失败与恢复

桌面新增窄 `design:execute` IPC，沿用注册窗口、主 frame、精确产品 URL、当前身份/项目及 Command/CommandResult 校验，在既有 storage worker 中执行。未知字段/版本、范围冲突、未来格式、SQLite/CAS 失败均显示具体错误；草稿保留并锁定范围切换，可以明确“读取设计保存版本”后继续。IPC 断连/超时先核对已提交状态，避免盲目重复创建。取消等待只放弃 UI 等待，事务可能已提交，页面会要求重新读取；真实 SQLite 争用场景已验证这一边界。

范围快照覆盖真实设计 document 正文及历史，不覆盖磁盘源码、远程副作用或运行时进程。损坏库先关闭客户端、保留 SQLite/journal/迁移文件/副本，按 T003 文档恢复到新位置；不能手改 user_version 或用空设计覆盖失败数据。设计正文被外部编辑成无效格式时保留其历史，使用兼容工具恢复有效版本。测试全部使用 artifacts/runtime 独立数据库和 userData。

复现：`pnpm install --frozen-lockfile`、`pnpm verify:task -- T021`；专项 `node --test tests/contracts/design.test.mjs` 需要先 `pnpm build`，实际 worker 使用编译产物。前置回归全部写入 T021 专属子目录。移动 SDK/设备、Apple Runner、OAuth/邮件/Provider、平台 PostgreSQL、签名/部署/导入/云 CI 的继承项仍待所属任务验证，三端同期首发及 T045/T066 all_done 门槛保持。
