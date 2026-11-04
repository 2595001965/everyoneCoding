# 独立源码副本验证

`node tooling/clean-check.mjs` 在当前 Windows 主机创建唯一的 `C:\Users\<用户>\EC-Clean\run-<随机值>` 私有任务目录。它不删除或重置原工作区，不复制原 `node_modules` 或编译产物，不在原源码目录安装依赖。旧的失败目录与证据保留。

复制范围是 apps、packages、templates、tooling、tests、docs、.github 及工程根清单、锁文件和配置。复制清单逐文件记录 SHA256。跳过 `.git`、`.gradle`、`.dart_tool`、Pods、ephemeral、node_modules、dist、build、artifacts 等缓存，以及真实环境文件、数据库、私钥、签名材料、local.properties、Generated.xcconfig 和 flutter_export_environment.sh。`.env.example`、`*.env.example`、普通 JSON 夹具及实际 `packages/secrets` 产品源码保留。包含范围内的符号链接、junction 和重定向根目录会使整轮失败；不会递归跟随。已排除的缓存目录不遍历。

根 `.npmrc` 仅接受不含凭据或替换表达式的 HTTPS registry 和已审阅布尔设置。个人与全局 npm 配置改为本次副本内两个独立的空文件，避免读取用户 registry token。子进程环境只继承必要 OS 目录、明确 SDK 路径、经过固定版本与可执行文件 SHA256 核验的 Electron、网络代理和 CA 配置；不继承未知 KEY、TOKEN、SECRET、PASSWORD、DATABASE_URL、NODE_OPTIONS 或 Electron Node 模式。原环境和原配置文件不被修改。代理凭据不写入报告，已知敏感环境值在日志落盘前脱敏。

依次执行 frozen-lockfile 安装、lint、typecheck、build，以及真实 desktop/platform 开发入口准备检查。任一非零退出会停止本轮并保留命令、退出码和日志；不会写成成功。证据默认位于 `artifacts/evidence/T001/clean-runs/<时刻>/`，也可用 `EVERYONECODE_EVIDENCE_DIR` 指定任务证据目录。完整验证只应在当前主机资源恢复且工程输入冻结后执行。

这是同一主机的独立源码、依赖安装、编译和开发入口验证。可以复用已授权 SDK、CA／代理、可信 Electron 和 pnpm 下载缓存；它不代表干净 Windows 虚拟机、第二台机器、Android 原生验收、安装升级或生产发布通过。源码副本中的运行资料和临时文件存放在副本自身 artifacts 下，当前用户的产品资料目录不会作为开发入口资料目录。

2026-10-27 的边界修复只运行了五项小型复制／junction／环境过滤回归及三个文件的语法检查，全部通过。完整 clean 检查尚未运行。最后的 lint 进程因当前主机内存提交耗尽而退出 134，保留在 `artifacts/evidence/current/clean-source-eslint.json` 和同目录日志，不能当作 lint 通过。等待主机资源恢复后先按交接命令重验 lint，再执行完整入口；不调整系统安全设置或删除用户缓存来绕过失败。
