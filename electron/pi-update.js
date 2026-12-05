"use strict";

const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { resolvePiLauncher } = require("./pi-bridge");

const run = promisify(execFile);
const registryUrl = "https://registry.npmjs.org/@earendil-works%2Fpi-coding-agent/latest";
const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

function runPi(args, options) {
  const launcher = resolvePiLauncher();
  if (launcher.shell) throw new Error("没有找到可直接执行的 Pi 启动器。");
  const childArgs = launcher.cli ? [launcher.cli, ...args] : args;
  const execution = run(launcher.node || launcher.command, childArgs, { windowsHide: true, ...options });
  execution.child?.stdin?.end();
  return execution;
}

async function readInstalledVersion(options = {}) {
  try {
    const { stdout } = await runPi(["--version"], { ...options, timeout: 5000, maxBuffer: 16384 });
    return stdout.trim().replace(/^v/, "");
  } catch {
    throw new Error("无法读取本机 Pi 版本，请确认 Pi 已安装且可以运行。");
  }
}

async function checkPiUpdate(fetchVersion, installedVersion = readInstalledVersion) {
  const current = await installedVersion();
  const local = versionPattern.exec(current);
  if (!local) throw new Error("无法识别本机 Pi 的版本格式。");
  let metadata;
  try {
    const response = await fetchVersion(registryUrl, {
      signal: AbortSignal.timeout(8000), redirect: "error", cache: "no-store", credentials: "omit",
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    metadata = await response.json();
  } catch {
    throw new Error("无法连接 npm 版本服务，请检查网络和代理后重试。");
  }
  const latest = metadata?.version;
  const remote = typeof latest === "string" && versionPattern.exec(latest);
  if (!remote || remote[4]) throw new Error("npm 版本服务未返回有效的稳定版本。");
  return { current, latest, updateAvailable: needsUpdate(local, remote) };
}

function needsUpdate(local, stable) {
  for (let i = 1; i <= 3; i++) {
    if (local[i] !== stable[i]) return BigInt(stable[i]) > BigInt(local[i]);
  }
  return Boolean(local[4]);
}

async function installPiUpdate(latest, options) {
  if (resolvePiLauncher().source === "bundled") throw new Error("内置 Pi 随工作台更新，请下载新版 everyoneCoding。");
  const target = versionPattern.exec(latest);
  if (!target || target[4]) throw new Error("未识别到可安装的 Pi 稳定版本。");
  try {
    await runPi(["update", "--self"], { ...options, timeout: 300000, maxBuffer: 1024 * 1024 });
  } catch (error) {
    if (error.killed) throw new Error("Pi 更新超时，请稍后重新检测已安装版本。");
    throw new Error("Pi 自更新失败。请检查代理及安装权限，或在终端运行 pi update --self 查看详情。");
  }
  let installed;
  try { installed = await readInstalledVersion(options); } catch {
    throw new Error("更新命令已结束，但暂时无法读取 Pi 版本，请重新打开工作台后检测。");
  }
  const actual = versionPattern.exec(installed);
  if (!actual || needsUpdate(actual, target)) {
    throw new Error(`更新命令已结束，但未确认目标版本 ${latest} 已安装。请检查 Pi 安装方式后重试。`);
  }
  return installed;
}

module.exports = { checkPiUpdate, installPiUpdate };
