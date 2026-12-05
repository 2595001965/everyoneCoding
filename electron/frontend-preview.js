"use strict";

const { BrowserWindow, dialog, protocol, session } = require("electron");
const { randomUUID } = require("node:crypto");
const { createReadStream } = require("node:fs");
const { realpath, stat } = require("node:fs/promises");
const path = require("node:path");
const { Readable } = require("node:stream");

const SCHEME = "weft-preview";
const STATIC_ORIGIN = `${SCHEME}://site`;
const MIME = new Map(Object.entries({
  ".html": "text/html", ".htm": "text/html", ".css": "text/css", ".js": "text/javascript",
  ".mjs": "text/javascript", ".json": "application/json", ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
  ".gif": "image/gif", ".webp": "image/webp", ".avif": "image/avif", ".ico": "image/x-icon",
  ".woff": "font/woff", ".woff2": "font/woff2", ".ttf": "font/ttf", ".otf": "font/otf",
  ".wasm": "application/wasm", ".txt": "text/plain",
}));

// 自定义协议只在预览窗口的内存会话内注册，不开启本地 HTTP 服务。
protocol.registerSchemesAsPrivileged([{
  scheme: SCHEME,
  privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true },
}]);

let active;

function parseDevUrl(value) {
  let url;
  try { if (typeof value === "string") url = new URL(value.trim()); } catch { /* 使用统一错误 */ }
  if (!url || !["http:", "https:"].includes(url.protocol) ||
      !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) || url.username || url.password) {
    throw new Error("请输入本机开发服务地址，例如 http://localhost:5173。");
  }
  return url;
}

async function serveStatic(root, request) {
  if (request.method !== "GET" && request.method !== "HEAD") return new Response(null, { status: 405 });
  try {
    const url = new URL(request.url);
    if (url.protocol !== `${SCHEME}:` || url.host !== "site") return new Response(null, { status: 404 });
    const parts = url.pathname.split("/").slice(1).map(decodeURIComponent);
    if (parts.at(-1) === "") parts[parts.length - 1] = "index.html";
    if (parts.some(part => !part || part.startsWith(".") || /[\\/:\u0000-\u001f]/.test(part))) {
      return new Response(null, { status: 404 });
    }
    const file = await realpath(path.join(root, ...parts));
    const relative = path.relative(root, file);
    const type = MIME.get(path.extname(file).toLowerCase());
    if (!relative || path.isAbsolute(relative) || relative.split(path.sep).some(part => part.startsWith(".")) ||
        !type || !(await stat(file)).isFile()) return new Response(null, { status: 404 });
    return new Response(request.method === "HEAD" ? null : Readable.toWeb(createReadStream(file)), {
      headers: {
        "Content-Type": type,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "no-store",
        "Content-Security-Policy": "default-src 'self' data: blob:; script-src 'self' 'unsafe-inline' blob:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'self'; form-action 'self'",
      },
    });
  } catch {
    return new Response(null, { status: 404 });
  }
}

async function projectEntry(project, candidate) {
  const file = await realpath(candidate);
  const relative = path.relative(project, file);
  if (!relative || path.isAbsolute(relative) || relative.split(path.sep).some(part => part.startsWith(".")) ||
      !/^\.html?$/i.test(path.extname(file)) || !(await stat(file)).isFile()) {
    throw new Error("请选择项目目录内的有效 HTML 文件；预览其他项目时，请先切换项目。");
  }
  return file;
}

async function findProjectEntry(project) {
  for (const directory of ["dist", "build", "out", ""]) {
    for (const entry of ["index.html", "index.htm"]) {
      try { return await projectEntry(project, path.join(project, directory, entry)); }
      catch { /* 继续查找下一个常见入口 */ }
    }
  }
  throw new Error("未找到常见的静态入口。可以手动选择 HTML，或输入已启动的本机开发服务地址。");
}

