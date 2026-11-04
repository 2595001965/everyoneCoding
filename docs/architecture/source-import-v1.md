# Web 源码导入与 React 分析 v1（T025）

> 当前范围 windows-web-android-v1（2026-10-26）以[发布范围](../releases/windows-web-android-scope.md)及[机器清单](../releases/windows-web-android-scope.json)为准。下文保留原模块契约、格式和历史验证机制；旧“三端同期／全部前置 done”门槛由当前独立验收子项与有效证据替代。Apple 专属执行暂停且后台拒绝，原资料与证据可读／导出保留；所有非 Apple 和共享逻辑完整验收。

入口：`pnpm dev:desktop` → **项目控制台 → Web 源码导入中心**。选择普通目录会复用相同规范路径的项目；“创建独立源码副本”、ZIP 和 Git 创建独占新目录。导入完成后点击“打开已导入项目”，按该项目保存的工作台布局继续操作。原始目录不需要 `.everyonecode`，分析不加载 Vite 配置、Node 模块、生命周期脚本或历史命令。

## 契约与所有权

- `packages/project-adapters/src/react`：只读文件扫描、TypeScript 6.0.3 AST/本地符号绑定、能力证据、静态属性变更计划。`packages/project-adapters/src/protocol.ts` 提供浏览器安全的报告 schema。
- `packages/import-source`：`imports.execute`、异步历史、取消、原生选择器参数、独立副本、标准 ZIP、项目复用及文档 CAS。`SourceImportService` 复用 ProjectService/LocalStore/同一 GitService，不创建另一套 Git 执行器。
- `GitService.sourceArchive` 是可信后台入口，不能接收 renderer argv。它复用 T041 的源码租约、JobRunner、脱敏、实际退出码和取消；只在新空目录克隆。禁用 hooks/checkout，空模板、HTTPS 无嵌入凭据；本地仓库来自原生选择器。Git archive 暂时覆盖 text/eol/filter/encoding/ident/export 规则以读取原对象，安全解压后删除本次临时文件并 read-tree 建立 HEAD 索引。保留 `.git`，不递归子模块；失败或取消不清理目标。
- main/preload/runtime worker/renderer 共享 v1 schema，并继续验证注册窗口、主 frame、精确产品 URL、身份、项目、请求关联及原生选择期间范围。只有 `adopt` 改变窗口范围。renderer 不持有文件/进程接口。

## 报告与能力边界

报告保存在真实 SQLite `other` 文档中（`everyonecode.source-import` 标记），每次分析形成新文档版本，旧版走已有不可变历史。导入历史另存在 userData 的 `storage/source-imports/<identity>/<id>.json`；JSON 以独占临时文件及原子替换保存，读写串行，最终持久化结束后才返回完成。源目录中的产品元数据不作为可信输入。

识别每个 package.json 的前后端角色、声明版本、依赖文件存在状态、脚本、HTML/React root/直接 Node 启动入口、静态 React Router 路由和环境变量名称。嵌套清单属于自己的应用，工作区根不吞并子应用。环境值不进入报告；脚本、常见凭据和日志复用脱敏。依赖文件存在只是探测证据，不能代替安装成功、类型检查或构建。

React/Vite 属于首发运行适配；其他 React 构建器、Fastify/Express 后端和未知框架保留源码与证据。每项 `detect/render/select/locate/edit/run/build` 独立返回状态/原因。识别运行入口不表示执行成功；真实 DOM 选择仍由 T027 完成，动态/跨模块接口依赖由 T033 接续。不自动把普通工程转换为生成模板。

结构子集复用 T021 DesignNode 和 T002 SourceLocation。显式 `data-ec-node` UUID 沿用既有设计身份；重复 UUID/锚点拒绝。无锚点对象仅在同文件哈希未变化时复用 ID；文件变化分配新 ID 并报告旧关联失效，不按同名或位置推断身份。路径、符号、SHA256 和 AST 锚点负责定位，行号仅展示。`selectMapping` 读回源码核对哈希，变化返回 stale。

`planEdit` 对可信当前版本的静态字符串属性/单一 JSX 文本返回公共 FilePatch；按 AST 区间处理并校验结果语法，保留其余字节、UTF-8 BOM 和手工函数。spread、动态属性/文本及复杂组件返回限制；不会应用文件写入。正式应用走后续 ChangeSet，不把只读分析冒充任意框架拖拽回写。

静态接口种子只识别绑定到 Fastify/Express 工厂的本地实例直接 HTTP 路由；同名参数/无关对象不会成为接口。只保存 **首次发现时间** 并明确 `timeSource=first_discovery`，重复分析保留来源；没有经过接口符号历史验证的 Git 文件日期不能用作接口创建时间。T033 可从这里继续解析真实依赖与可靠引入记录。

人工入口修正接受真实应用路径、现有源码入口、现有脚本及原因。基于分析文档版本 CAS 保存，失败保留界面修正草稿。需要运行时，在现有项目组合/任务终端审核实际 executable/argv/cwd 后授权；安装、构建、运行与读取分析分别处理。

## 路径、容量与恢复

目录分析/独立复制拒绝链接、特殊文件、非规范 Windows 路径与越界。排除依赖、构建缓存、`.git`、`.everyonecode`；副本保留普通源码相对路径和字节，生成物和产品历史不作为副本来源。副本目标不得位于原源码内部，目录独占创建，文件 wx，不覆盖用户文件。

ZIP 支持普通单卷 stored/deflate、UTF-8/ASCII 文件名和数据描述符；先检查完整中央/本地头、路径、大小写碰撞、父文件碰撞、类型、范围、解压体积与 CRC，再创建目标。拒绝穿越、驱动器/UNC/反斜线、设备名、链接/特殊文件、`.git` 注入、加密、多卷、ZIP64 和未声明 UTF-8 的非 ASCII 名称；这些限制会明确显示，原 ZIP 保留。超限不截断为成功。

目录深度 30、10000 项、5000 文件、单文件 4 MiB、源码总量 32 MiB；ZIP 压缩输入 64 MiB、解压总量 32 MiB、5000 项。另受公共 JSON 50000 项、报告正文 900000 字符、导入记录 2 MB、结构节点 2000、接口种子 1000、历史每身份 100 条及日志尾部 200 条约束。最多四个活动导入；Git clone 120 秒，其余 Git 本地步骤 30 秒，继承 T004 的执行策略，不宣称 OS 沙箱。

取消保留已复制/解压文件和日志。后台/客户端中断后 running 改为 interrupted，不自动克隆、覆盖或恢复执行。检查目录、Git 任务和报告：成功的部分保留；可重新选择目标目录只读分析，或选择新目录名重试导入。报告 CAS 冲突时选择最新导入记录/分析文档，或重新分析目标目录；不要强制覆盖。SQLite 报告与文件日志是协调的两份记录，不能宣称天然单一原子事务。

三端同期首发和 T045/T066 的 all_done 门槛保持。T041 的真实模型建议、系统凭据管理器与外部私有仓库认证，以及其他前置外部验收，继续继承；公开 HTTPS 克隆和本地仓库不能代替这些验证。

协议依据：查阅于 2026-10-12 的 [TypeScript Compiler API](https://github.com/microsoft/TypeScript/wiki/Using-the-Compiler-API)、[Git clone](https://git-scm.com/docs/git-clone)、[PKWARE APPNOTE](https://pkware.cachefly.net/webdocs/casestudies/APPNOTE.TXT)。验证入口 `pnpm verify:task -- T025`；真实公开仓库专项 `node tooling/verify-import-public-git.mjs`。
