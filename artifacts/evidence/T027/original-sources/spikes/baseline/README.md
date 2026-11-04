# EveryoneCode T000 最小基线原型

仅用于验证候选技术组合。没有生产工作区、账户、生成器、导入器、移动调试桥或完整业务服务；后续任务仍未开始。

环境：Windows 11 x64，Node 24.21.0；精确依赖见 package.json/package-lock.json。[ADR](../../docs/architecture/ADR-0001.md)、[版本](../../docs/engineering/versions.md)、[实际命令](../../docs/engineering/commands.md)、[报告](../../docs/coding/reports/T000.md)。

```powershell
Set-Location 'F:\code\program\everyonecode\spikes\baseline'
npm ci --registry=https://registry.npmjs.org --no-audit --no-fund
$env:NODE_USE_ENV_PROXY = '1' # 如果已有代理且需要它下载 Electron
node node_modules/electron/install.js
npm run verify
& ./scripts/mobile.ps1
node scripts/handoff-check.mjs
npm start
```

`verify` 顺序运行真实编译和检查，保存 evidence/*.log、verification.json、desktop.json、web.json、截图及构建哈希。PostgreSQL 未提供测试 URL 时记 not_run，不构成数据库集成通过；SDK 缺失时 mobile.json 中 analyze/test/原生 build/run 同样记 not_run。T000 聚合不是发布验收入口。

桌面窗口按钮可测试 React 交互和受控 IPC；主进程启动临时 loopback Fastify，并探测内置 SQLite；应用关闭时关闭服务器。预加载只公开 probe，不公开任意 IPC/文件/执行函数。独立 Edge Web 不带产品 bridge。测试用其他隐藏窗口调用同一 IPC 被拒绝。

`flutter-probe` 保存同版本原生 Widget 与测试源码；没有伪造 android/ios 编译成果。SDK 就绪后 mobile.ps1 在独立 generated 目录调用 flutter create，拒绝覆盖已有目录。iOS 原生构建/运行必须迁到实际 macOS/Xcode Runner。

保留失败尝试日志：首次 Electron 下载代理失败、一次自动化脚本调用了不存在的 require、一次 Windows 虚拟源路径未归一化。这些问题已经在当前脚本修复，最终结果以 verification.json 为准。TypeScript 7 候选记录保留为选型依据，最终固定 6.0.3。

node_modules、dist、Electron profile 和移动生成缓存被本目录 .gitignore 忽略。源文件、锁文件、脱敏证据、截图保留；未初始化 Git，未推送、打包或发布。
