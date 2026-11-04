# Windows 工作台与预览边界（T005）

入口：`pnpm dev:desktop`。默认资料标签连接 T003 本地 SQLite；底部任务区连接 T004 的同一运行内核。左侧项目目录按当前身份过滤，对象树显示实际范围对象；点击对象查看版本及 JSON。选择现有项目并点击“打开项目窗口”打开独立窗口，同一身份/项目再次打开会聚焦既有窗口。每个窗口的资料服务、当前范围及任务订阅独立，运行内核和数据库共用。

顶部支持打开/关闭标签、双栏分屏、选择第二标签、属性区及任务区显隐、调整三个区域尺寸。“代码视图”说明尚未绑定源码及后续项目控制台入口；没有任意文件 API 或伪代码编辑器。设计画布、Agent、Provider、Git、元素映射及完整上下文尚未接入，有明确状态和下一步。属性 JSON 不代表提交给模型的上下文；没有请求时 Token 与资料清单不会伪造为 0 或已提交。

布局使用 `@everyonecode/ui/workbench-protocol` 的 v1 schema，经 Command/CommandResult 校验及关联 ID 核对；renderer 无 Node 依赖。`userData/workbench/windows.json` 仅保存身份/项目稳定引用、布局、正常窗口矩形、最大化状态及最后范围，最多 200 项。异步队列将完整新 JSON 写到 `.pending` 后同目录原子 rename；界面收到写入结果才显示已保存。正常关闭等待保存，重开恢复项目布局，离屏矩形回到默认窗口。多个项目窗口关闭顺序决定下次客户端首先打开的范围；其他项目可再次打开独立窗口。范围失效时回到本地资料入口，不删除源数据。

损坏或未来格式的布局文件保留原字节，界面给出错误；不静默覆盖。关闭客户端后备份 `windows.json`，核对权限，修复或移走损坏文件，再重开使用默认布局。写入失败保留当前窗口布局，重新读取核对磁盘版本。布局文件不是源码或数据库备份；强制退出前尚未收到成功保存的变化可能未提交。资料迁移/恢复沿用 local-storage-v1.md，任务未知结果沿用 runtime-v1.md。

工作台窄 IPC 是 `workbench.execute`：read、save-layout、open-window、open-preview、close-preview、preview-bounds。主进程校验已登记窗口、主 frame、精确产品 URL、参数数量、Command 与当前范围，再解析专用 schema；新项目窗口目标必须属于当前身份的实际项目目录。renderer 没有创建任意 URL 窗口、任意进程/文件、密钥或 Electron IPC 通道的入口。

项目预览输入只接受无凭据的 `http://127.0.0.1:端口` 或 `http://[::1]:端口`。主进程创建独立 WebContentsView 和每次新建的非持久 session；不加载 preload、不共享产品 cookie/storage、不登记产品协议，禁用 Node/子 frame Node，启用 contextIsolation/sandbox/webSecurity。仅所选 loopback 主机/端口的 HTTP/WS 请求可通过，file/data/产品协议、其他 origin、权限、下载、弹窗和 webview 均拒绝。离开预览标签隐藏原生视图，关闭或切换范围销毁；加载失败、进程中断、15 秒超时和取消均有明确状态。URL 不保存到布局文件，不持模型凭据。仅本地开发预览，T027 将接入源码映射、DOM 选择及项目运行；移动运行仍分别由 T028/T030 实现。

实现使用固定 Electron 44.7.0 的本地类型与真实窗口验证，并核对 [WebContentsView 官方 API](https://www.electronjs.org/docs/latest/api/web-contents-view) 和 [Electron 安全建议](https://www.electronjs.org/docs/latest/tutorial/security)。renderer 隔离不代表经授权的 Node 项目进程具备 OS 文件/网络沙箱，T004 的边界保留。

验证：`pnpm verify:task -- T005`。标准清单包含 lint、类型、实际 SQLite/进程/布局测试、构建、原生工作台、多窗口/独立预览、T004/T003/T002/T001 回归。全部证据保存到 artifacts/evidence/T005，前置回归使用独立子目录。运行测试均采用隔离 userData、真实 loopback HTTP 与实际 Node 进程；目录选择器的测试仅在返回路径边界供给隔离目录，不声称人工操作原生对话框。
