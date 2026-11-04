# Web 实际预览与元素映射（T027）

> 当前范围 windows-web-android-v1（2026-10-26）以[发布范围](../releases/windows-web-android-scope.md)及[机器清单](../releases/windows-web-android-scope.json)为准。下文保留原模块契约、格式和历史验证机制；旧“三端同期／全部前置 done”门槛由当前独立验收子项与有效证据替代。Apple 专属执行暂停且后台拒绝，原资料与证据可读／导出保留；所有非 Apple 和共享逻辑完整验收。

入口：`pnpm dev:desktop` → 项目控制台打开普通源码/已生成源码 → 项目预览 → 填写本地开发地址。在“Web 元素与源码检查”填写 React/Vite 子应用目录（根目录为 `.`），检查实际启动命令，审核 executable/argv/cwd 后授权运行。已有服务可直接“连接 React 开发映射”。开发服务器绑定 loopback、严格端口、运行上限一小时；完整加载项目 Vite 配置和代码是被授权的真实执行。缺依赖在项目控制台检查并单独审核安装，不自动运行清单脚本。后台沿用 T004 JobRunner、进程包含器与真实 SQLite JobEvent；启动失败、端口占用、取消、持久日志/退出码及手动恢复均有入口。

产品 renderer、可信 main/worker、项目 Chromium 是三个不同的域。保留 T005 的独立临时 session、无 preload、sandbox/contextIsolation/webSecurity、无 Node/产品协议/权限/下载/弹窗，只允许所选 loopback origin 的 HTTP/WS。后端跨端口从项目自身的 Vite proxy 接通。地址不携带凭据；开发映射入口不接受 URL 查询参数。服务程序仍拥有授权用户权限，执行策略不构成 OS 沙箱。

