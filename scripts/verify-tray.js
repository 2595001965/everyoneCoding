"use strict";
// Windows: electron scripts/verify-tray.js [--via-stop | --without-tray]
const { app, BrowserWindow, Tray } = require("electron");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { spawn } = require("node:child_process");
const { setTimeout: delay } = require("node:timers/promises");
const root = path.resolve(__dirname, "..");
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "everyonecoding-tray-test-"));
const withoutTray = process.argv.includes("--without-tray");
const viaStop = process.argv.includes("--via-stop");
app.setPath("userData", profile);
process.env.PI_CODING_AGENT_DIR = path.join(profile, "pi");
const bundle = path.join(root, ".bundle");
if (fs.existsSync(path.join(bundle, "node.exe"))) {
  process.env.PATH = bundle + path.delimiter + process.env.PATH;
  process.env.PI_GUI_PI_BIN = path.join(bundle, "pi", "dist", "bundle", "cli.js");
}
let tray, readyToQuit = false;
const setToolTip = Tray.prototype.setToolTip;
Tray.prototype.setToolTip = function (tip) {
  tray = this;
  return setToolTip.call(this, tip);
};
if (withoutTray) app.getFileIcon = async () => { throw new Error("测试托盘不可用"); };
function secondInstance(...args) {
  return spawn(process.execPath, [root, `--user-data-dir=${profile}`, ...args], { stdio: "ignore" });
}
async function until(check, name) {
  const deadline = Date.now() + 30000;
  do { if (await check()) return; await delay(60); } while (Date.now() < deadline);
  throw new Error(`等待超时：${name}`);
}
const watchdog = setTimeout(() => { console.error("退出超时"); app.exit(1); }, 65000);
require("../electron/main");
app.on("quit", () => {
  clearTimeout(watchdog);
  if (!readyToQuit || (tray && !tray.isDestroyed())) {
    console.error("窗口未完成验证或托盘未释放"); process.exitCode = 1;
  } else console.log("通过：正常退出并释放托盘。");
});
app.whenReady().then(async () => {
  let win;
  await until(() => (win = BrowserWindow.getAllWindows()[0]), "工作台创建");
  assert.equal(Boolean(tray), !withoutTray);
  const run = code => win.webContents.executeJavaScript(code);
  await until(() => run('Boolean(document.querySelector("#connectionDot.ok"))'), "隔离的 Pi 连接");
  const session = () => run('piGui.request("get_state").then(r => r.data.sessionId)');
  const sessionId = await session();
  assert.ok(sessionId);
  if (withoutTray) {
    readyToQuit = true;
    win.close();
    return;
  }
  await run('document.querySelector("#promptInput").value = "托盘草稿"');
  const child = new BrowserWindow({ parent: win, show: true });
  win.close();
  await until(() => !win.isDestroyed() && !win.isVisible(), "关闭后隐藏");
  assert.equal(child.isVisible(), false);
  assert.equal(await session(), sessionId);
  tray.emit("click");
  await until(() => win.isVisible() && win.isMaximized() && child.isVisible(), "左键最大化并恢复子窗口");
  assert.equal(await run('document.querySelector("#promptInput").value'), "托盘草稿");
  child.close();
  await until(() => child.isDestroyed(), "子窗口独立关闭");
  win.minimize();
  await until(() => win.isMinimized(), "普通最小化不变");
  tray.emit("click");
  await until(() => !win.isMinimized() && win.isMaximized(), "从最小化恢复");
  win.close();
  secondInstance();
  await until(() => win.isVisible(), "再次启动唤回原窗口");
  assert.equal(await session(), sessionId);
  win.close();
  readyToQuit = true;
  console.log("通过：关闭隐藏、后台 Pi 会话和草稿保留、左键最大化、子窗口、普通最小化及单实例唤回。");
  if (viaStop) secondInstance("--quit-everyonecoding");
  else tray.emit("right-click");
}).catch(error => { console.error(error); app.exit(1); });
