"use strict";

/**
 * Electron 主进程。
 *
 * 职责：
 *   - 创建窗口
 *   - 持有 PiBridge 实例，把 pi 的事件 / 扩展请求 / 状态转发给渲染进程
 *   - 提供 IPC：发命令、列会话、读文件树、选目录
 *
 * 渲染进程不直接接触 pi 进程，所有通信都经过这里，
 * 这样 pi 崩溃时界面仍然活着，可以原地重启。
 */

const { app, BrowserWindow, ipcMain, dialog, shell, nativeTheme, net, Tray } = require("electron");
const path = require("node:path");
const fs = require("node:fs");

const { PiBridge } = require("./pi-bridge");
const sessions = require("./sessions");
const { openSourceAtlas } = require("./source-atlas");
const { openFrontendPreview, followFrontendProject } = require("./frontend-preview");

const { loadProxyMode, saveProxyMode, piProxyEnvironment } = require("./proxy-settings");
const { checkPiUpdate, installPiUpdate } = require("./pi-update");

const IS_DEV = process.argv.includes("--dev");
const proxyFile = path.join(app.getPath("userData"), "proxy-settings.json");
const lastProjectFile = path.join(app.getPath("userData"), "last-project.json");
const activeProxyMode = loadProxyMode(proxyFile);
let savedProxyMode = activeProxyMode;
// 启动前配置 Chromium，覆盖默认会话和前端预览的隔离会话。
if (activeProxyMode === "direct") app.commandLine.appendSwitch("no-proxy-server");

/** @type {BrowserWindow | null} */
let mainWindow = null;
/** @type {PiBridge | null} */
let bridge = null;
const projectRunner = require("./project-runner");
let tray = null;
let quitting = false;
let hiddenChildren = [];

