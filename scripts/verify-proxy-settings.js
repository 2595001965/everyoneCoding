"use strict";

// Run this script twice under Electron with the same temporary profile: system, then direct.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const [root, expected] = process.argv.slice(2);
if (typeof root !== "string" || !path.isAbsolute(root) || !["system", "direct"].includes(expected)) {
  console.error("用法：electron scripts/verify-proxy-settings.js <临时配置目录的绝对路径> <system|direct>");
  process.exit(2);
}

const { app, BrowserWindow, session, net } = require("electron");

let registryVersion = "2.0.0";
let installedVersion = "1.9.0";
let installCount = 0;
let finishInstall;
let installOutcome = "success";
net.fetch = async (url, options) => {
  assert.equal(url, "https://registry.npmjs.org/@earendil-works%2Fpi-coding-agent/latest");
  assert.equal(options.credentials, "omit");
  return { ok: registryVersion !== null, json: async () => ({ version: registryVersion }) };
};
const proxySettings = require("../electron/proxy-settings");
const { parseWindowsProxy, piProxyEnvironment } = proxySettings;

for (const child of ["gui", "workspace", "agent", "sessions"]) fs.mkdirSync(path.join(root, child), { recursive: true });
app.setPath("userData", path.join(root, "gui"));
process.chdir(path.join(root, "workspace"));
process.env.PI_CODING_AGENT_DIR = path.join(root, "agent");
process.env.PI_CODING_AGENT_SESSION_DIR = path.join(root, "sessions");
process.env.PI_OFFLINE = "1";
process.env.HTTP_PROXY = "http://127.0.0.1:1";
process.env.HTTPS_PROXY = process.env.HTTP_PROXY;

const configured = parseWindowsProxy("    ProxyEnable    REG_DWORD    0x1\r\n" +
  "    ProxyServer    REG_SZ    http=127.0.0.1:7892;https=127.0.0.1:7893\r\n" +
  "    ProxyOverride    REG_SZ    *.example.test;localhost;<local>\r\n");
assert.deepEqual(configured, { http: "http://127.0.0.1:7892", https: "http://127.0.0.1:7893", bypass: ["*.example.test", "localhost"] });
assert.equal(parseWindowsProxy("ProxyEnable REG_DWORD 0x0\nProxyServer REG_SZ 127.0.0.1:7892"), null);
const inherited = { http_proxy: "http://127.0.0.1:1", HTTPS_PROXY: "http://127.0.0.1:1", no_proxy: "internal.test", ALL_PROXY: "http://127.0.0.1:1", PATH: "kept" };
assert.deepEqual(piProxyEnvironment("direct", inherited, () => assert.fail("direct mode read system proxy")),
  { PATH: "kept", HTTP_PROXY: "", HTTPS_PROXY: "", NO_PROXY: "*" });
const system = piProxyEnvironment("system", inherited, () => configured);
assert.equal(system.HTTP_PROXY, configured.http);
assert.equal(system.HTTPS_PROXY, configured.https);
assert.equal(system.http_proxy, undefined);
assert.match(system.NO_PROXY, /internal\.test.*127\.0\.0\.1/);
assert.equal(piProxyEnvironment("system", inherited, () => null).http_proxy, inherited.http_proxy);

const cp = require("node:child_process");
const spawn = cp.spawn;
// Intercept only the updater subprocess; the bridge below still starts the real Pi RPC.
const { promisify } = require("node:util");
const execFile = cp.execFile;
cp.execFile = (...args) => execFile(...args);
cp.execFile[promisify.custom] = async (command, args, options) => {
  if (args.at(-1) === "--version") return { stdout: `${installedVersion}\n` };
  if (args.at(-2) !== "update") return promisify(execFile)(command, args, options);
  assert.deepEqual(args.slice(-2), ["update", "--self"]);
  assert.equal(options.env.HTTPS_PROXY, configured.https);
  assert.equal(options.windowsHide, true);
  installCount++;
  if (installOutcome === "failure") throw new Error("test install failed");
  if (installOutcome === "unchanged") return { stdout: "unchanged" };
  await new Promise(resolve => { finishInstall = resolve; });
  installedVersion = registryVersion;
  return { stdout: "updated" };
};
let piEnv;
cp.spawn = function (command, args, options) {
  if (args.includes("rpc")) piEnv = options.env;
  return spawn.call(this, command, args, options);
};
// Make the OS proxy source deterministic without querying or changing the host registry.
proxySettings.piProxyEnvironment = mode => piProxyEnvironment(mode, process.env, () => configured);
const { PiBridge } = require("../electron/pi-bridge");
const requestPi = PiBridge.prototype.request;
let forceBusy = false;
PiBridge.prototype.request = async function (type, ...args) {
  const result = await requestPi.call(this, type, ...args);
  return forceBusy && type === "get_state" ? { ...result, isStreaming: true } : result;
};
require("../electron/main");
const { checkPiUpdate } = require("../electron/pi-update");

