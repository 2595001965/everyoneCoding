---
name: nvm-windows-shim-trust
description: 修复 NVM for Windows 2.0（Author Software）shim 模式下 npm 全局 CLI 无法执行的问题。当命令报 "CommandNotFound"、"NVM blocked package-manager execution because a delegated command could not be trusted"、"delegated script changed since it was trusted"（事件码 NVM4306），或 npm 全局安装的工具（opencode / claude / codex / pnpm 等）装完却用不了时使用本技能。
agent_created: true
---

# 修复 NVM for Windows 2.0 shim 信任链问题

## 适用场景

Windows 上使用 **NVM for Windows 2.0（Author Software，非 nvm-sh）** 且 `mode: shim` 时，npm 全局安装的 CLI 工具无法执行，典型报错：

```
error: CommandNotFound
```
```
NVM blocked package-manager execution because a delegated command could not be trusted.
Command: opencode
File: <nvm>\installs\v24.21.0\opencode.cmd
Reason: delegated script changed since it was trusted
Event code: NVM4306
```

## 根因（两层，常叠加出现）

**第 1 层：启动器缺失**
npm 11+ 引入 `allowScripts` 安全策略，默认拦截包的 `postinstall` 脚本。像 `opencode-ai` 这类包靠 postinstall 生成启动器，被拦截后 `<nvm>\installs\<ver>\` 下就不会出现对应的 `.cmd`，shim 自然报 `CommandNotFound`。注意此时包二进制通常已存在（如 `node_modules/opencode-ai/bin/opencode.exe`），只是缺启动器。

**第 2 层：shim 脚本信任校验**
NVM 2.0 shim 会对被委托的脚本做元数据级信任校验。信任记录位于注册表：
```
HKCU\Software\Author Software\Preferences\nvm\VerifyCache\scripts\<sha256>
```
每条记录含 `Path / Size / Mtime / Digest / VolumeSerial / FileID / USN / Sig / Version`。

**任何改动全局命令启动器的操作（手工创建、npm 重装、npm update -g）都会让旧信任记录失效**，此后 shim 以 NVM4306 拦截执行。这是 NVM 2.0 的已知设计行为（参见 nvm-windows issue #1389）。

## 诊断流程

1. 确认 shim 模式与版本：
   ```bash
   "<nvm>/nvm.exe" config | grep -E "^(mode|auto_use)"
   "<nvm>/nvm.exe" list
   ```
2. 定位报错指向的脚本路径（报错信息里会给出 `File:` 行）。
3. 检查该脚本是否存在：
   ```bash
   ls "<nvm>/installs/<ver>/"*.cmd
   ```
   - 不存在 → 属第 1 层问题，先做「修复步骤 A」
   - 存在但被拦截 → 属第 2 层问题，直接做「修复步骤 B」

## 修复步骤

### A. 启动器缺失 → 用 nvm 自带的 npm 重装

不要用 WorkBuddy 托管 node 的 npm（`npm prefix -g` 会指向 `.workbuddy/binaries/...`，装错地方）。**必须用目标版本的 npm.cmd**。

因路径含空格，直接 `cmd //c "路径"` 会因引号转义失败。写成 bat 脚本执行最稳：

```bat
@ECHO OFF
SETLOCAL
SET "VER=C:\Users\hdl\AppData\Local\Author Software\nvm\installs\v24.21.0"
SET "PATH=%VER%;%PATH%"
CALL "%VER%\npm.cmd" install -g <包名> --force
ENDLOCAL
```

重装会重新生成 `.cmd` / `.ps1` / sh 三个启动器。

### B. 重新登记信任（关键步骤）

```bash
"<nvm>/nvm.exe" reshim   # 刷新 shim 映射
"<nvm>/nvm.exe" on       # ← 关键：重新登记脚本信任
```

**`nvm reshim` 单独执行不够**（会输出 "All shims up to date." 但问题依旧）。必须执行 `nvm on`，它才会把新脚本的元数据写入 VerifyCache。执行后 shim 立即恢复正常，无需重启终端。

### C. corepack 管理的包管理器（pnpm / yarn）

这类命令不走 npm 全局安装，而是 corepack 生成启动器：

```bat
@ECHO OFF
SETLOCAL
SET "VER=C:\Users\hdl\AppData\Local\Author Software\nvm\installs\v24.21.0"
SET "PATH=%VER%;%PATH%"
CALL "%VER%\corepack.cmd" enable pnpm
ENDLOCAL
```

生成 `pnpm.CMD` 后，同样需要跑一次 `nvm on` 登记信任。

## 验证

```bash
for c in node npm npx corepack pnpm claude codex opencode; do
  printf "%-10s: " "$c"; $c --version 2>&1 | head -1
done
```

每个命令都应输出正常版本号而非 `CommandNotFound` 或 NVM4306 拦截信息。建议连跑 3 次确认稳定（shim 首次登记后偶有延迟生效）。

## 关键环境路径

| 项 | 路径 |
|---|---|
| NVM 根目录 | `C:\Users\hdl\AppData\Local\Author Software\nvm` |
| shim 目录 | `<nvm>\.shim\`（`.nodejs` 是指向它的软链接） |
| 版本安装目录 | `<nvm>\installs\<version>\` |
| 信任缓存 | `HKCU\Software\Author Software\Preferences\nvm\VerifyCache\scripts` |
| 工具 | `<nvm>\nvm.exe`、`<nvm>\utils\reshim.exe`、`<nvm>\proxy.exe` |

## 注意事项

- **不要手工创建启动器**。虽然能通过 `cmd //c` 直接跑，但 shim 信任校验会拦截，且手工脚本的换行符/编码易出偏差。走 npm/corepack 正规流程。
- 本机 PATH 中 WorkBuddy 托管 node（`.workbuddy/binaries/node/versions/22.22.2-3`）排在 nvm 前面，所以裸 `node` / `npm` 命令解析到托管版本（v22.22.2 / npm 10.9.7），而 `claude` / `codex` / `opencode` 解析到 nvm shim。排查时注意区分。
- NVM 2.0 无 `Logs` 目录时不会有本地日志，事件在 Windows 事件查看器。
- 诊断注册表时 PowerShell 工具在本机不回传 stdout，需 `Set-Content` 落盘到 `$env:TEMP` 再用 Read 读取。
