# 接口索引 v1（T033）

> 当前范围 windows-web-android-v1（2026-10-26）以[发布范围](../releases/windows-web-android-scope.md)及[机器清单](../releases/windows-web-android-scope.json)为准。下文保留原模块契约、格式和历史验证机制；旧“三端同期／全部前置 done”门槛由当前独立验收子项与有效证据替代。Apple 专属执行暂停且后台拒绝，原资料与证据可读／导出保留；所有非 Apple 和共享逻辑完整验收。

入口：Windows工作台 →「接口索引」→ 增量扫描接口。项目必须绑定活动源码目录；扫描只读取源码，不加载用户配置、模块或脚本。后台每4秒检查已建立索引的活动项目；源码变化后原子更新接口、公开JSON文档和版本历史。索引失败保留旧版并显示过期；取消在读取/异步解析边界生效，同步AST阶段结束后响应。

## 支持与来源

| 来源 | 已实现范围 | 降级边界 |
| --- | --- | --- |
| Fastify | TypeScript 6.0.3 Compiler API绑定默认/命名factory导入与const实例；直接GET/POST/PUT/PATCH/DELETE/HEAD/OPTIONS、route对象和方法数组；静态字面量/const/字符串加法；请求/响应JSON Schema；直接局部及相对模块函数依赖 | register插件/全局hook不展开并标记pending；动态前缀/URL、constraints、动态schema、ORM/方法动态分派不能宣称完整；未执行的函数内声明不证明运行中已注册 |
| React/TS/JS | 未被局部符号遮蔽的global fetch；axios默认导入的直接HTTP方法；静态method、绝对或根相对URL、最近owner/内联JSX事件；所有位置绑定文件SHA256 | wrapper、自定义client、axios.create、缺少页面base的路径相对URL、动态URL/method、fetch选项spread、运行分支及远程模块不推断；事件引用的间接控制流不冒充已确认关系 |
| Flutter/Dart | 固定analyzer 14.5.0解析；明确 `package:http/http.dart as prefix` 导入、直接get/post等调用及 `Uri.parse('literal')`；同一Dart源码用于Android/iOS | 前缀/Uri被声明遮蔽时保守拒绝（文件级排除可能降低覆盖率）；条件导入、无前缀import、HTTP Client/HttpClient.openUrl、动态生成模型和其他协议只诊断；不执行Dart项目、不用文本正则充当AST |
| 运行观测 | 已连接的Web开发预览自动捕获实际Chromium Fetch/XHR；保存方法、去掉query/fragment的地址、时间、HTTP状态/网络失败、MIME类型和鉴权头存在性 | 不保存header/cookie/body值；不推断请求/响应完整类型，不从403推断整个鉴权方案；当前200条，源码匹配不代表完整因果链或移动原生联调 |

Fastify语义核对：[官方Routes](https://fastify.dev/docs/latest/Reference/Routes/)；Compiler API核对：[TypeScript官方wiki](https://github.com/microsoft/TypeScript/wiki/Using-the-Compiler-API)。Dart AST直接核对固定本地analyzer源码及实际analyze/编译/运行结果。没有升级框架或新建协议身份系统。

## 身份、匹配与人工补全

复用T002 EntityRef/SourceLocation、T003 SQLite/CAS/history，接口是标准interface实体。定义身份按文件/实例声明作用域/方法/路由追踪；仅当T025/T032种子的文件SHA256、位置、方法和路由唯一一致时沿用其UUID和首次发现。歧义拒绝接管。定义删除原子归档接口并保留索引和人工内容；同一个定义恢复复用身份及历史。外部直接修改接口实体时拒绝覆盖，需先核对原版本。

调用保留平台、组件/函数owner、可确定的内联事件、源位置和独立key。T032已有源码事实的精确文件hash/AST锚点相同时枚举其元素/页面/功能引用；不按名称补关系。后端处理函数和可绑定的直接函数形成依赖列表；动态服务/数据库分派保持未知，不猜测服务层标签。

用户显式配置后端origin和定义文件、Web的真实origin。绝对地址先核对origin，外部地址不与本地同路径接口合并；未绑定的相对URL只有路径候选；同方法路径命中多个服务展示多候选。基本`:param`仅匹配一个非空路径段，正则/通配符等不扩大猜测。Vite代理可由用户把可见origin显式绑定后端文件，索引不自动猜代理目标。静态`matched`表示给定归属配置下唯一方法/路径匹配，界面和运行请求证据分开。

人工请求/响应/鉴权/备注独立保存，扫描和重建保留；CAS失败保留草稿，先读最新版本，再显式采用版本继续编辑。项目时间要附来源，明确标为人工记录未独立验证。无可靠记录时始终显示首次发现，绝不读mtime冒充创建时间。

「核验Git引入时间」复用项目环境findTools发现的绝对Git路径并拒绝项目内工具，通过固定、只读、无shell/hooks/textconv/远端的Git探测核对：绑定根必须是真实Git根、非浅克隆、完整线性历史最多100次提交、无文件改名、HEAD blob与当前源码字节一致。对每个历史blob实际AST核验同一文件/服务/方法/路径首次声明，并记录commit和提交者时间；不称为业务创建时间。合并、浅克隆、改名、超限、脏源码、权限/工具缺失一律保留原时间并显示原因。Git总上限30秒、单命令5秒、输出4MiB；取消/HEAD或源码变化不提交。

## 边界、容量与恢复

main/preload/worker/renderer只使用版本化窄`api.execute`；注册窗口/主frame/URL/身份/项目/响应关联均校验。公开observe入口强制manual来源，Chromium来源只由主进程实际CDP路径写入。定位只接受当前索引已有SourceLocation，再核对安全根/无链接/SHA256，返回有限源码摘录；过期映射不可精确定位。敏感路径在读取前排除，摘要/人工/摘录经既有凭据过滤，跨范围或链接拒绝。

沿用扫描5000文件/32MiB、每文件4MiB、10000目录项/深度30限制；TS变动重新绑定相关Program避免跨文件旧依赖，Dart未变文件复用AST结果。接口含移除历史最多1000、调用2000、诊断2000、运行观测200条；一个原子批次最多199项接口实体更新加一份索引文档，文档900000字符，另受公共JSON与Storage容量限制。超限拒绝，不截断成完整成功；拆分项目后重试。

工作区没有Git元数据；用户文件已在T033 kickoff副本中留存。无破坏性迁移或源码写入。失败后先读取同一项目的索引/实体/history与任务进度；断连/超时不盲重放。需要回退时逐文件合并本任务包/入口/必要集成，保留用户源码、SQLite、现存索引/历史与前序证据，不整体还原或清空用户资料。

真实iOS等继承外验未通过，T033本地契约不能解除T045/T066全部前置done门槛；Web/Android/iOS同期首发要求保持。

## T034 兼容扩展

观测新增可选 `trace`：关联 ID、Chromium requestId、可信 click 的时间/runtimeId/经核对源位置，以及请求/响应日志。旧无该字段的记录仍可读；事件与请求只标时间候选，处理函数为当前静态映射，不构成服务端执行证明。对外 `api.observe` 强制 manual 且移除 trace；可信采集由主进程 CDP 单独进入。详情见[接口中心与后端导航 v1](backend-navigation-v1.md)。

精确文件移动增加保守身份保持：原文件消失、源码字节/AST 锚点/服务作用域/方法路径一致且唯一时，沿用接口 UUID、时间和人工内容，并同步已核对的后端文件归属。编辑与移动同时发生、多个候选或无法证明身份时仍归档旧记录，保留待关联，不能按同名或旧行号改绑。源码读取、事务及既有安全/容量边界保持。
