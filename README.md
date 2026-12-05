# everyonecoding

everyonecoding 是基于开源项目 [Pi](https://github.com/earendil-works/pi) 二次开发的桌面编程工作台。它通过 RPC 连接 Pi 官方 CLI，无需修改 Pi 源码。everyonecoding 采用 [MIT 许可证](https://opensource.org/license/mit) 开源。

## 核心特色：选中前后端元素，让 Pi 修改代码

- **改前端**：在「前端可视化」中右键点选页面元素，把元素引用加入对话草稿。例如，选中一个按钮，告诉 Pi：“把这个按钮的文字改为‘保存草稿’。”
- **改后端**：在「源码图谱」中右键点选对应的后端代码节点，把源码位置加入对话草稿。例如，选中校验函数，告诉 Pi：“输入为空时，返回明确的错误提示。”

选中元素只会添加引用，不会立即改动代码。确认目标、补充要求并发送后，Pi 才会按当前工具权限处理。

## Windows 便携版

[下载 Windows x64 正式版](https://github.com/2595001965/everyoneCoding/releases/latest)。任选一种：单文件 EXE 首次启动会解压到当前用户的缓存，后续启动复用缓存；ZIP 版请完整解压后双击目录中的 `everyoneCoding.exe`，不要单独移动该文件。此版本内置 Node.js 24、Pi CLI 1.7.0 和源码图谱，不需要全局安装 Pi、Node 或 npm。首次使用模型仍需自行登录或配置 API Key；没有随包分发账号、会话或凭据。内置 Pi 随桌面版本更新。

建议使用 [magpie](https://usemagpie.ai/docs/start) 配置 provider。

从源码构建 Windows 便携版：主项目和 `source-trace-atlas` 分别执行 `npm ci`，准备官方 Node 24 Windows x64 解压目录和单独安装的 `@earendil-works/pi-coding-agent@1.7.0` 软件包目录。在主项目执行 `node scripts/prepare-runtime.js <Node目录> <Pi包目录> <图谱目录>`（使用全新的 `.bundle`），再执行 `npx --yes --package=electron-builder@26.0.12 electron-builder --win zip --x64 --publish never`。

## 怎么启动

双击 `start.bat`。首次运行会自动装依赖。

Windows 下，点主窗口的 **×** 或按 **Alt+F4** 会隐藏到系统托盘，当前会话和后台任务继续运行。**左键单击 everyoneCoding 托盘图标**会显示并最大化原窗口，**右键单击图标**会直接退出软件。普通最小化按钮仍收起到任务栏。图标若未显示，可展开任务栏通知区域的隐藏图标。

想手动启动：

```bash
npm install
npx electron .
```

> 如果你的环境里设了 `ELECTRON_RUN_AS_NODE=1`，必须清掉它，否则 Electron 会以纯 Node 模式启动、界面起不来。`start.bat` 已经处理了这一点。

## 实时源码图谱

首次在 `everyonecoding/source-trace-atlas` 下运行 `npm ci` 和 `npx --no install-electron`（建议使用 Node.js 24）。启动 everyonecoding后，点击顶部「源码图谱」，默认使用当前工作目录。两个查看工具都可以独立「切换项目」或恢复「跟随当前项目」，不会改动 Pi 的工作目录。

图谱窗口每约 1.5 秒检查源码是否变化，内容改变才重新生成图谱。可按源码文件筛选、点击节点或连线定位源码；选择旧构建会暂停跟随最新源码，点击「跟随最新源码」恢复。图谱只展示静态分析结果，everyonecoding 的 IPC/RPC 不在运行轨迹采集范围内。源码快照只在当前项目的图谱窗口会话保留，切换项目或关闭窗口会停止旧服务。

## 前端可视化

点击顶部「前端可视化」后，可自动查找选中项目的静态入口、手动选择项目内的 HTML，或打开已运行的本机开发地址。自动查找依次检查 `dist`、`build`、`out` 和项目根目录中的 `index.html` / `index.htm`，不会执行项目命令。处于跟随模式时，工作目录切换会让已打开的预览改为新项目的静态入口；找不到入口则关闭旧预览并提示，不会沿用旧项目的开发地址。

## 架构

三层结构，界面不直接接触 pi 进程：

```
浏览器界面  ──IPC──>  Electron 主进程  ──JSONL──>  pi --mode rpc
（渲染进程）          （桥接层）                    （官方 CLI）
```

选 RPC 而不是 SDK 嵌入的理由：

- **进程隔离** —— pi 崩了界面不崩，点「重启 pi」即可恢复
- **零侵入** —— 不改 pi 源码，官方升级后界面照常可用
- **协议完整** —— 提示、转向、排队、中止、分叉、压缩、模型切换全覆盖

## 已实现的能力

| 区域 | 能力 |
|---|---|
| 对话流 | 流式文本、思考块（可折叠）、工具卡片（参数 / 输出 / diff）、用量小字 |
| 工具卡片 | `edit` 显示增删行数与彩色 diff，`bash` 流式输出，成功且内容短时自动折叠 |
| 顶部 | 模型切换（按 provider 分组）、思考级别切换、目录切换、明暗主题 |
| 左侧 | 会话列表（可切换历史会话）、工作区文件树（工具动过的文件高亮） |
| 右侧 | 上下文占用进度、费用 / 工具调用 / 消息数 / token 统计、会话操作、可用工具与命令、pi 原始输出 |
| 输入区 | 三档工具权限、斜杠命令补全、`@` 引用文件、粘贴或拖放附图、运行中选择转向或排队、中止 |
| 分叉树 | 画出 pi 的会话条目树，高亮激活路径，虚线标出已放弃分支 |
| 扩展 UI | 完整支持 `select` / `confirm` / `input` / `editor` 弹窗，以及 `notify` / `setStatus` / `setWidget` / `setTitle` / `set_editor_text` |

## 三档权限

在输入框工具栏切换。运行中不能切换；空闲时切换会重新连接 Pi，并恢复已保存的当前会话。重开工作台或切换工作目录时，默认回到「帮我批准」。

- **计划**：只给 Pi 提供 `read`、`grep`、`find` 和 `ls`，禁用「可用命令」里的「运行终端命令」。
- **帮我批准**：只读工具直接运行，写入、编辑和命令执行需逐次批准。批准只对当前调用有效；关闭、拒绝或超时均不执行。
- **完全允许**：二次确认后取消工作台加的工具审批，恢复 Pi 原有配置。前两档不加载其他扩展和 MCP，以避免绕过审批。

## 几个实现上的坑

**JSONL 切分不能用 `readline`。** Pi 的协议只按 LF 分记录，但 JSON 字符串里可以合法包含 `U+2028` / `U+2029`，而 Node 的 `readline` 会把它们也当成行边界。所以 `pi-bridge.js` 里手写了按字节切分的 `JsonlSplitter`。

**渲染层脚本必须包 IIFE。** 四个 renderer 脚本都是普通 `<script>`（不是 ES module），共享全局作用域。如果各自用 `const $ = ...`，后加载的文件会直接报 `Identifier '$' has already been declared`，整个 app.js 都不执行——表现是界面正常显示但状态栏永远停在「未连接」。

**`hidden` 属性会被组件自己的 `display` 覆盖。** `.queue-bar { display: flex }` 会盖掉浏览器默认的 `[hidden] { display: none }`，所以样式表里显式加了 `[hidden] { display: none !important }`。

**`get_state` 不返回工具列表，也没有 `autoRetryEnabled`。** RPC 协议里没有暴露只读的工具列表命令，所以「可用工具」是用内置清单加会话里实际调用过的工具名合并出来的；「自动重试」那一栏换成了 `get_state` 真正返回的排队模式。

## 目录结构

```
everyonecoding/
  electron/
    main.js         窗口、IPC 注册、生命周期
    preload.js      contextBridge 暴露受限 API
    pi-bridge.js    pi 进程管理与 JSONL 协议
    sessions.js     会话文件扫描、工作区文件树
  renderer/
    index.html      页面骨架
    styles.css      明暗双主题样式
    utils.js        DOM 工具、格式化、轻量 Markdown
    messages.js     消息与工具卡片渲染
    forks.js        会话分叉树
    app.js          状态、事件分发、交互
  scripts/
    smoke-bridge.js 桥接层冒烟测试（不启动界面）
    trace-events.js 事件流追踪（打印 pi 推送的完整事件结构）
    verify-ui.js    界面自动化验证（启动真实窗口、截图）
```

## 调试脚本

```bash
# 只验证 pi RPC 通道，不启动界面
node scripts/smoke-bridge.js "F:/code/program/everyonecoding"

# 看 pi 推送的事件长什么样
node scripts/trace-events.js "F:/code/program/everyonecoding" "你的 prompt"

# 界面自动化验证 + 截图（输出到 verify-out/）
env -u ELECTRON_RUN_AS_NODE ./node_modules/electron/dist/electron.exe \
  scripts/verify-ui.js verify-out "F:/code/program/everyonecoding"
```

## 已知限制

- **跨平台**：Electron 本身支持 Windows / macOS / Linux，但 `start.bat` 是 Windows 专用。macOS / Linux 直接 `npx electron .` 即可。
- **会话删除**：界面目前只支持切换和新建会话，不支持删除。删会话需要直接删 `~/.pi/agent/sessions/` 下的 `.jsonl` 文件。
- **权限范围**：权限控制 everyonecoding 的工具与「运行终端命令」入口，不是操作系统沙箱；放行的命令以运行工作台的用户身份执行，可访问该用户有权限的路径。

## 赞助支持

如果 everyonecoding 对你有帮助，欢迎请作者喝杯咖啡。你的支持会用于持续维护和迭代这个项目。

<table>
  <tr>
    <td align="center"><img src="docs/sponsor/alipay.jpg" width="220" alt="支付宝收款码"></td>
    <td align="center"><img src="docs/sponsor/wechat.jpg" width="220" alt="微信收款码"></td>
  </tr>
  <tr>
    <td align="center">支付宝</td>
    <td align="center">微信支付</td>
  </tr>
</table>