async function until(test) {
  const end = Date.now() + 30000;
  do {
    const result = await test();
    if (result) return result;
    await new Promise(resolve => setTimeout(resolve, 75));
  } while (Date.now() < end);
  throw new Error("等待工作台状态超时。");
}

app.whenReady().then(async () => {
  const win = await until(() => BrowserWindow.getAllWindows()[0]);
  const run = code => win.webContents.executeJavaScript(code);
  await until(async () => (await run("window.piGui?.status()"))?.status === "ready");
  assert.deepEqual(await run("piGui.proxySettings()"), { ok: true, mode: expected, activeMode: expected });
  assert.equal(app.commandLine.hasSwitch("no-proxy-server"), expected === "direct");
  const file = path.join(root, "gui", "proxy-settings.json");
  assert.equal((await run('piGui.saveProxySettings("invalid")')).ok, false);
  assert(piEnv);
  if (expected === "system") {
    assert.deepEqual([piEnv.HTTP_PROXY, piEnv.HTTPS_PROXY], [configured.http, configured.https]);
    assert.equal(await run('!!document.querySelector(".topbar #proxySettingsButton")'), false);
    const open = () => run('document.querySelector("#piSettings").click()');
    const ready = () => until(() => run('document.querySelector("#modalLayer #proxyMode")?.disabled === false'));
    const selectDirect = () => run('{ const select = document.querySelector("#proxyMode"); select.value = "direct"; select.dispatchEvent(new Event("change")); }');
    await open();
    await ready();
    assert.equal(await run('document.querySelector("#proxyMode").value'), "system");
    await selectDirect();
    await run('document.querySelector("#modalLayer .modal-foot button").click()');
    assert.equal(fs.existsSync(file), false);
    await open();
    await ready();
    await selectDirect();
    await run('document.querySelector("#proxySettingsSave").click()');
    await until(() => run('document.querySelector("#proxySettingsStatus").textContent.includes("重启")'));
    const readResult = () => run('document.querySelector("#piUpdateStatus").textContent');
    const checkResult = text => until(async () => {
      const result = await readResult();
      return result.includes(text) && result;
    });
    const check = async text => {
      await run('document.querySelector("#piUpdateButton").click()');
      return checkResult(text);
    };
    forceBusy = true;
    await check("Pi 正在执行任务");
    assert.equal(installCount, 0);
    forceBusy = false;
    await check("正在自动安装");
    assert.equal(await run('document.querySelector("#piUpdateButton").disabled'), true);
    await run("window.duplicateUpdate = piGui.checkPiUpdate(); piGui.proxySettings()");
    assert.equal(installCount, 1);
    finishInstall();
    assert.equal((await run("window.duplicateUpdate")).installed, "2.0.0");
    await checkResult("Pi 已从 1.9.0 更新到 2.0.0");
    await check("无需更新");
    assert.equal(installCount, 1);
    registryVersion = "2.1.0";
    installOutcome = "unchanged";
    await check("未确认目标版本");
    installOutcome = "failure";
    await check("Pi 自更新失败");
    assert.equal(installCount, 3);
    registryVersion = null;
    await check("无法连接 npm 版本服务");
    assert.equal(installCount, 3);
    for (const [current, latest, updateAvailable] of [["1.10.0", "1.9.0", false], ["1.9.0", "1.10.0", true], ["1.2.0-rc.1", "1.2.0", true]]) {
      assert.equal((await checkPiUpdate(async () => ({ ok: true, json: async () => ({ version: latest }) }), async () => current)).updateAvailable, updateAvailable);
    }
    assert.deepEqual(await run("piGui.proxySettings()"), { ok: true, mode: "direct", activeMode: "system" });
    assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), { mode: "direct" });
  } else {
    assert.deepEqual([piEnv.HTTP_PROXY, piEnv.HTTPS_PROXY, piEnv.NO_PROXY], ["", "", "*"]);
    for (const scope of [session.defaultSession, session.fromPartition("proxy-regression")]) {
      assert.equal(await scope.resolveProxy("https://example.test"), "DIRECT");
    }
    assert.deepEqual(await run('piGui.saveProxySettings("system")'), { ok: true, restartRequired: true });
    assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), { mode: "system" });
  }
  assert.equal((await run("piGui.stop()")).ok, true);
  console.log(`代理设置验证通过：${expected}`);
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
