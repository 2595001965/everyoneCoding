# T000 实际命令与 T001 工作区接口

执行日期：2026-10-11；[ADR](../architecture/ADR-0001.md) 决定版本，[依赖清单](environment-dependencies.md) 决定可运行环境。这是原 T000 时点的命令说明；根目录现在已有 package.json／pnpm 工作区。当前命令以 package.json 及实现为准，不沿用“尚未建立”的旧结论。

> 当前执行范围为 **windows-web-android-v1（2026-10-26）**：Windows 客户端、React Web、Flutter Android、平台 API／门户及全部其他非 Apple 功能。Apple 专属开发、预览、设备运行、构建、签名与验收暂停；已有资料、契约与证据保留。以[本次发布范围](../releases/windows-web-android-scope.md)及[机器清单](../releases/windows-web-android-scope.json)为准；旧三端正文保留其历史语义，不代表本次必须恢复 Apple 环境。



## 当前可运行的独立原型

在 PowerShell 中执行，每行独立命令：

```powershell
Set-Location 'F:\code\program\everyonecode\spikes\baseline'
npm ci --registry=https://registry.npmjs.org --no-audit --no-fund
$env:NODE_USE_ENV_PROXY = '1' # 仅在当前 Node 下载需要使用已配置 HTTP(S)_PROXY 时
node node_modules/electron/install.js
npm run verify
& ./scripts/mobile.ps1
node scripts/handoff-check.mjs
```

`npm ci` 是按锁文件重建入口；本次实际安装使用 npm install 精确版本，未执行新机器的干净检出验收。`install.js` 使用包自带 SHA256 校验，不能绕过 TLS/校验。无需额外安装 Playwright 浏览器：桌面使用已下载 Electron，Web 使用本机 Edge；找不到 Edge 时 Web 运行明确 not_run。

| 当前命令 | 实际职责与证据 |
| --- | --- |
| `npm run lint` | ESLint 检查原型 TS/TSX/CTS |
| `npm run typecheck` | 两套 tsc noEmit：Web 与 Electron/后台 |
| `npm run build` | 编译 node CTS 为 CJS，Vite 编译独立 Web |
| `npm test` | 构建后验证 SQLite 文件/回滚/中文检索、实际 Fastify HTTP、TS JSX/符号 API |
| `npm start` | 构建后打开最小桌面窗口；可点击计数与后台探测；这是 spike 的入口 |
| `npm run verify` | 顺序执行 lint、类型、编译、测试、独立 Web、Electron 和 PostgreSQL 探测；保存每步日志、退出码、制品哈希 |
| `npm run verify:postgres` | 缺 URL 保存 not_run；配置测试 URL 后执行真实临时表、numeric 字符串往返、唯一约束和 rollback；失败非零退出 |
| `& ./scripts/mobile.ps1` | 无 Flutter 时所有原生检查记 not_run；具备正确版本时创建一次独立 Android/iOS scaffold，执行 pub/analyze/test/Android debug APK；失败记 failed |
| `node scripts/handoff-check.mjs` | 验证原文件未变、交付链接存在、锁定依赖一致、成功/未执行证据与 T000 状态准确；2026-10-14 起对后续任务改为“演进任务状态合法且报告存在”，并分别输出 `otherTasksUnchanged` 与 `advancedByLaterTasks` |
| `& ./scripts/inventory.ps1` | 重做实际环境清单，记录变量是否存在，不输出秘密值 |
| `& ./scripts/sources.ps1` | 重新核对已固定的 npm/Flutter/Harness 版本及官方元数据；不是安装或验收 |

`verify` 退出 0 仅表示已运行的检查未失败；必须同时读 `evidence/verification.json`，其中 PostgreSQL 的 not_run 保留。移动 not_run 单独记录于 mobile.json。此聚合不接受为 `verify:release` 的通过证据。

PostgreSQL URL 只以环境注入，示例不含真实账户：

```powershell
$env:BASELINE_POSTGRES_URL = '<已授权测试库的连接串>'
npm run verify:postgres
```

移动 SDK/设备齐备后，先运行 mobile.ps1，检查生成目录与日志，再在 `flutter-probe/generated` 中验证选定设备（本次未运行）：

```powershell
flutter doctor -v
flutter --version --machine
flutter devices --machine
flutter run -d <Android设备ID>
flutter build apk --debug
```

macOS Runner 原生命令（当前暂停；仅明确恢复范围且环境就绪后使用）：

```text
sw_vers
xcodebuild -version
xcrun simctl list devices available
flutter --version --machine
flutter pub get
flutter analyze
flutter test
flutter build ios --simulator --debug
flutter run -d <iOS模拟器ID>
flutter build ipa --release --export-options-plist <经配置的签名导出配置>
```

签名 IPA 与模拟器制品分别验收。命令参数里的设备 ID / 签名配置来自实际环境，不能把占位值执行结果记为成功。mobile.ps1 拒绝覆盖已有 generated；需要重试时先检查并保存原成果，或在新隔离目录创建样本。macOS 的工程 scaffold 由同版本 `flutter create --platforms android,ios` 生成并复制相同 Widget 源码，不传 Windows 构建缓存。

## 当前范围验证入口（2026-10-26）

