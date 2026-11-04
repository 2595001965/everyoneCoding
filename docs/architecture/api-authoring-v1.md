# 指定位置接口变更与调用界面（T048）

> 当前范围 windows-web-android-v1（2026-10-26）以[发布范围](../releases/windows-web-android-scope.md)及[机器清单](../releases/windows-web-android-scope.json)为准。下文保留原模块契约、格式和历史验证机制；旧“三端同期／全部前置 done”门槛由当前独立验收子项与有效证据替代。Apple 专属执行暂停且后台拒绝，原资料与证据可读／导出保留；所有非 Apple 和共享逻辑完整验收。

EveryoneCode 的接口索引标签包含“接口增删与调用界面”。该入口使用现有 ApiIndex、ContextCenter、Provider 宿主和 ChangeSetService；不会在扫描时执行项目代码、历史命令或数据迁移。Web、Android、iOS 仍同时属于首发范围。

## 支持范围与入口

先绑定活动源码项目，在接口索引完成扫描，并在对象目录已有目标功能。选择模块/文件中的已识别 Fastify 服务、直接路由组前缀、具体源码锚点或清单条目作为定位点。五种入口最终固定同一可靠的文件/服务/AST 坐标，而不是用当前排序行号定位。插件、动态路径、链式注册、正则及通配符路由明确拒绝，不推断未识别能力。

新增、扩展、删除及从接口生成调用界面使用同一记录协议。填写业务、鉴权、数据结构/迁移和兼容策略，选择功能、审核文件及需要同步的文档/记忆；需要界面时分别选择 Web/Android/iOS。信息不足会保存 waiting_input，不发模型请求。生成前用对象上下文检查器固定来源和预算，再选择已有 Provider/Model。

实现路径：

- `packages/api-authoring/src/protocol.ts`：版本化命令、意图、生成输出、持久记录和视图；命令名为 `authoring.execute`。
- `packages/api-authoring/src/index.ts`：冻结/生成/校验/建集/应用/取消/撤销/恢复。
- `packages/api-authoring/src/validation.ts`：真实 TypeScript AST 锚点、已有注册顺序及参数同构冲突检查。
- `ApiIndex.stageSources`：复用原索引扫描构建逻辑，接收可信宿主提供的虚拟源码，返回索引和实体更新，零源码/数据库写入；普通 refresh 也使用该逻辑。
- 桌面 `api-authoring:execute` 窄 IPC → main 真实 Provider 宿主 → runtime worker。公共 IPC 不接受 receive；只有 main 可以提交实际 Provider 结果。

## 变更集与资料一致性

冻结记录位于 `userData/storage/api-authoring/<identity>/<project>/<id>.json`，对应不可变 `.vN.json` 先于当前指针落盘。记录绑定原源码根、完整源码 SHA256、资料/功能/接口版本、调用方、模型配置和上下文摘要。生成、修订、建集及应用均核对基线；其他文件新增、对象新增或用户后续改动也会使旧计划失效。

模型只能提交审核文件的 UTF-8 补丁和选定可编辑资料的正文，不能提交执行命令、验证成功、数据副作用或自造基线。鉴权、类型、数据及兼容影响必须列出；模型文本本身不充当运行证明。现有文档的确认失效沿用 ChangeSet 规则。

同一个 ChangeSet 包含：

1. 后端/客户端源码和选定资料修订。
2. 由真实 TS/Dart 分析得到的接口实体、调用索引、移除历史及原人工补充。
3. 现有 BackendNavigation 的功能分类及被显式同步解除的关联。
4. 受影响结构的资料更新；旧源码坐标标记 stale，相关事实标记 pending，保留独立的人工结构记忆；重新扫描后才能获得新可靠映射。
5. 接口变更说明文档：意图、调用依赖、影响、目标端绑定、上下文摘要和原基线。

