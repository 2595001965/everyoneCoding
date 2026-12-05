"use strict";

// 在真实 Electron 中验证工作台按钮、IPC 与预览，不启动 Pi RPC。
const assert = require("node:assert/strict");
const { mkdtempSync, mkdirSync, writeFileSync } = require("node:fs");
const { createServer } = require("node:http");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { app, BrowserWindow, dialog } = require("electron");
const { PiBridge } = require("../electron/pi-bridge");

const fixture = mkdtempSync(path.join(tmpdir(), "weft-preview-"));
const userData = path.join(fixture, "profile");
const site = path.join(fixture, "site");
mkdirSync(userData);
mkdirSync(site);
app.setPath("userData", userData);
const entry = path.join(site, "首页.html");
writeFileSync(entry, '<!doctype html><meta charset="utf-8"><title>静态页面</title><link rel="stylesheet" href="/ui.css"><main id="content">加载中</main><script type="module" src="/ui.js"></script>');
writeFileSync(path.join(site, "ui.css"), "main { color: rgb(12, 34, 56); }");
writeFileSync(path.join(site, "ui.js"), 'import { label } from "./label.js"; document.querySelector("main").textContent = label;');
writeFileSync(path.join(site, "label.js"), 'export const label = "模块已加载";');
writeFileSync(path.join(site, ".hidden.json"), '{"hidden":true}');

const otherSite = path.join(fixture, "另一个 项目");
mkdirSync(otherSite);
mkdirSync(path.join(otherSite, "dist"));
writeFileSync(path.join(otherSite, "dist", "index.html"), '<meta charset="utf-8"><main>手动项目入口</main>');
writeFileSync(path.join(otherSite, "index.html"), '<main>源入口不应优先</main>');
writeFileSync(path.join(site, "index.html"), '<meta charset="utf-8"><main>当前项目入口</main>');
writeFileSync(path.join(site, "first.js"), 'function firstProject() { return 1; }\nfirstProject();');
writeFileSync(path.join(otherSite, "second.js"), 'function secondProject() { return 2; }\nsecondProject();');

let selection = { canceled: true, filePaths: [] };
let dialogOptions;
dialog.showOpenDialog = async (_parent, options) => {
  dialogOptions = options;
  return selection;
};
PiBridge.prototype.start = async function () {
  throw new Error("测试不启动 Pi RPC");
};
require("../electron/main");
// 主窗口销毁后由测试显式退出，保留最终断言和退出码。
app.on("before-quit", (event) => event.preventDefault());

const server = createServer((request, response) => {
  response.setHeader("Content-Type", "text/html; charset=utf-8");
  response.end(`<title>本地开发服务</title><main>${request.url === "/demo?test=1" ? "开发页面已加载" : "其他页面"}</main>`);
});

async function waitFor(check) {
  for (let attempt = 0; attempt < 400; attempt++) {
    const result = await check();
    if (result) return result;
    await delay(50);
  }
  throw new Error("等待预览状态超时。");
}

