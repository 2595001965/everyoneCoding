# T000 版本与来源清单

记录日期：2026-10-11（Asia/Shanghai）；2026-10-14 复验确认版本未变并重跑全部本地检查（见下）。默认版本由 [ADR-0001](../architecture/ADR-0001.md) 固定；“选定”与“已安装/已验证”分开记录，不使用浮动 latest 安装。

## 2026-10-14 复验（T000 重执行）

`node scripts/verify.mjs` 重跑：lint / typecheck-web / typecheck-node / compile-node / build-web / backend / web-runtime / desktop 全部 passed（exit 0），postgres 保持 not_run（未配置 BASELINE_POSTGRES_URL），与 10-11 记录一致。当日本机工具链：Node 24.21.0、npm 11.19.0、pnpm 12.6.0、Git 2.55.0.windows.3；flutter/dart/java/adb/sdkmanager/psql/docker 仍缺席，14 项外部环境变量仍未配置。`handoff-check.mjs` 已更新：不再要求 T000 之后的其他任务指纹永不变化（后续任务合法推进了 29 个任务的状态记录），改为校验每个演进任务的状态值合法且其 report 文件真实存在；本次运行 passed。`evidence/verification.json`、`desktop.json`、`desktop-window.png`、`web-window.png` 已刷新为本次运行产物。补充事实：本次复验命令实际在 Windows PowerShell 5.1.26100.9549（Desktop 版）下执行，而不是 10-11 记录的 PowerShell 7.6.5；两种 Shell 都能运行本原型命令，但脚本若引用 7.x 专属能力需先核对版本。

## 实际环境与原型直接依赖

| 项目 | 精确版本 | 实际状态 |
| --- | --- | --- |
| Windows 11 专业版 x64 | 10.0.26300 / build 26300 | 本次原型运行主机 |
| PowerShell | 7.6.5 | 实际命令输出；与初始环境提示的 7.6 不同，以实测为准 |
| Node | 24.21.0 | 本机和 Electron 内置版本均已验证 |
| npm | 11.19.0 | 独立原型安装与 lock 生成 |
| pnpm | 12.6.0 | 已安装并查询版本；工作区安装/命令留给 T001 |
| Git for Windows | 2.55.0.windows.3 | 命令可用；当前目录不是 Git 仓库，`git status` 退出 128 |
| Electron | 44.7.0 | 原生窗口、隔离和 IPC 检查通过 |
| Electron Chromium | 152.0.7977.130 | 窗口运行时实际返回 |
| React / react-dom | 19.3.0 / 19.3.0 | 构建与交互通过 |
| TypeScript | **6.0.3** | 编译、JSX AST、语言服务通过；7.0.2 被拒绝作为源码分析基线 |
| Vite | 8.3.4 | build 与本地 preview 通过；本原型未安装 React Fast Refresh 插件 |
| Fastify | 5.12.5 | 实际 loopback HTTP 通过 |
| pg | 8.23.1 | 已安装；真实 PostgreSQL 连接 `not_run` |
| Playwright | 1.64.0 | Electron 与独立 Edge 自动化通过 |
| ESLint / typescript-eslint | 10.12.0 / 8.71.1 | lint 通过，peer 范围支持 TS 6.0.3 |
| @types/node | 24.19.2 | 与运行时主版本匹配，类型检查通过 |
| @types/react / @types/react-dom | 19.3.0 / 19.3.0 | 类型检查通过 |
| SQLite（node:sqlite 内置） | 3.53.4 | 两种 Node 运行域探测及文件/回滚/FTS5 实验通过 |
| Microsoft Edge | 155.0.4283.45 | 独立 Web headless 运行与点击通过 |

直接依赖见 [package.json](../../spikes/baseline/package.json)，完整传递依赖与 integrity 见 [package-lock.json](../../spikes/baseline/package-lock.json)。所有 npm 依赖通过官方 `registry.npmjs.org` 查询/安装；不修改用户已有全局 registry。T001 将这些固定版本纳入 pnpm 锁文件并验证工作区，不能直接把 spike 当成生产架构。

Electron 44 将二进制下载放在首次调用入口时执行。本机 Node 默认 fetch 没有使用现有 HTTPS_PROXY，首次启动下载失败；通过进程级 `NODE_USE_ENV_PROXY=1` 执行官方 install.js 后成功，下载器使用 npm 包自带 checksums 校验。未禁用证书/哈希检查。二进制和 node_modules 留在被忽略目录；本次没有 Windows 安装包或发布签名验证。

## 选定但未安装的移动和数据库基线

| 项目 | 精确选定值 | 来源 / 状态 |
| --- | --- | --- |
| Flutter stable / Dart | 3.47.7 / 3.13.5 x64 | 官方 Windows archive；未安装 |
| Flutter 源码 ref | `abaf9c523780a608bd46686fd5e53740a07077f8` | official release metadata |
| Flutter Windows zip SHA256 | `c2c875da25a1a1448d18ee4e8f398b2f6fce888b4775d8f9130538e16d826cb4` | 元数据值；zip 未下载，因此没有本地下载哈希验证 |
| Gradle / AGP / Kotlin | 9.3.1 / 9.1.0 / 2.4.0 | 固定 Flutter 提交中的模板；未安装/未构建 |
| Android SDK compile / target / min | 36 / 36 / 24 | 同一模板；模拟器验收目标 API 36 x64，设备目标 arm64 |
| Android NDK | 28.2.13676358 | 同一模板；未安装 |
| Eclipse Temurin JDK | 21.0.12.1+1-LTS | Adoptium 官方元数据；未安装 |
| macOS / Xcode | 26.6 / 27.0（Apple Silicon Runner） | Apple 官方支持表选择；环境未提供 |
| iOS SDK / 模拟器 / 部署下限 | 27.0 / 27.0 / 15.0 | 所选 Xcode 与 Flutter 模板；设备与模拟器均未验证 |
| PostgreSQL | 18.6 | [官方受维护版本表](https://www.postgresql.org/support/versioning/)；未发现测试服务或 URL |

Android Build Tools、platform-tools、SDK command-line tools 的实际修订号在 SDK 安装后记录于 T028 报告；本次没有 SDK，不能填写虚构的 installed revision。Xcode 的 build number、设备镜像、CocoaPods（首个插件确实需要时）和签名身份在 Runner 入网时记录；未安装项仍不构成通过证据。

## 外部产品与证据

DeepSeek Harness 来源是 [官方产品](https://www.deepseek.com/harness/) → [官方仓库](https://github.com/deepseek-ai/deepseek-harness)，master 提交 `d743267388641bc76f17c45ce8b4c231aed1d32c`。官方 latest-release API 本次返回 404，因此记录提交，不编造发行号。T063 的真实会话/skill 格式及适配版本尚未验证。其余四个导入工具版本等获得授权样本后在 T059～T062 固定，当前不宣称兼容。

[sources.json](../../spikes/baseline/evidence/sources.json) 保存直接依赖的官方 URL、发行时间、engines、integrity，Flutter/JDK 元数据及移动模板摘录。[environment.json](../../spikes/baseline/evidence/environment.json) 保存本机探测范围与状态；[verification.json](../../spikes/baseline/evidence/verification.json) 保存实际命令、退出码和构建制品 SHA256。原型的锁文件是 T000 可复现证据，根目录工作区与业务模板属于 T001 等后续任务。