文件和资料组成完整依赖组，不能只勾选后端而遗漏客户端/索引。应用验证命令由用户在高级检查列表中审阅，执行仍经原 Runtime 工具策略。无检查命令的“已应用”仅表示源码/资料提交，不表示业务或三端原生验收通过。新生成页面/元素的完整对象投影仍由原源码识别/结构服务分析，不能把变更说明中的文字当成可靠映射。

## 删除与路由顺序

删除计划列出已识别静态调用、动态/不支持调用和实体/页面关联。调用方逐项选择替代、迁移或同步移除，并说明方案；输出还必须实际消除旧调用。移动到新文件的旧调用不能规避检查。实体仍引用接口时必须先经所属中心迁移并重新冻结；页面显式关联的同步解除需要明确选择 remove。未解决依赖会使输出 invalid，不能建立可应用变更集。

删除和界面绑定复用 ApiIndex 的参数路径匹配规则：`/items/:id` 包含 `/items/42`，将调用移到新文件并改为另一个参数值仍不能绕过删除验证。

新增路由要求属于选定服务和前缀，位于指定锚点之前或之后。所有原路由的注册相对顺序必须保持；参数同构重复地址拒绝。接口清单的时间/名称排序只影响展示。真实 Fastify 验证另外检查静态路径和参数路径的匹配结果。

客户端绑定要求审核目标端均有实际 TSX/Dart 源码补丁，且真实分析器识别出目标方法/路径。当前移动子集沿用 `package:http` 显式前缀和 `Uri.parse` 字面量；动态基址/封装库保留明确限制。验收样本固定 `http: 1.6.0`，依据其[官方版本文档](https://pub.dev/packages/http/versions/1.6.0)，使用真实 HTTP，未使用 MockClient。

## 失败与恢复

发送前记录意图；read 只核对原 Provider 请求，不自动重发。未知/超时先读取同一记录、Provider 日志及 ChangeSet 目录。建集后中断需按变更说明 ID 在变更集中心核对；不自动建立第二个变更集。应用失败/取消按原 ChangeSet 恢复源码和资料；验证命令的外部副作用不属于本地事务保证。后续用户修改、资料版本变化、目录重绑或日志损坏均拒绝覆盖。

桌面保留输出草稿、明确错误和读取/恢复入口，支持取消长验证。重启后先读取原记录，再核对实际 ChangeSet 状态。恢复前备份 SQLite、journal、contexts、api-authoring、changesets 和源码，按版本逐文件合并，不清空用户数据或修改日志摘要。

应用验证期间取消按钮保持可用；取消前读取同一记录的最新版本，等待实际 Runtime 退出与 ChangeSet 恢复，不能把 IPC 超时当作取消成功。

## 可复现验证

`pnpm verify:task -- T048` 运行静态、类型、构建、契约/消费者及六个桌面入口；`--strict-external` 在继承外验未完成时退出 2。JSON 中 localResult 和 externalResult 分别记录。

`tooling/verify-api-authoring-mobile.mjs <actual-product.json> --native-android` 要求桌面输出的哈希 manifest，验证前后核对后端、Web 与 Dart 字节，再生成独立 Flutter 验收工程，执行 analyze、真实 HTTP Widget 测试、隔离只读 AVD 中的 Android 原生测试，并保存源码/APK 哈希。旧无哈希 manifest 须先核对其原证据，不能静默使用后续修改。iOS theme 的 Widget 测试不代表 iOS 原生验收；已尝试的 Android 原生失败记 failed，不写 not_run。

`tooling/verify-api-authoring-external.mjs --strict-external` 使用本轮 `T048_BASE_URL`、`T048_MODEL`、`T048_ENDPOINT` 和仅进程内的 `T048_MODEL_KEY`。缺配置保存 not_run；真实输出通过契约后才建集、应用并验证后端。完整 Web/Android/iOS 的实际运行仍需对应产品及平台验收记录，协议样本不能替代真实模型或 Apple 环境。
