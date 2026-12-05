"use strict";

/**
 * 预加载脚本：在隔离的渲染进程里暴露一个受限的 API。
 *
 * 渲染进程拿到的是 window.piGui，不能直接碰 Node，也拿不到 ipcRenderer 本身。
 */

const { contextBridge, ipcRenderer, webUtils } = require("electron");

/** 订阅一个主进程推送的频道，返回取消订阅函数。 */
function subscribe(channel, handler) {
  const listener = (_event, payload) => handler(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld("piGui", {
  /** 启动 pi 桥接（cwd 为空则沿用上次的目录）。 */
  start: (cwd) => ipcRenderer.invoke("pi:start", cwd),
  stop: () => ipcRenderer.invoke("pi:stop"),
  restart: () => ipcRenderer.invoke("pi:restart"),
  gitPanel: (action, cwd, input) => ipcRenderer.invoke("project:git", action, cwd, input),
  nativePi: (action, provider, secret) => ipcRenderer.invoke("pi:native", action, provider, secret),
  status: () => ipcRenderer.invoke("pi:status"),
  setPermission: (mode) => ipcRenderer.invoke("pi:set-permission", mode),

  /** 发送 RPC 命令并等待响应。 */
  request: (type, payload, timeoutMs) =>
    ipcRenderer.invoke("pi:request", type, payload, timeoutMs),

  /** 发送不需要响应的原始记录。 */
  send: (record) => ipcRenderer.invoke("pi:send", record),

  /** 回复扩展 UI 请求。 */
  respondExtensionUi: (response) =>
    ipcRenderer.invoke("pi:send", { type: "extension_ui_response", ...response }),

  onEvent: (handler) => subscribe("pi:event", handler),
  onStatus: (handler) => subscribe("pi:status", handler),
  onExtensionUi: (handler) => subscribe("pi:extension-ui", handler),
  onStderr: (handler) => subscribe("pi:stderr", handler),
  onThemeChanged: (handler) => subscribe("app:theme-changed", handler),
  onElementReference: (handler) => subscribe("visual-project:reference", handler),
  onVisualProjectNotice: (handler) => subscribe("visual-project:notice", handler),

  listSessions: (cwd) => ipcRenderer.invoke("sessions:list", cwd),
  listSessionGroups: () => ipcRenderer.invoke("sessions:groups"),
  onWorkspaceTreeChanged: (handler) => subscribe("workspace:tree-changed", handler),
  workspaceTree: (root, options) => ipcRenderer.invoke("workspace:tree", root, options),
  readWorkspaceFile: (relativePath) => ipcRenderer.invoke("workspace:read-file", relativePath),
  // 只解析用户已选中的 DOM File，不接受任意路径字符串。
  getAttachmentPath: (file) => webUtils.getPathForFile(file),

  openSourceAtlas: (project) => ipcRenderer.invoke("atlas:open", project),
  pickVisualProject: (project) => ipcRenderer.invoke("dialog:pick-visual-project", project),
  projectRun: (action, cwd) => ipcRenderer.invoke("project:run", action, cwd),
  openFrontendPreview: (options) => ipcRenderer.invoke("frontend-preview:open", options),
  pickDirectory: () => ipcRenderer.invoke("dialog:pick-directory"),
  appInfo: () => ipcRenderer.invoke("app:info"),
  openExternal: (url) => ipcRenderer.invoke("app:open-external", url),
  theme: () => ipcRenderer.invoke("app:theme"),
  checkPiUpdate: () => ipcRenderer.invoke("pi:check-update"),
  onPiUpdateProgress: (handler) => subscribe("pi:update-progress", handler),
  proxySettings: () => ipcRenderer.invoke("app:proxy-settings"),
  saveProxySettings: (mode) => ipcRenderer.invoke("app:save-proxy-settings", mode),
});