async function verify() {
  await app.whenReady();
  await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  const address = `http://127.0.0.1:${server.address().port}/demo?test=1`;
  const main = BrowserWindow.getAllWindows()[0];
  const evaluate = code => main.webContents.executeJavaScript(code);
  const preview = () => BrowserWindow.getAllWindows().find(window => window !== main);
  await waitFor(() => evaluate('document.querySelector("#frontendPreviewDialog [data-project-pick]") && !document.querySelector("#cwdButton").disabled ? true : false'));
  const switchWorkspace = async root => {
    selection = { canceled: false, filePaths: [root] };
    await evaluate('document.querySelector("#cwdButton").click()');
    await waitFor(() => evaluate(`!document.querySelector("#cwdButton").disabled && document.querySelector("#cwdText").textContent === ${JSON.stringify(root)}`));
  };
  await switchWorkspace(site);
  selection = { canceled: true, filePaths: [] };
  assert.equal(await evaluate('document.querySelector("#atlasButton + button").id'), "frontendPreviewButton");
  assert.equal(await evaluate('getComputedStyle(document.querySelector("#frontendPreviewDialog")).display'), "none");
  await evaluate('document.querySelector("#frontendPreviewButton").click()');
  assert.equal(await evaluate('document.querySelector("#frontendPreviewDialog").open'), true);
  assert.equal(await evaluate('document.querySelector("#frontendPreviewDialog [data-project-path]").textContent'), site);
  await evaluate('document.querySelector("#frontendPreviewHtml").click()');
  await waitFor(() => evaluate('!document.querySelector("#frontendPreviewHtml").disabled'));
  assert.equal(preview(), undefined);
  assert.equal(await evaluate('document.querySelector("#frontendPreviewDialog").open'), true);
  selection = { canceled: false, filePaths: [entry] };
  await evaluate('document.querySelector("#frontendPreviewHtml").click()');
  await waitFor(() => evaluate('!document.querySelector("#frontendPreviewHtml").disabled'));
  await waitFor(() => evaluate('!document.querySelector("#frontendPreviewDialog").open'));
  const staticWindow = preview();
  assert.ok(staticWindow);
  const cite = async (window, selector, expected) => {
    const point = await window.webContents.executeJavaScript(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); el.scrollIntoView({block:'center'}); const r = el.getBoundingClientRect(); return {x:Math.floor(r.left+2),y:Math.floor(r.top+r.height/2)}; })()`);
    const { Menu } = require("electron");
    const original = Menu.prototype.popup;
    try {
      Menu.prototype.popup = function () { assert.equal(this.items[0].label, "引用此元素到当前会话"); this.items[0].click(); };
      window.webContents.emit("context-menu", { preventDefault() {} }, point);
      await waitFor(() => evaluate(`document.querySelector('#promptInput').value.includes(${JSON.stringify(expected)})`));
    } finally { Menu.prototype.popup = original; }
  };
  await evaluate("document.querySelector('#promptInput').value = '保留草稿'");
  await cite(staticWindow, "main", "元素：#content");
  assert.ok((await evaluate("document.querySelector('#promptInput').value")).startsWith("保留草稿"));
  assert.deepEqual(await staticWindow.webContents.executeJavaScript(`(async () => ({
    text: document.querySelector("main").textContent,
    color: getComputedStyle(document.querySelector("main")).color,
    hidden: (await fetch("/.hidden.json")).status,
    bridge: typeof window.piGui,
    node: typeof window.require,
  }))()`), { text: "模块已加载", color: "rgb(12, 34, 56)", hidden: 404, bridge: "undefined", node: "undefined" });

  await evaluate(`document.querySelector("#frontendPreviewButton").click();
    document.querySelector("#frontendPreviewUrl").value = "https://example.invalid";
    document.querySelector("#frontendPreviewForm").requestSubmit();`);
  await waitFor(() => evaluate('document.querySelector("#frontendPreviewStatus").classList.contains("is-error")'));
  assert.equal(preview(), staticWindow);
  await evaluate(`document.querySelector("#frontendPreviewUrl").value = ${JSON.stringify(address)};
    document.querySelector("#frontendPreviewForm").requestSubmit();`);
  await waitFor(() => evaluate('!document.querySelector("#frontendPreviewDialog").open'));
  const devWindow = preview();
  assert.ok(staticWindow.isDestroyed());
  assert.equal(await devWindow.webContents.executeJavaScript('document.querySelector("main").textContent'), "开发页面已加载");
  assert.equal((await evaluate(`window.piGui.openFrontendPreview({ mode: "url", url: ${JSON.stringify(address)} })`)).ok, true);
  assert.equal(preview(), devWindow);
  assert.equal(dialogOptions.defaultPath, site);
  assert.equal((await evaluate(`window.piGui.openSourceAtlas(${JSON.stringify(otherSite)})`)).ok, false);

  const click = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const projectText = id => evaluate(`document.querySelector("#${id} [data-project-path]").textContent`);
  const previewWindow = () => BrowserWindow.getAllWindows().find(window => window.getTitle().startsWith("前端可视化"));
  const atlasWindow = () => BrowserWindow.getAllWindows().find(window => window.getTitle().startsWith("源码图谱"));
  const previewText = async () => previewWindow()?.webContents.executeJavaScript('document.querySelector("main")?.textContent');
  const waitForAtlas = (project, symbol) => waitFor(async () => {
    const window = atlasWindow();
    if (!window || window.getTitle() !== `源码图谱 — ${project}`) return false;
    return window.webContents.executeJavaScript(`document.querySelector('select[aria-label="项目"] option:checked')?.textContent === ${JSON.stringify(project)} && document.body.textContent.includes(${JSON.stringify(symbol)})`);
  });

  await click("#atlasButton");
  assert.equal(await projectText("atlasDialog"), site);
  await click("#atlasSubmit");
  await waitForAtlas("site", "firstProject");
  const firstAtlas = atlasWindow();
  await firstAtlas.webContents.executeJavaScript(`(() => {const s = document.querySelector('.source-file-picker select'); s.value = Array.from(s.options).find(o => o.textContent.endsWith('first.js')).value; s.dispatchEvent(new Event('change', {bubbles:true}));})()`);
  await waitFor(() => firstAtlas.webContents.executeJavaScript("!!document.querySelector('[data-source-line]')"));
  await cite(firstAtlas, "[data-source-line] code", "first.js:L1");

  const otherName = path.basename(otherSite);
  await switchWorkspace(otherSite);
  await waitForAtlas(otherName, "secondProject");
  await waitFor(async () => (await previewText()) === "手动项目入口");
  assert.ok(devWindow.isDestroyed() && firstAtlas.isDestroyed());

  await click("#frontendPreviewButton");
  assert.equal(await projectText("frontendPreviewDialog"), otherSite);
  assert.equal(await evaluate('document.querySelector("#frontendPreviewUrl").value'), "");
  selection = { canceled: false, filePaths: [site] };
  await click("#frontendPreviewDialog [data-project-pick]");
  await waitFor(async () => (await projectText("frontendPreviewDialog")) === site);
  assert.equal(dialogOptions.defaultPath, otherSite);
  await click("#frontendPreviewAuto");
  await waitFor(async () => (await previewText()) === "当前项目入口");

  await click("#atlasButton");
  assert.equal(await projectText("atlasDialog"), otherSite);
  await click("#atlasDialog [data-project-pick]");
  await waitFor(async () => (await projectText("atlasDialog")) === site);
  await click("#atlasSubmit");
  await waitForAtlas("site", "firstProject");
  const pinnedAtlas = atlasWindow();
  const pinnedPreview = previewWindow();
  await switchWorkspace(site);
  await switchWorkspace(otherSite);
  assert.equal(atlasWindow(), pinnedAtlas);
  assert.equal(previewWindow(), pinnedPreview);

  await click("#atlasButton");
  await click("#atlasDialog [data-project-follow]");
  assert.equal(await projectText("atlasDialog"), otherSite);
  await click("#atlasSubmit");
  await waitForAtlas(otherName, "secondProject");
  await click("#frontendPreviewButton");
  await click("#frontendPreviewDialog [data-project-follow]");
  assert.equal(await projectText("frontendPreviewDialog"), otherSite);
  await click("#frontendPreviewAuto");
  await waitFor(async () => (await previewText()) === "手动项目入口");
  const finalPreview = previewWindow();
  const finalAtlas = atlasWindow();
  main.destroy();
  assert.ok(finalPreview.isDestroyed() && finalAtlas.isDestroyed());
}

const timeout = setTimeout(() => app.exit(1), 90000);
verify().then(() => {
  clearTimeout(timeout);
  server.close();
  console.log("前端可视化与源码图谱验证通过：跟随工作目录、手动指定、恢复跟随、静态入口优先级、本机地址与窗口隔离。");
  app.exit(0);
}, error => {
  clearTimeout(timeout);
  server.close();
  console.error(error);
  app.exit(1);
});