function showWorkbench(maximize = false) {
  if (quitting || !mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  if (maximize && !mainWindow.isMaximized()) mainWindow.maximize();
  for (const child of hiddenChildren) {
    if (!child.isDestroyed()) child.showInactive();
  }
  hiddenChildren = [];
  mainWindow.focus();
}

async function createTray() {
  if (process.platform !== "win32") return;
  try {
    const icon = await app.getFileIcon(process.execPath, { size: "small" });
    if (icon.isEmpty()) throw new Error("应用图标为空");
    tray = new Tray(icon);
    tray.setToolTip("everyoneCoding · 左键显示并最大化，右键退出");
    tray.on("click", () => showWorkbench(true));
    tray.on("right-click", () => app.quit());
  } catch (error) {
    // 没有可用托盘时保留正常关闭行为，不让窗口隐藏后无法找回。
    tray?.destroy();
    tray = null;
    console.warn("未能创建系统托盘，关闭主窗口将退出。", error.message);
  }
}
let currentCwd = null;
let watchedRoot = null;
let stopTreeWatch = null;
let permissionMode = "ask";
let changingBridge = false;
const RPC_COMMANDS = new Set([
  "get_state", "get_available_models", "get_available_thinking_levels", "get_commands",
  "get_session_stats", "get_messages", "get_tree", "switch_session", "prompt", "clear_queue",
  "abort", "bash", "compact", "clone", "export_html", "set_session_name", "new_session",
  "set_model", "set_thinking_level",
]);
const SESSION_OPERATIONS = new Set([
  "prompt", "clear_queue", "abort", "bash", "compact", "clone", "switch_session", "new_session",
  "set_session_name", "set_model", "set_thinking_level",
]);

async function resolveProjectDirectory(cwd) {
  const target = await fs.promises.realpath(cwd);
  if (!(await fs.promises.stat(target)).isDirectory()) throw new Error("请选择有效的工作目录。");
  return target;
}

async function loadLastProject() {
  try {
    const cwd = JSON.parse(await fs.promises.readFile(lastProjectFile, "utf8"))?.cwd;
    return typeof cwd === "string" && path.isAbsolute(cwd) ? await resolveProjectDirectory(cwd) : null;
  } catch {
    return null;
  }
}

async function saveLastProject(cwd) {
  try {
    await fs.promises.mkdir(path.dirname(lastProjectFile), { recursive: true });
    const temporary = `${lastProjectFile}.tmp`;
    await fs.promises.writeFile(temporary, JSON.stringify({ cwd }) + "\n", "utf8");
    await fs.promises.rename(temporary, lastProjectFile);
  } catch (error) {
    console.warn("无法保存上次打开的项目。", error.code || error.name);
  }
}

async function withBridgeChange(operation) {
  if (changingBridge) return { ok: false, error: "Pi 正在切换，请稍候。", permissionMode };
  changingBridge = true;
  try {
    return await operation();
  } catch (error) {
    return { ok: false, error: error.message, permissionMode };
  } finally {
    changingBridge = false;
  }
}
let previewQueue = Promise.resolve();
let openingPreview = false;

function queuePreview(task) {
  const next = previewQueue.then(task);
  previewQueue = next.catch(() => {});
  return next;
}

function syncVisualProjects(window, cwd) {
  if (!window) return;
  openSourceAtlas(window, cwd, true, true).catch((error) => {
    send("visual-project:notice", { text: `源码图谱切换失败：${error.message}` });
  });
  queuePreview(() => followFrontendProject(window, cwd)).catch((error) => {
    send("visual-project:notice", { text: `前端预览已离开原项目：${error.message}` });
  });
}

function send(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 360,
    minHeight: 480,
    show: true,
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#201f2a" : "#fcfbff",
    title: "everyonecoding",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
    },
  });

  mainWindow.loadFile(path.join(__dirname, "..", "renderer", "index.html")).catch(error => {
    dialog.showErrorBox("everyoneCoding 启动失败", `无法加载工作台页面：${error.message}`);
    app.quit();
  });

  if (IS_DEV) {
    mainWindow.webContents.openDevTools({ mode: "detach" });
  }

  // Only the local workbench document may use its privileged preload.
  mainWindow.webContents.on("will-navigate", (event) => event.preventDefault());
  // 外部链接交给系统浏览器，不要在应用内打开
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });

  mainWindow.on("close", (event) => {
    if (quitting || !tray || tray.isDestroyed()) return;
    event.preventDefault();
    if (!mainWindow.isVisible()) return;
    hiddenChildren = mainWindow.getChildWindows().filter(child => child.isVisible());
    for (const child of hiddenChildren) child.hide();
    mainWindow.hide();
  });
  mainWindow.on("session-end", () => { quitting = true; });
  mainWindow.on("closed", () => {
    hiddenChildren = [];
    stopTreeWatch?.();
    watchedRoot = null;
    stopTreeWatch = null;
    mainWindow = null;
  });
}

/** 启动（或重启）pi 桥接。 */
async function startBridge(cwd, mode, sessionPath) {
  if (bridge) {
    await bridge.stop().catch(() => {});
    bridge = null;
  }
  const changed = cwd !== (currentCwd || process.cwd());
  currentCwd = cwd;
  permissionMode = mode;
  if (changed) syncVisualProjects(mainWindow, cwd);

  bridge = new PiBridge({
    cwd,
    env: piProxyEnvironment(activeProxyMode),
    permissionMode: mode,
    onEvent: (event) => send("pi:event", event),
    onStatus: (status) => {
      if (status.status !== "ready") send("pi:status", { ...status, cwd, permissionMode: mode });
    },
    onExtensionUi: (request) => send("pi:extension-ui", request),
    onStderr: (text) => send("pi:stderr", text),
  });

  try {
    await bridge.start();
    if (sessionPath && fs.existsSync(sessionPath)) {
      const result = await bridge.request("switch_session", { sessionPath });
      if (result.cancelled) throw new Error("Pi 未能恢复原会话，请从会话列表重新打开。");
    }
    send("pi:status", { status: "ready", cwd, permissionMode: mode });
    return { ok: true, cwd, permissionMode: mode };
  } catch (err) {
    await bridge.stop().catch(() => {});
    bridge = null;
    send("pi:status", { status: "error", cwd, permissionMode: mode, error: err.message });
    return { ok: false, error: err.message, cwd, permissionMode: mode };
  }
}