async function openFrontendPreview(parent, cwd, options) {
  const project = await realpath(cwd);
  if (!(await stat(project)).isDirectory()) throw new Error("请选择有效的项目文件夹。");
  const title = `前端可视化 — ${path.basename(project) || project}`;
  let href;
  let origin;
  let root;
  if (options?.mode === "html" || options?.mode === "auto") {
    let file;
    if (options.mode === "auto") {
      file = await findProjectEntry(project);
    } else {
      const selected = await dialog.showOpenDialog(parent, {
        title: "选择前端 HTML 入口（例如 dist/index.html）",
        defaultPath: project,
        properties: ["openFile"],
        filters: [{ name: "HTML 页面", extensions: ["html", "htm"] }],
      });
      if (selected.canceled || !selected.filePaths.length) return { canceled: true };
      file = await projectEntry(project, selected.filePaths[0]);
    }
    root = path.dirname(file);
    origin = STATIC_ORIGIN;
    href = `${origin}/${encodeURIComponent(path.basename(file))}`;
  } else if (options?.mode === "url") {
    const url = parseDevUrl(options.url);
    href = url.href;
    origin = url.origin;
  } else {
    throw new Error("请选择前端预览方式。");
  }

  if (parent.isDestroyed()) throw new Error("工作台已关闭。");
  if (active?.href === href && active.root === root && active.project === project && !active.window.isDestroyed()) {
    active.follow = options.project == null;
    if (active.window.isMinimized()) active.window.restore();
    active.window.focus();
    return;
  }

  const isolated = session.fromPartition(`frontend-preview-${randomUUID()}`, { cache: false });
  isolated.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  isolated.setPermissionCheckHandler(() => false);
  isolated.on("will-download", event => event.preventDefault());
  if (root) isolated.protocol.handle(SCHEME, request => serveStatic(root, request));

  const window = new BrowserWindow({
    parent, show: false, autoHideMenuBar: true, width: 1200, height: 820, minWidth: 620, minHeight: 420,
    title,
    webPreferences: { session: isolated, nodeIntegration: false, contextIsolation: true, sandbox: true },
  });
  require("./element-reference").enableReferences(window, parent, project, "frontend", root ? path.relative(project, path.join(root, decodeURIComponent(new URL(href).pathname.slice(1)))) : origin);
  const closeWithParent = () => { if (!window.isDestroyed()) window.destroy(); };
  parent.once("closed", closeWithParent);
  window.once("closed", () => {
    parent.off("closed", closeWithParent);
    if (active?.window === window) active = undefined;
    if (root) isolated.protocol.unhandle(SCHEME);
  });
  window.on("page-title-updated", (event, pageTitle) => {
    event.preventDefault();
    window.setTitle(pageTitle ? `${title} — ${pageTitle}` : title);
  });
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  const restrictNavigation = (event, details) => {
    try {
      const url = new URL(typeof details === "string" ? details : details.url);
      const targetOrigin = root ? `${url.protocol}//${url.host}` : url.origin;
      if (targetOrigin === origin && !url.username && !url.password) return;
    } catch { /* 拒绝无效地址 */ }
    event.preventDefault();
  };
  window.webContents.on("will-navigate", restrictNavigation);
  window.webContents.on("will-redirect", restrictNavigation);
  window.webContents.on("before-input-event", (event, input) => {
    if (input.type === "keyDown" && (input.key === "F5" || ((input.control || input.meta) && input.key.toLowerCase() === "r"))) {
      event.preventDefault();
      window.webContents.reloadIgnoringCache();
    }
  });

  let timeout;
  try {
    await Promise.race([
      window.loadURL(href),
      new Promise((_resolve, reject) => {
        timeout = setTimeout(() => reject(new Error("预览加载超时。")), 15000);
      }),
    ]);
    if (window.isDestroyed()) throw new Error("预览窗口已关闭。");
    active?.window.destroy();
    active = { window, href, root, project, follow: options.project == null };
    window.show();
  } catch (error) {
    if (!window.isDestroyed()) window.destroy();
    throw new Error(root ? `无法加载 HTML：${error.message}` : `无法加载本地页面，请确认开发服务和端口正确。${error.message}`);
  } finally {
    clearTimeout(timeout);
  }
}

async function followFrontendProject(parent, cwd) {
  const previous = active;
  if (!previous?.follow || previous.window.isDestroyed() || parent.isDestroyed()) return;
  const project = await realpath(cwd).catch(() => null);
  if (active !== previous || previous.project === project) return;
  // 开发服务地址不一定属于新项目，不复用旧项目地址。
  previous.window.destroy();
  await openFrontendPreview(parent, cwd, { mode: "auto" });
}

module.exports = { openFrontendPreview, followFrontendProject };
