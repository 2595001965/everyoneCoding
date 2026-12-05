"use strict";

const { BrowserWindow } = require("electron");
const { fork } = require("node:child_process");
const { access, readFile, realpath, stat } = require("node:fs/promises");
const path = require("node:path");

const fs = require("node:fs");
const runtimeRoot = path.join(process.resourcesPath, "runtime");
const bundled = fs.existsSync(path.join(runtimeRoot, "node.exe"));
const repoAtlas = path.resolve(__dirname, "..", "source-trace-atlas");
const atlasRoot = bundled ? path.join(runtimeRoot, "atlas") : fs.existsSync(repoAtlas) ? repoAtlas : path.resolve(__dirname, "..", "..", "source-trace-atlas");
let active;
let opening = Promise.resolve();

async function launchService(projectRoot) {
  const runtime = path.join(atlasRoot, "node_modules", "electron");
  let executable;
  try {
    executable = bundled ? path.join(runtimeRoot, "node.exe") : path.join(runtime, "dist", (await readFile(path.join(runtime, "path.txt"), "utf8")).trim());
    await access(executable);
  } catch {
    throw new Error("请在 source-trace-atlas 目录执行 npm ci 和 npx --no install-electron。");
  }

  const child = fork(path.join(atlasRoot, "scripts", "weft.ts"), [projectRoot], {
    cwd: atlasRoot,
    execPath: executable,
    execArgv: ["--import", "tsx"],
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
    stdio: ["ignore", "ignore", "pipe", "ipc"],
    windowsHide: true,
  });
  let stderr = "";
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", text => { stderr = (stderr + text).slice(-4000); });

  function stop() {
    if (child.exitCode !== null || child.signalCode !== null) return;
    if (child.connected) child.send("atlas:stop", () => {});
    const timeout = setTimeout(() => child.kill(), 4000);
    timeout.unref();
    child.once("close", () => clearTimeout(timeout));
  }

  try {
    const url = await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => fail(new Error("本地图谱服务启动超时。")), 45_000);
      const clean = () => {
        clearTimeout(timeout);
        child.off("message", onMessage);
        child.off("close", onClose);
      };
      const fail = error => { clean(); reject(error); };
      const onClose = code => {
        if (stderr) console.error(stderr);
        fail(new Error(`本地图谱服务提前退出（${code ?? "无退出码"}）。`));
      };
      const onMessage = message => {
        if (typeof message?.error === "string") return fail(new Error(message.error));
        if (typeof message?.webOrigin !== "string" || !/^http:\/\/127\.0\.0\.1:\d+$/.test(message.webOrigin)) return;
        clean();
        resolve(new URL("/?live=1", message.webOrigin));
      };
      child.on("message", onMessage);
      child.once("close", onClose);
      child.on("error", fail);
    });
    return { child, stop, url };
  } catch (error) {
    stop();
    throw error;
  }
}

async function createAtlasWindow(parent, root, follow) {
  const { child, stop, url } = await launchService(root);
  let window;
  try {
    if (parent.isDestroyed()) throw new Error("工作台已关闭。");
    window = new BrowserWindow({
      title: `源码图谱 — ${path.basename(root) || root}`,
      width: 1440,
      height: 920,
      minWidth: 800,
      minHeight: 600,
      parent,
      show: false,
      autoHideMenuBar: true,
      webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true },
    });
    require("./element-reference").enableReferences(window, parent, root, "source");
    window.on("page-title-updated", event => event.preventDefault());
    const closeWindow = () => { if (!window.isDestroyed()) window.destroy(); };
    parent.once("closed", closeWindow);
    child.once("close", closeWindow);
    window.once("closed", () => {
      if (active?.window === window) active = undefined;
      parent.off("closed", closeWindow);
      child.off("close", closeWindow);
      stop();
    });
    window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    const restrictNavigation = (event, target) => {
      if (new URL(target).origin !== url.origin) event.preventDefault();
    };
    window.webContents.on("will-navigate", restrictNavigation);
    window.webContents.on("will-redirect", restrictNavigation);
    await window.loadURL(url.href);
    if (window.isDestroyed()) throw new Error("源码图谱窗口已关闭。");
    active?.window.destroy();
    active = { window, root, follow };
    window.show();
  } catch (error) {
    if (window && !window.isDestroyed()) window.destroy();
    else if (!window) stop();
    throw error;
  }
}

function openSourceAtlas(parent, root, follow = true, refresh = false) {
  const next = opening.then(async () => {
    if (refresh && !active?.follow) return;
    if (parent.isDestroyed()) throw new Error("工作台已关闭。");
    const project = await realpath(root);
    if (!(await stat(project)).isDirectory()) throw new Error("请选择有效的项目文件夹。");
    if (active?.root === project && !active.window.isDestroyed()) {
      active.follow = follow;
      if (!refresh) {
        if (active.window.isMinimized()) active.window.restore();
        active.window.focus();
      }
      return;
    }
    if (refresh) active?.window.destroy();
    await createAtlasWindow(parent, project, follow);
  });
  opening = next.catch(() => {});
  return next;
}

module.exports = { openSourceAtlas };