function registerIpc() {
  const selectedProjects = new Set();
  const fromWorkbench = (event) => mainWindow && event.sender === mainWindow.webContents &&
    event.senderFrame === mainWindow.webContents.mainFrame;
  function projectRoot(override) {
    if (override == null) return currentCwd || process.cwd();
    if (!selectedProjects.has(override)) throw new Error("请先通过项目选择器选择文件夹。");
    return override;
  }

  ipcMain.handle("dialog:pick-visual-project", async (event, override) => {
    if (!fromWorkbench(event)) return { ok: false };
    try {
      const result = await dialog.showOpenDialog(mainWindow, {
        title: "选择要查看的项目文件夹",
        properties: ["openDirectory"],
        defaultPath: projectRoot(override),
      });
      if (result.canceled || !result.filePaths.length) return { ok: false };
      const root = await fs.promises.realpath(result.filePaths[0]);
      if (!(await fs.promises.stat(root)).isDirectory()) throw new Error("请选择有效的项目文件夹。");
      selectedProjects.add(root);
      return { ok: true, path: root };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });

  ipcMain.handle("atlas:open", async (event, override) => {
    if (!fromWorkbench(event)) {
      return { ok: false, error: "只能从 everyonecoding打开源码图谱。" };
    }
    try {
      await openSourceAtlas(mainWindow, projectRoot(override), override == null);
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });

  ipcMain.handle("frontend-preview:open", async (event, options) => {
    if (!fromWorkbench(event)) {
      return { ok: false, error: "只能从 everyonecoding打开前端预览。" };
    }
    if (openingPreview) return { ok: false, error: "已有预览正在打开，请稍候。" };
    openingPreview = true;
    try {
      const window = mainWindow;
      const root = projectRoot(options?.project);
      const result = await queuePreview(() => openFrontendPreview(window, root, options));
      return { ok: true, ...result };
    } catch (error) {
      return { ok: false, error: error.message };
    } finally {
      openingPreview = false;
    }
  });

  ipcMain.handle("project:git", workbenchOnly(async (action, expected, input) => {
    const cwd = currentCwd || process.cwd();
    try {
      if (action !== "status" && expected !== cwd) throw new Error("工作目录已切换，请刷新。");
      const value = await require("./git-panel")(cwd, action, input);
      return { ok: true, cwd, value };
    } catch (e) { return { ok: false, error: e.stderr || e.message }; }
  }));
  ipcMain.handle("project:run", workbenchOnly(async (action, expected) => {
    const cwd = currentCwd || process.cwd();
    if (expected !== cwd) return { ok: false, error: "工作目录已切换。" };
    try {
      let command;
      if (action === "start") command = await projectRunner.start(cwd);
      else if (action === "stop") projectRunner.stop(cwd);
      else if (action !== "status") throw new Error("未知项目操作。");
      return { ok: true, running: projectRunner.running(cwd), command };
    } catch (error) { return { ok: false, error: error.message }; }
  }));

  function workbenchOnly(handler) {
    return (event, ...args) => fromWorkbench(event)
      ? handler(...args)
      : { ok: false, error: "只能从 everyonecoding操作。" };
  }

  let pendingUpdate;
  ipcMain.handle("pi:check-update", workbenchOnly(() => {
    pendingUpdate ??= checkPiUpdate((url, options) => net.fetch(url, options))
      .then(result => {
        if (!result.updateAvailable) return { ok: true, ...result };
        return withBridgeChange(async () => {
          if (bridge?.status === "ready") {
            if ([...bridge.pending.values()].some(({ type }) => SESSION_OPERATIONS.has(type))) {
              throw new Error("Pi 正在执行操作，请等当前任务结束后再检测更新。");
            }
            const state = await bridge.request("get_state", {}, 5000);
            if (state.isStreaming || state.isCompacting || state.pendingMessageCount > 0) {
              throw new Error("Pi 正在执行任务，请等任务结束后再检测更新。");
            }
          }
          send("pi:update-progress", { latest: result.latest });
          const installed = await installPiUpdate(result.latest, {
            cwd: app.getPath("home"),
            env: piProxyEnvironment(activeProxyMode),
          });
          return { ok: true, ...result, installed };
        });
      })
      .catch(error => ({ ok: false, error: error.message }))
      .finally(() => { pendingUpdate = undefined; });
    return pendingUpdate;
  }));

  ipcMain.handle("app:proxy-settings", workbenchOnly(() => ({ ok: true, mode: savedProxyMode, activeMode: activeProxyMode })));
  ipcMain.handle("app:save-proxy-settings", workbenchOnly((mode) => {
    try {
      if (mode !== savedProxyMode) saveProxyMode(proxyFile, mode);
      savedProxyMode = mode;
      return { ok: true, restartRequired: mode !== activeProxyMode };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  }));

  ipcMain.handle("pi:native", workbenchOnly(async (action, provider, secret) => {
    if (action === "login-key") {
      if (typeof provider !== "string" || !/^[a-z0-9][a-z0-9._-]{0,127}$/i.test(provider)) throw new Error("请选择有效的 Provider。");
      if (typeof secret !== "string" || !secret.trim() || secret.length > 8192 || /[\r\n\x00]/.test(secret) || secret.trim().startsWith("!")) throw new Error("请输入有效的 API Key，不支持命令引用。");
      const {cli} = require("./pi-bridge").resolvePiLauncher();
      if (!cli) throw new Error("未找到 Pi 的凭据组件，请通过原生 Pi 配置。");
      try {
        const storageUrl = require("node:url").pathToFileURL(path.resolve(path.dirname(cli), "../core/auth-storage.js"));
        const {AuthStorage} = await import(storageUrl.href);
        const dir = process.env.PI_CODING_AGENT_DIR || path.join(require("node:os").homedir(), ".pi", "agent");
        await AuthStorage.create(path.resolve(dir, "auth.json")).modify(provider, () => ({type:"api_key", key:secret.trim()}));
        return {ok:true};
      } catch { throw new Error("API Key 未保存成功，请检查 Pi 安装和配置目录的写入权限。"); }
    }
    if (changingBridge) throw new Error("Pi 正在切换，请稍候。");
    if (!currentCwd) throw new Error("请先选择工作目录。");
    if (process.platform !== "win32") throw new Error("请在系统终端运行 pi。");
    const system = path.join(process.env.SystemRoot, "System32");
    let executable, args;
    if (action === "provider") {
      const dir = process.env.PI_CODING_AGENT_DIR || path.join(require("node:os").homedir(), ".pi", "agent");
      const file = path.resolve(dir, "models.json");
      await fs.promises.mkdir(dir, { recursive: true });
      try { await fs.promises.writeFile(file, '{\n  "providers": {}\n}\n', { flag: "wx", mode: 0o600 }); }
      catch (err) { if (err.code !== "EEXIST") throw err; }
      executable = path.join(system, "notepad.exe"); args = [file];
    } else if (["terminal", "login"].includes(action)) {
      const login = action !== "terminal";
      if (login && (typeof provider !== "string" || !/^[a-z0-9][a-z0-9._-]{0,127}$/i.test(provider))) throw new Error("无效的 Provider ID。");
      const launcher = require("./pi-bridge").resolvePiLauncher();
      if (launcher.shell) throw new Error("未找到可直接启动的 Pi，请在系统终端运行 pi。");
      executable = path.join(system, "conhost.exe");
      args = launcher.cli ? [launcher.node, launcher.cli] : [launcher.command];
      if (login) args.push("auth", "login", provider);
    } else throw new Error("未知操作");
    await new Promise((resolve, reject) => {
      const env = action === "provider" ? process.env : piProxyEnvironment(activeProxyMode);
      const child = require("node:child_process").spawn(executable, args, { cwd: currentCwd, env, detached: true, stdio: "ignore" });
      child.once("error", reject); child.once("spawn", () => { child.unref(); resolve(); });
    });
    return { ok: true };
  }));
  ipcMain.handle("pi:start", workbenchOnly((cwd) => withBridgeChange(async () => {
    const target = cwd == null
      ? (currentCwd ? await resolveProjectDirectory(currentCwd).catch(() => null) : null)
        || await resolveProjectDirectory(process.cwd())
      : await resolveProjectDirectory(cwd);
    if (cwd != null) await saveLastProject(target);
    return startBridge(target, target === currentCwd ? permissionMode : "ask");
  })));

  ipcMain.handle("pi:stop", workbenchOnly(() => withBridgeChange(async () => {
    await bridge?.stop();
    bridge = null;
    return { ok: true };
  })));

  ipcMain.handle("pi:restart", workbenchOnly(() => withBridgeChange(() =>
    startBridge(currentCwd || process.cwd(), permissionMode))));

  ipcMain.handle("pi:set-permission", workbenchOnly((mode) => withBridgeChange(async () => {
    if (!["plan", "ask", "full"].includes(mode)) throw new Error("无效的权限模式。");
    if (!bridge || bridge.status !== "ready") throw new Error("请先连接 Pi。");
    if (mode === permissionMode) return { ok: true, cwd: currentCwd, permissionMode };
    if ([...bridge.pending.values()].some(({ type }) => SESSION_OPERATIONS.has(type))) {
      throw new Error("操作仍在进行，结束后再切换权限。");
    }
    const state = await bridge.request("get_state");
    if (state.isStreaming || state.isCompacting || state.pendingMessageCount > 0) {
      throw new Error("请等 Pi 空闲后再切换权限。");
    }
    if (mode === "full") {
      const { response } = await dialog.showMessageBox(mainWindow, {
        type: "warning", title: "完全允许", message: "允许 Pi 在当前项目中不经审批执行操作？",
        detail: `${currentCwd}\n\nPi 可以写文件、运行任意命令，并使用已配置的扩展和 MCP。命令不受项目目录限制。`,
        buttons: ["取消", "完全允许"], defaultId: 0, cancelId: 0, noLink: true,
      });
      if (response !== 1) return { ok: false, cancelled: true, permissionMode };
    }
    return startBridge(currentCwd, mode, state.sessionFile);
  })));

  ipcMain.handle("pi:request", workbenchOnly(async (type, payload, timeoutMs) => {
    if (changingBridge) return { ok: false, error: "Pi 正在切换，请稍候。" };
    if (bridge?.status !== "ready") return { ok: false, error: "Pi 未就绪。" };
    if (!RPC_COMMANDS.has(type)) return { ok: false, error: "不支持的工作台命令。" };
    if (type === "bash" && permissionMode === "plan") {
      return { ok: false, error: "计划模式不允许直接执行命令。" };
    }
    if (type === "bash" && (typeof payload?.command !== "string" || !payload.command.trim())) {
      return { ok: false, error: "命令不能为空。" };
    }
    try {
      if (type === "clone") {
        // Pi 的原生 clone 会拆掉当前运行时；只允许走工作台的副本命令。
        const active = bridge;
        const name = "everyonecoding-clone-branch";
        const { commands } = await active.request("get_commands");
        if (!commands.some(c => c.name === name && c.source === "extension")) {
          throw new Error("分支克隆组件未加载，当前会话未改变。");
        }
        const data = await active.request("prompt", { message: `/${name}` });
        return { ok: true, data };
      }
      if (type === "new_session") {
        const previous = await bridge.request("get_state");
        if (previous.isStreaming || previous.pendingMessageCount > 0 || previous.isCompacting) {
          throw new Error("请等当前会话处理完毕再新建。");
        }
        if (previous.messageCount > 0 && (!previous.sessionFile || !fs.existsSync(previous.sessionFile))) {
          throw new Error("原会话有消息但尚未保存到磁盘，已保留当前对话。请先导出或等待保存后再新建。");
        }
      }
      const data = await bridge.request(type, type === "export_html" ? {} : payload || {}, timeoutMs ?? 30000);
      if (type === "get_commands") {
        data.commands = data.commands.filter(({ name }) => name !== "everyonecoding-clone-branch" &&
          name !== `everyonecoding-permission-${permissionMode}`);
      }
      return { ok: true, data };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  }));

  ipcMain.handle("pi:send", workbenchOnly(async (record) => {
    if (!bridge?.running) return { ok: false, error: "Pi 未启动。" };
    if (record?.type !== "extension_ui_response" || typeof record.id !== "string") {
      return { ok: false, error: "只接受扩展界面响应。" };
    }
    const { id, confirmed, cancelled, value } = record;
    try {
      bridge.respondExtensionUi({ id, confirmed, cancelled, value });
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  }));

  ipcMain.handle("pi:status", async () => ({
    running: bridge ? bridge.running : false,
    status: bridge ? bridge.status : "stopped",
    cwd: currentCwd,
    permissionMode,
    error: bridge ? bridge.lastError : null,
  }));

  ipcMain.handle("sessions:list", async (_event, cwd) => sessions.listSessions(cwd));
  ipcMain.handle("sessions:groups", async () => sessions.listSessionGroups());

  ipcMain.handle("workspace:tree", async (_event, root, options) => {
    const target = root || currentCwd || process.cwd();
    if (target === (currentCwd || process.cwd()) && watchedRoot !== target) {
      stopTreeWatch?.();
      watchedRoot = target;
      stopTreeWatch = sessions.watchWorkspaceTree(target, () => send("workspace:tree-changed", target));
    }
    return sessions.readWorkspaceTree(target, options || {});
  });

  ipcMain.handle("workspace:read-file", (_event, relativePath) =>
    sessions.readWorkspaceFile(currentCwd || process.cwd(), relativePath));

  ipcMain.handle("dialog:pick-directory", async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: "选择 pi 的工作目录",
      properties: ["openDirectory"],
      defaultPath: currentCwd || process.cwd(),
    });
    if (result.canceled || result.filePaths.length === 0) return { ok: false };
    return { ok: true, path: result.filePaths[0] };
  });

  ipcMain.handle("app:info", async () => ({
    version: app.getVersion(),
    electron: process.versions.electron,
    node: process.versions.node,
    platform: process.platform,
    cwd: currentCwd || process.cwd(),
    home: app.getPath("home"),
    isDev: IS_DEV,
  }));

  ipcMain.handle("app:open-external", async (_event, url) => {
    if (/^https?:\/\//.test(url)) await shell.openExternal(url);
    return { ok: true };
  });

  ipcMain.handle("app:theme", async () => ({
    dark: nativeTheme.shouldUseDarkColors,
  }));
}

const quitRequest = { quit: process.argv.includes("--quit-everyonecoding"), exe: process.execPath };
if (!app.requestSingleInstanceLock(quitRequest) || quitRequest.quit) {
  // 退出指令即使先取得锁也不创建窗口；已有实例通过 second-instance 收到指令。
  app.quit();
} else {
  app.on("second-instance", (_event, _argv, _cwd, request) => {
    if (request?.quit) {
      if (request.exe === process.execPath) app.quit();
    } else {
      showWorkbench();
    }
  });

  app.whenReady().then(async () => {
    currentCwd = await loadLastProject();
    await createTray();
    if (quitting) return;
    registerIpc();
    createWindow();

    app.on("activate", () => {
      if (quitting) return;
      if (!mainWindow) createWindow();
      else showWorkbench();
    });
  });
}

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
  else if (bridge) {
    const active = bridge;
    bridge = null;
    active.stop().catch(() => {});
  }
});

app.on("before-quit", () => { quitting = true; });
let stoppingBridge = false;
app.on("will-quit", (event) => {
  if (stoppingBridge) { event.preventDefault(); return; }
  if (bridge) {
    // Electron 不等待异步监听器。先让 Pi 收尾，再继续退出。
    event.preventDefault();
    stoppingBridge = true;
    const active = bridge;
    bridge = null;
    active.stop().catch(() => {}).finally(() => {
      stoppingBridge = false;
      app.quit();
    });
    return;
  }
  projectRunner.stopAll();
  tray?.destroy();
  tray = null;
});

// 主题变化时通知渲染进程（用于同步原生窗口底色）
nativeTheme.on("updated", () => {
  send("app:theme-changed", { dark: nativeTheme.shouldUseDarkColors });
});