`verify:task -- Txxx` 默认读取当前范围并运行该任务当前本地检查；T045／T066 默认执行证据聚合。`node tooling/verify-release.mjs s1|full --run-local` 运行全部纳入本地检查，`--run-external` 运行具备执行器的当前真实外验，`--check=<检查ID>` 只重跑指定纳入项。`Txxx.ui` 对应任务 UI，原验收子项以 `Txxx.acN.current`／`Txxx.acN.apple` 映射；实际 ID 以 JSON 清单为准。历史验证器仅通过 `--historical` 显式复现，当前 Apple 执行仍拒绝，不借历史入口恢复范围。

用户本轮后续回复“暂无，跳过，继续推进任务”，只表示暂不等待正式发布／签名／真实登录所需外部输入，继续独立开发和验证；不表示免验、验收通过或实际已发布。这些纳入项保持真实 not_run／failed 并继续阻止最终发布，Apple 专属暂停清单保持独立。

## 已建立的工作区命令

| 根目录 pnpm 接口 | 行为与失败语义 | 主要消费者 |
| --- | --- | --- |
| `pnpm install --frozen-lockfile` | 固定 packageManager 12.6.0、Node 24.21.0 与依赖锁；干净环境可重复安装 | T001 / 全部 TS 任务 |
| `pnpm dev:desktop` | 启动真实 desktop/main/preload/renderer 及受控后台；端口/依赖失败可见 | T001/T004/T005 |
| `pnpm setup:desktop-runtime` | Windows x64：校验固定 Electron 官方 ZIP/EXE SHA256，解压到 LOCALAPPDATA 并实际原生启动；成功后仅配置本地 `.env` 的 `ELECTRON_OVERRIDE_DIST_PATH`，不改版本/沙箱；标准开发、测试和验证命令复用该位置 | 本机工作区磁盘兼容故障恢复 / T024 |
| `pnpm dev:platform` | 启动独立平台 API/portal；无 PostgreSQL 时报缺失，不伪造健康状态 | T001/T007～T011/T054～T057 |
| `pnpm lint / typecheck / test / build` | ESLint/tsc/node:test/Playwright/Vite 编排实际包；未实现包不创建占位测试 | T001 / 相应任务 |
| `pnpm verify:task -- Txxx` | 运行该任务已有验证，持久化 passed/failed/not_run 和退出码；未知编号失败 | 全部任务 |
| `pnpm verify:release -- s1` | T045 当前 Windows 中 Web／Android、四种登录、真实模型及全部纳入前置子项；failed／not_run／缺有效证据均非零 | T045 |
| `pnpm verify:release -- full` | T066 全部非 Apple 需求／AC／NFR与纳入前置子项，真实导入／skill／账本／生产交付；缺有效证据阻止通过 | T066 |
| `pnpm package:windows` | 生成可检验安装制品/哈希；开发、未签名、签名状态明确 | T044/T045 |

脚本跨 Windows/macOS 使用 argv、受控 cwd、超时与实际子进程退出码。Node 侧 native 命令编排不依赖 Bash，Windows `.cmd/.bat` 需显式兼容。T001 负责具体 workspace/CI，不在 T000 批量建立应用和业务服务。

## 技术决定的后续影响

直接依赖 T000：T001、T045、T066。其余技术消费者通过既有任务图依赖，没有新增边或循环：

- T002/T003/T004/T005：共享契约、SQLite/FTS5、后台隔离、窄 IPC、窗口。
- T007～T011、T054～T057：Fastify + PostgreSQL 平台域，四种身份接入和权威账本。
- T021～T024：版本化设计描述、React/Flutter 生成；T025～T028：TS 6 API、Dart 分析、真实预览/映射；T029/T030：远程 Apple 环境。
- T031～T040、T046～T049：稳定对象/源码关联、上下文、ChangeSet、局部修改及语义重构，不全仓文本替换。
- T044/T045/T065/T066：固定工具链、安装/签名/恢复、当前 Web／Android 联合与全部非 Apple 完整验收。
- T058～T064：仅按官方来源和真实样本固定迁移版本；DeepSeek Harness 身份保持官方产品。

切换条件及消费者迁移要求由 ADR 指定；本次保持原任务卡、依赖与需求覆盖表内容不变。

## T030 iOS 原验证入口（当前暂停）

当前范围不会启动 T030 Apple 专属执行；暂停单列，不算 passed，正常发布聚合排除该专属集合。下述为原验收机制历史说明，只在用户明确恢复范围且环境就绪后使用。`pnpm verify:task -- T030` 原机制通过专用验证器运行冻结源码检查、契约/前置消费者、真实 Flutter Tester 桥和默认沙箱 Electron iOS/远程构建/Android 界面。`--strict-external` 在 Apple 原生验收不完整时返回非零；没有配置不当作 passed。真实环境子集通过 `EVERYONECODE_IOS_VERIFY_CONFIG` 显式指定两个隔离样本及认证 Runner，自动测试不重放未知操作。业务提交、修改后重跑、Apple 断线/签名/编译失败仍需按 [实际验收步骤](../architecture/ios-runtime-v1.md) 留证。说明与证据状态以 [T030 报告](../coding/reports/T030.md) 为准。