主进程使用 [Electron Debugger](https://www.electronjs.org/docs/latest/api/debugger) 的 CDP Fetch/Runtime/Network/Page 接口。仅拦截所选 origin 的本地 `.tsx`/`.jsx` 开发模块；worker 根据绑定项目目录读取真实源码，使用固定 TypeScript AST，检查 Vite 单源内联 source map 的 `sourcesContent` 与原始文件一致，再按 JSXDEV 的原生 tag、行、列定位原 JSX，追加开发期 `data-ec-preview` 标记。标记包含已有统一 UUID 和 SHA256；不写源文件、不执行源码来识别、不修改最终生产产物。插入标记后删除失效的编译行偏移 sourcemap，不向用户声称那些旧偏移仍准确。未知变换、生产产物、缺 source map、路径越界、文件变化均降为运行时选择，并显示实际原因。

隔离 world 的检查代码在文档脚本之前注册 capture 监听，没有暴露 IPC binding 或主进程对象。main 只在该 world 读取经过 schema 校验的 DOM 数据；项目 world 看不到 `__ecPreview`。设计检查只读；元素选择模式拦截点击、指针、键盘、提交等业务输入，显示即时高亮；运行模式执行真实业务。每次导航重新安装，模式保持。DOM 层级可选择父目标，源码组件名独立展示。页面给出的 marker 属于不可信数据，worker 始终核验当前注册映射与真实文件 SHA256；看起来像 UUID 不足以得到源码定位，页面也没有修改源码 API。

UUID 复用：显式生成 `data-ec-node` 沿用 T021/T023 的身份；首次普通源码沿用 T025 当前哈希报告的身份。无显式 UUID 时，备注仅在同一文件、组件、tag、静态 id/name/data-testid/key 签名的前后候选各唯一时保持。多个同签名候选不按序号、显示文字或相邻行猜测；无法匹配变为待关联。动态列表运行实例具有独立 runtimeId，备注默认关联源码模板；不承诺没有稳定业务键的实例跨刷新保持同一业务项。

真实请求、HTTP 状态/网络失败、控制台和未处理异常由 Chromium 捕获。URL 仅记录 origin/path，不保留 query、header、cookie、request/response body；日志经过既有脱敏并限制最近 200 条。当前模板和检查操作 ID 是查看范围，不能当作证明请求由该事件或后端处理函数引发。完整接口/备注关联和因果链由 T031/T033/T034 接续。浏览器日志属于当前预览 session，关闭后不保留；进程日志、映射和备注保存在 SQLite。

| 区域 | 实际支持与降级 |
| --- | --- |
| 普通标记 DOM | 原生节点高亮/层级/源码/声明 JSX 事件；哈希不符只做运行时备注 |
| Portal | 同文档标记保留，DOM 父层级和源组件分别显示 |
| 动态列表 | 各 DOM 实例 runtimeId 独立，共用源模板 UUID；无键不猜业务实例 |
| 开放 Shadow DOM | 遍历/选择/高亮；缺开发标记只做运行时备注 |
| 封闭 Shadow DOM | 内部不可访问，只选择宿主，显示区域限制 |
| iframe | 仅宿主选择；选择/设计模式遮罩阻止内部业务输入，跨源被网络策略阻止；子 frame 不提供产品桥 |

关联记录使用版本化 `everyonecode.preview` 普通 document，复用实际 `page`/`element`/`annotation` EntityRef、身份/项目隔离、CAS 和不可变历史，未增加新数据库迁移。保存备注时实际 Annotation 与注册文档在一个 SQLite batch 中提交。刷新/HMR 读取当前 DOM 和当前源码；未匹配备注保留正文与来源，人工选中后“将此备注关联当前元素”写新版本。运行时无标记备注只对该文档 generation/runtimeId 有效，刷新后待关联。不能从同名元素自动找回。代码编辑一直未提供：`editable=false`，可靠定位也不是修改授权。

容量：DOM 清单最多 300 可见节点、扫描最多 10000 元素，截断显式显示；映射最多 2000，备注 200，路由 100，注册文档 900000 字符；开发模块与原文件沿用 4 MiB 限制。截断时不存在于清单的目标只能显示待核对，不判为确实删除。超过存储容量明确失败并保留草稿/历史。

失败恢复：缺服务/非零/端口冲突先读取持久运行任务；停止后重新检查并授权，不自动重启。映射异常保留实际页面与运行时备注，源码失效不能自动修改。CDP detach（包括打开 DevTools）、IPC/worker 中断先保存外部草稿，关闭并重新连接；页面在导航中时等待加载结束再读取。未收到备注提交结果应重新读取最后保存版本，不盲目重复提交。CAS 冲突保留旧正文，不覆盖其他窗口修改。客户端重开恢复持久备注为待关联，连接真实服务后再次核验。绑定目录变更后原注册资料保留并拒绝覆盖，应恢复原绑定核对后迁移资料。

Web、Android、iOS 同期首发不变。这个入口验证 Web 真实链路；原生移动、认证 Apple Runner、真实 OAuth/Provider、私有 Git 认证等继承项仍须由相应任务完成，T045/T066 所有前置 done 的门槛不因本任务通过消失。


## 2026-10-29：显式 API 来源授权

preview.execute 的 connect 请求新增可选 backendOrigins（最多4个origin），旧请求省略时保持仅前端来源。主进程先规范化并校验 HTTPS 或本机 HTTP 来源，拒绝凭据、路径、查询和片段；校验通过后才替换当前预览。仅 resourceType=xhr 可访问显式授权后端；前端脚本/HMR沿原来源工作，跨源frame、脚本、导航、下载、产品协议和IPC边界保留，webSecurity与CORS不关闭。授权仅属于本次连接，UI修改后重新连接生效，不把项目代码中的URL自动当成授权。

实现：apps/desktop/src/node/preview-network.ts、preview.ts、main.ts，packages/preview-web/src/protocol.ts及预览面板。策略3/3和实际Chromium授权/拒绝回归通过；真实安装版跨端口POST与SQLite读回补验见 docs/releases/continuation-2026-10-29.md。
