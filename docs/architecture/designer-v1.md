# T022 设计画布与编辑事务

> 当前范围 windows-web-android-v1（2026-10-26）以[发布范围](../releases/windows-web-android-scope.md)及[机器清单](../releases/windows-web-android-scope.json)为准。下文保留原模块契约、格式和历史验证机制；旧“三端同期／全部前置 done”门槛由当前独立验收子项与有效证据替代。Apple 专属执行暂停且后台拒绝，原资料与证据可读／导出保留；所有非 Apple 和共享逻辑完整验收。

入口：`pnpm dev:desktop` → 选择身份/项目 → “设计模型” → 读取目录或新建设计。旧窗口布局可从“打开标签”选择。Web、Android、iOS 分别保存自己的目标设计；移动语义画布用于编辑，原生 Widget 运行与构建由后续任务验收。

## 数据和消费者

画布与“设计 JSON”共享 T021 schemaVersion=2 的 DesignDocument，不从 DOM 或截图反推数据。`@everyonecode/design-engine/editor` 是浏览器安全入口，提供 `editSchema`、`editDesign`、`parentOf`、`subtreeIds` 和 `canContain`。操作产生独立校验后的草稿，不修改传入对象或执行副作用。所有新 ID 由 T002/domain 的 createStableId 产生；复制子树生成新定义 ID，共享实例复制仍指向原模板与原覆盖目标。

renderer 在当前草稿上执行 insert/move/duplicate/remove/update、页面、状态、共享组件和绑定操作。每个结果重新通过 designSchema：重复路由、环、多父节点、递归模板、悬空绑定、在用页面/状态删除、覆盖目标删除或结构身份修改明确拒绝。未知字段按操作返回具体字段诊断。超限保留原结构；沿用 T021 的 100 页面、2000 定义节点、30 层树/展开、200 模板、200 状态等容量。

“保存设计事务”仍走原 design.execute → 校验来源的 main → storage worker → DesignEngine.commit → LocalStore SQLite/CAS；没有新增 IPC、数据库或 SQL 迁移。编辑使已有源码映射 stale。生成器继续读取同一保存设计和稳定 ID；T021 的转换预检仍会拒绝没有声明支持的列表、样式、表单事件等，不能把画布可编辑误称为已有生成器支持。

## 操作

- 从组件库拖入容器，或选中容器/其子元素后点击添加。指针移动超过5像素才开始拖动；只接受当前画布定义容器。放在共享/列表模拟 occurrence 上不替用户猜测结构目标；可在结构树选择定义再通过移动目标或键盘编辑。放到画布外取消，不提交事务。已有元素可以拖动重新嵌套；根节点不能移入自身或其后代。
- 表单与弹窗复用 container，分别以 props.role=form/dialog 记录语义；列表使用 list 和子节点模板，模拟行用 occurrence 区分，没有为每行伪造新定义 ID。列表模拟数据每行一项，最多100项显示；复杂 JSON 由同一个设计 JSON 编辑器保存。
- 属性包含名称、文字、输入类型/必填/最短长度、备注、显示条件、布局方向/间距/对齐/尺寸、网格列数/偏移、颜色/背景/内边距/字号/圆角。只渲染白名单样式和值，没有 HTML 注入、eval、脚本或远程资源加载。自定义节点/布局显示没有可视化渲染器并保留原语义。
- Web 的 phone/tablet/desktop 断点宽度为360/768/1100，方向覆盖保存在 platformExtensions.web.responsive；Android/iOS 独立保存 semanticsLabel。移动宽度预览不表明实际原生运行通过。共享模板可从页面选择器进入；组件库展开全部页面实例路径及包含未使用模板的定义引用，供保存前核对影响。局部实例 overrides 保留，可在设计 JSON 编辑并按模板目标校验。
- 事件面板支持 activate/change/submit 与 navigate/set-state/submit；状态和绑定面板保留字段路径。引用绑定到稳定页面/状态 ID，删除被引用对象先提示解除引用。没有把文档文字解释为执行权限。
- 画布获得焦点时 Ctrl+D 复制、Delete 删除、Alt+↑/↓ 排序、Ctrl+Z/Ctrl+Shift+Z 撤销/重做；输入、选择和按钮中的按键不触发树操作。草稿历史各最多100步；保存/读取后采用 T021 的持久撤销/重做、快照与历史，恢复写新版本。

## 模式与恢复

设计模式允许拖放和属性编辑；选择模式仅选择定义，输入只读、按钮不提交，form 提交处理始终 preventDefault；运行模拟在内存中应用状态/跳转/表单校验。模式、数据标识、模拟提交次数和日志始终可查看。运行模拟没有后端请求、工程代码执行或原生构建声明；退出模式重置模拟状态，设计定义不受模拟输入影响。

画布草稿锁定范围切换和关闭；保存冲突或后台失败保留同一草稿及原因。修正结构错误后可继续保存；CAS/断连/取消等待时先把草稿另存，点击“读取设计保存版本”核对实际提交结果，再继续编辑。取消等待不撤销已提交 SQLite 事务。JSON 未通过校验时停止画布编辑，保留 JSON，修正或明确读取保存版本；不会用默认空设计覆盖它。

最后成功保存的设计可在完整客户端退出后恢复，未保存草稿不能宣称可在崩溃后恢复。数据库损坏或未来版本保持 T003/T021 的保留原库/journal/副本与兼容历史恢复规则；源码、远程副作用的整体恢复仍属 T037。

## 验证

`pnpm verify:task -- T022` 实际执行标准四项检查、画布专项与设计/工作台/存储/契约/工程回归；所有证据限制到 artifacts/evidence/T022，不覆盖前序任务。普通专项默认写 current/designer 或 current/designer-ui。`node tooling/handoff-designer.mjs` 比较开工源码、717份前序证据、任务索引仅三字段变化、最终制品和报告链接；T045/T066 仍要求所有前置 done 与完整真实环境验证。
