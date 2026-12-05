"use strict";
// 用法：electron scripts/verify-layout.js <截图与隔离配置输出目录>。不发送模型请求。
const { app, BrowserWindow } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const { setTimeout: delay } = require("node:timers/promises");
const root = path.resolve(__dirname, "..");
const out = path.resolve(process.argv[2] || path.join(root, "verify-out"));
fs.mkdirSync(out, { recursive: true });
const profile = fs.mkdtempSync(path.join(out, "layout-"));
app.setPath("userData", profile);
process.env.PI_CODING_AGENT_DIR = path.join(profile, "pi");
const bundle = path.join(root, ".bundle");
if (fs.existsSync(path.join(bundle, "node.exe"))) {
  process.env.PATH = bundle + path.delimiter + process.env.PATH;
  process.env.PI_GUI_PI_BIN = path.join(bundle, "pi", "dist", "bundle", "cli.js");
}
process.chdir(path.join(root, "renderer"));
const errors = [];
app.on("web-contents-created", (_event, contents) => {
  contents.on("console-message", (_e, level, message) => { if (level >= 3) errors.push(message); });
  contents.on("render-process-gone", (_e, details) => errors.push(details.reason));
});
require("../electron/main");
async function until(check, label) {
  const end = Date.now() + 45000;
  do { if (await check()) return; await delay(90); } while (Date.now() < end);
  throw Error(`等待超时：${label}`);
}
app.whenReady().then(async () => {
  let win;
  await until(() => (win = BrowserWindow.getAllWindows()[0]), "工作台窗口");
  const run = code => win.webContents.executeJavaScript(code, true);
  const click = selector => run(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const visible = selector => run(`!!document.querySelector(${JSON.stringify(selector)})?.getClientRects().length`);
  const capture = async name => fs.writeFileSync(path.join(out, name + ".png"), (await win.webContents.capturePage()).toPNG());
  await until(() => visible("#connectionDot.ok"), "隔离的 Pi 连接");
  await until(() => visible(".welcome"), "欢迎页");
  // 直接指定 CSS 视口，避免宿主显示器的物理尺寸、缩放或窗口边框限制测试。
  const debuggerClient = win.webContents.debugger;
  debuggerClient.attach("1.3");
  for (const [width, height] of [[1440, 900], [1152, 768], [1024, 768], [768, 900], [390, 844], [360, 540]]) {
    await debuggerClient.sendCommand("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
    await until(() => run(`innerWidth === ${width}`), `窗口宽 ${width}`);
    const checks = await run(`(() => {
      const fits = selector => { const e = document.querySelector(selector), r = e.getBoundingClientRect(); return r.left >= -1 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1 && r.width > 0; };
      return { fits: ['#sendButton','#promptInput','.topbar','.composer'].every(fits), outer: document.documentElement.scrollWidth <= innerWidth,
        header: document.querySelector('.topbar').scrollWidth <= innerWidth + 1, mobile: !!document.querySelector('#paneNav').offsetHeight,
        panes: Array.from(document.querySelector('.layout').children).filter(e => e.offsetWidth).length };
    })()`);
    assert.deepEqual(checks, { fits: true, outer: true, header: true, mobile: width <= 960, panes: width <= 960 ? 1 : 3 }, `${width} × ${height}: ${JSON.stringify(checks)}`);
    console.log(`通过：${width} × ${height} 布局、控件边界与可见面板`);
    if (width === 1440) await capture("desktop");
    if (width === 390) await capture("compact");
  }
  await run('document.querySelector("#promptInput").value = "草稿"');
  await click('[aria-controls="rightPane"]');
  assert.ok(await visible("#contextPercent"));
  await click('[aria-controls="leftPane"]');
  await until(() => visible("#fileTree .file"), "工作区文件");
  await click("#fileTree .file");
  assert.ok(await visible("#promptInput"));
  assert.match(await run('document.querySelector("#promptInput").value'), /^草稿 @/);
  await click("#toolbarToggle");
  assert.ok(await visible("#modelSelect"));
  const before = await run('document.documentElement.dataset.theme');
  await click("#themeButton");
  assert.notEqual(await run('document.documentElement.dataset.theme'), before);
  await click("#frontendPreviewButton");
  assert.ok(await visible("#frontendPreviewDialog[open]"));
  assert.ok(await run(`(() => { const e = document.querySelector('#frontendPreviewSubmit').getBoundingClientRect(); return e.bottom <= innerHeight && e.right <= innerWidth; })()`));
  await capture("compact-dialog");
  await click("#frontendPreviewCancel");
  await click("#themeButton");
  assert.equal(await run('document.documentElement.dataset.theme'), before);
  await run('document.querySelector("#themeButton").focus()');
  win.webContents.sendInputEvent({ type: "keyDown", keyCode: "Escape" });
  win.webContents.sendInputEvent({ type: "keyUp", keyCode: "Escape" });
  await until(() => run('document.activeElement.id === "toolbarToggle" && !document.querySelector("#toolbarPanel").offsetWidth'), "工具收起并归还焦点");
  assert.deepEqual(errors, []);
  console.log("通过：Pi 就绪、草稿保留、文件引用、面板切换、双主题往返、预览弹窗、Esc 与焦点；渲染错误 0。");
  app.quit();
}).catch(error => { console.error(error); app.exit(1); });
