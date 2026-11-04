# TypeScript / Dart 代码语义改名 v1

> 当前范围 windows-web-android-v1（2026-10-26）以[发布范围](../releases/windows-web-android-scope.md)及[机器清单](../releases/windows-web-android-scope.json)为准。下文保留原模块契约、格式和历史验证机制；旧“三端同期／全部前置 done”门槛由当前独立验收子项与有效证据替代。Apple 专属执行暂停且后台拒绝，原资料与证据可读／导出保留；所有非 Apple 和共享逻辑完整验收。

T046 提供代码符号层的可恢复改名，复用 EntityRef、SourceLocation、AnnotationCenter、ApiIndex、ProjectService 和 ChangeSetService。显示文本、业务名称及代码符号在界面中分别说明；自然语言、URL/JSON/数据库迁移、别名历史与跨资料同步继续由 T047 负责。

## 入口与流程

`pnpm dev:desktop` → 选择活动、已绑定源码的项目 → 打开工作台标签 **代码语义改名**。

1. 读取或扫描代码符号。声明显示路径、行、节点类型及位置，不能凭同名选择对象。
2. 可选择已有稳定元素；关联要求当前 SourceLocation 的路径/SHA256/AST 范围内确实存在所选符号的语言服务引用。生成 JSX 锚点、React 导入锚点、EcNode 表达式及经过 Dart AST 核验的 Flutter 类锚点分别解析。
3. 输入新代码名称，生成完整可靠引用位置列表和诊断。捕获冲突、编译新错误、越界引用阻塞；动态成员、同名字符串、别名/重载和未解析依赖列为待核对。待核对项需要显式勾选，无法确认的位置不会按文本替换。
4. 保存成原生变更集，随后到 **变更集** 读取对应 `语义改名 · 计划ID`，审核完整文件差异、应用和验证。所有文件修改相互依赖，避免只接受一半改名。允许使用既有 Runtime 审核命令完成项目构建/行为检查，不能把保存或应用源码当作行为已验收。
5. 撤销使用既有一次撤销；中断使用同一 ID 的恢复。响应丢失先读取持久结果。重复转存同一计划返回原 ChangeSet ID，不创建重复草案。

## 分析边界

- TypeScript 6.0.3 LanguageService 的 `getRenameInfo/findRenameLocations` 计算真实符号引用，禁止 findInStrings/findInComments。重载位置去重；导入别名及对象简写使用服务的 prefix/suffix，保留未关联的字段语义。新增语法/类型错误会阻塞，新名称在项目内已有声明时保守阻塞并列位置。
- 扫描 `.ts/.tsx/.mts/.cts`（包含声明文件供引用解析）；可选择受支持的函数、类、方法、字段、接口、类型、枚举、参数、绑定与导入别名声明。固定编译器 lib 和相对模块在内存快照中解析；不加载项目 tsconfig 插件、paths、依赖模块或项目脚本。第三方依赖/路径别名无法解析时显示待核对；JavaScript、非标准构建宏及快照外消费者不在可靠引用保证内。
- Dart 使用固定 Flutter 3.47.7 / Dart 3.13.5 SDK 的真实 analysis_server，JSON analyzer 协议读取 outline 和 RENAME SourceChange。按服务器声明位置区分函数、类、方法、字段等公开 outline 节点；局部引用是否纳入改名由解析器确定，不以同名文本代替。
- Dart 只复制源码到隔离快照，创建只含可信 Flutter SDK 映射的 package_config。缓存/profile 与被分析工程分别存放，避免服务器自身写入使分析反复失效；等待真实分析状态，取消的只读重构最多重新核对三次。用户 analysis_options、插件、package_config 与脚本不会加载/执行；第三方 package、自定义包别名及快照外引用保持不支持或待核对。
- `potentialEdits` 不进入可靠补丁；Dart `dynamic` 与同名字符串提示核对。请求/服务器失败不生成伪造引用，不替换成正则方案。服务时限60秒，IPC等待90秒；取消终止分析子进程并清理经边界检查的内部快照。

## 索引、并发与持久化

索引和最新计划保存在项目内既有版本化 document，格式 `everyonecode.semantic-refactor` v1；无 SQL 迁移或第二套对象身份。路径/offset 是绑定 SHA256 的代码位置，不冒充跨基线永久符号 ID；业务对象继续使用现有 stableId。外部编辑后每4秒检查本次会话已扫描的项目，未变文件/索引不重新保存。源码变化重建当前符号目录，旧计划保留但拒绝应用。对象映射变化后须重新分析和核对，不能把同名元素接到旧对象上。

ProjectService 源码租约防止生成/应用与语义分析互相写入。计划保存前重查全部 TypeScript/Dart 文件及资料 CAS。ChangeSet proposal 新增可选 `semanticBaseline`；转存时、实际应用取得源码租约后再查完整受支持源码清单和SHA256，新增/删除/修改任一源码均拒绝旧计划。该可选字段进入既有不可变快照摘要，旧消费者不填时行为保持；服务、worker、main、preload、renderer及回归消费同一契约。

符号索引、计划和转存分开记录；应用后原对象映射会因源码哈希变化而显示过期，需由现有导入/结构/设计流程重新分析。未自动更新文档或记忆，不声称全局一致性任务已经完成。

## 容量、失败与恢复

沿用扫描器的无链接真实根检查、敏感路径排除、UTF-8校验、5000文件/32MiB、目录深度30和10000目录项上限。索引/计划限900000字符，符号/引用各5000；共享 JSON 深度/节点上限可能先触发。ChangeSet 每次50文件、单文件700000字节、快照12MB；超限明确拒绝并保留旧结果，不能静默裁剪引用后应用。

冲突时保留用户字节和原计划；缺 SDK/锁定版本不符/服务器不可用有具体失败原因。读取发生在敏感路径过滤之后，不读取账户凭据。main校验注册窗口/主frame/产品URL/当前范围；响应关联及范围再次校验；项目预览无改名授权。重开客户端读取旧计划及原生变更集，不自动重新执行改名。

本地复现：`pnpm verify:task -- T046`。严格继承外验：`pnpm verify:task -- T046 --strict-external`，外验未齐时返回非零。Flutter Widget测试验证实际编译与点击行为的Android/iOS平台策略；不能替代真实Android设备或Apple运行/构建/签名。

参考：已安装固定 TypeScript `lib/typescript.d.ts` 的LanguageService声明；[TypeScript官方服务源码](https://github.com/microsoft/TypeScript/tree/main/src/services)、[Dart官方分析服务协议](https://dart.dev/go/analysis-server-protocol)、[Dart官方重构请求实现](https://raw.githubusercontent.com/dart-lang/sdk/main/pkg/analysis_server/lib/src/handler/legacy/edit_get_refactoring.dart)。实际兼容性以当前锁定版本的测试结果为准。
