# 安装后 SDK 路径设置

Windows 客户端正常入口在创建后台 Worker 之前读取当前客户端资料目录中的 `settings/runtime-paths.json`。默认位置为 `%APPDATA%\@everyonecode\desktop\settings\runtime-paths.json`，独立资料目录使用自己的文件。配置属于本机客户端资料，不进入公开包，不读取源码项目的 `.env`，不修改用户或机器的系统环境变量。

进入“项目控制台 → 客户端SDK路径设置”，填写已有绝对目录，点击“探测SDK路径”，核对实际结果后“保存SDK路径（重启生效）”。支持 Flutter SDK、Android SDK、JDK、Android 用户配置及模拟器／AVD目录。Windows 路径须完整包含盘符或 UNC 共享；不展开环境变量，不接受相对路径、换行或 PATH 分隔符。留空字段使用系统已有环境；“清除已保存SDK路径”仅清除客户端配置，不卸载 SDK 或删除用户／AVD文件。

Flutter目录须含正常 Windows launcher、Dart SDK及固定版本元数据；当前基线为 Flutter 3.47.7 / Dart 3.13.5。Android SDK须含实际 ADB，JDK须含 java／javac；保存及启动校验实际工具身份和版本输出。`ANDROID_HOME`与`ANDROID_SDK_ROOT`同时填写时必须指向同一 SDK。用户／模拟器／AVD目录必须存在。缺失、错误工具、未知字段或冲突都明确失败，不冒充设备或原生运行通过。

保存和清除只改变下次启动配置。当前主进程、Worker和任务不热更新；先保存资料、处理活动任务，正常退出后重新打开。程序不自动杀任务、重载窗口、启动模拟器或重新派发未知请求。SDK错误会保留原文件并显示提示，其他独立功能仍可启动。

白名单仅含 `EVERYONECODE_FLUTTER_SDK`、`ANDROID_SDK_ROOT`、`ANDROID_HOME`、`JAVA_HOME`、`ANDROID_USER_HOME`、`ANDROID_EMULATOR_HOME`、`ANDROID_AVD_HOME`。后台仅按已验证目录派生本进程工具搜索路径；不保存任意 PATH、NODE_OPTIONS、API密钥、OAuth或数据库／模型配置。工具探测使用固定参数及受限环境，不把其他私有进程变量传给 SDK。

保存用配置摘要比较，其他窗口已改时拒绝覆盖；每次替换现有文件前在同一私有目录保留 `runtime-paths.before-*.json` 原始字节备份。身份切换期间的旧异步操作通过 identityEpoch 隔离。文件损坏或SDK移走时保留原文件、不应用失效路径；在界面修正后重启，不删除用户资料。

## 已授权的一次性迁移

只有显式执行工具时才读取指定开发文件中的 SDK 白名单 assignment 行；普通客户端启动不执行迁移、不打开repo.env。不导入其他字段，不执行shell文本；实际工具检查通过后才写入目标资料目录。已有不同用户值会拒绝覆盖，一致值保持原摘要。

```powershell
node tooling/release/migrate-runtime-paths.mjs --env-file F:\code\program\everyonecode\.env --profile C:\Users\hdl\AppData\Roaming\@everyonecode\desktop
```

本轮[真实迁移结果](../../artifacts/evidence/T044/runtime-paths-settings/migration-2026-10-26T12-56-51-119Z/migration.json)记录6个白名单键通过实际 SDK探测并保存，目标此前不存在。这不代表设备、许可证、Android原生生成／构建、Windows升级或发布通过。

验收入口为 `tests/runtime/runtime-paths.test.mjs` 和 `tests/e2e/runtime-paths-smoke.mjs`。后者用无继承SDK环境、源码外工作目录和独立profile启动真实普通Electron，实际检查Worker／SDK、DOM保存、CAS及正常退出；作者临时项目资料绑定是明确夹具，不代替项目导入。正式安装包的同样检查归迁址／安装专项，不把开发入口结果改称安装包通过。
