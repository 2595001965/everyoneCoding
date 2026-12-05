"use strict";

/**
 * 会话列表与工作区文件树。
 *
 * pi 把会话存成 JSONL：~/.pi/agent/sessions/--<路径转义>--/<时间戳>_<会话id>.jsonl
 * 首行是 SessionHeader，其余每行是一个条目（message / model_change / ...），
 * 条目之间用 id / parentId 串成树。
 *
 * 这里只做只读扫描：列出可切换的会话，并给每个会话算出一句摘要。
 */

const fs = require("node:fs");
const fsp = require("node:fs/promises");
const { StringDecoder } = require("node:string_decoder");
const os = require("node:os");
const path = require("node:path");

/** pi 的路径转义规则：去掉首部分隔符，把 / \ : 都换成 - */
function encodeCwdForSessionDir(cwd) {
  const normalized = path.resolve(cwd).replace(/\\/g, "/");
  const stripped = normalized.replace(/^\/+/, "");
  return "--" + stripped.replace(/[/\\:]/g, "-") + "--";
}

function agentDir() {
  return process.env.PI_CODING_AGENT_DIR || path.join(os.homedir(), ".pi", "agent");
}

function sessionsRoot() {
  return path.join(agentDir(), "sessions");
}

/** 从一条消息里抽出适合做摘要的纯文本。 */
function messagePreview(message) {
  if (!message) return "";
  if (typeof message.content === "string") return message.content;
  if (!Array.isArray(message.content)) return "";
  return message.content
    .filter((block) => block && block.type === "text")
    .map((block) => block.text)
    .join(" ")
    .trim();
}

/**
 * 读一个会话文件的头部信息。
 * 只读前若干行就停 —— 会话文件可能有几十 MB，全量解析没必要。
 */
async function readSessionSummary(filePath) {
  let handle;
  try {
    handle = await fsp.open(filePath, "r");
    const stat = await handle.stat();

    const limit = Math.min(stat.size, 2 * 1024 * 1024);
    const buffer = Buffer.allocUnsafe(Math.min(limit, 32 * 1024));
    const decoder = new StringDecoder("utf8");
    let header, nameEntry, firstTimestamp, preview;
    let lines = 0, entries = 0, messageCount = 0, offset = 0, tail = "";
    function consume(raw) {
      const line = raw.trim();
      if (!line) return;
      lines++;
      let record;
      try { record = JSON.parse(line); } catch { return; }
      if (!record || typeof record !== "object") return;
      if (record.type === "session") { header ??= record; return; }
      if (entries++ === 0) firstTimestamp = record.timestamp;
      if (record.type === "session_name") nameEntry = record;
      if (record.type === "message") {
        messageCount++;
        if (preview === undefined && record.message?.role === "user") {
          preview = messagePreview(record.message).slice(0, 160);
        }
      }
    }
    while (offset < limit && lines < 200) {
      const { bytesRead } = await handle.read(buffer, 0, Math.min(buffer.length, limit - offset), offset);
      if (!bytesRead) break;
      offset += bytesRead;
      const parts = decoder.write(buffer.subarray(0, bytesRead)).split("\n");
      for (let i = 0; i < parts.length - 1 && lines < 200; i++) {
        consume(tail + parts[i]);
        tail = "";
      }
      if (lines < 200) tail += parts.at(-1);
    }
    // 按实际字节偏移识别完整末行，而非比较 UTF-16 字符长度与文件大小。
    if (lines < 200 && offset === stat.size) consume(tail + decoder.end());

    return {
      path: filePath,
      id:
        (header && header.id) ||
        path.basename(filePath, ".jsonl").split("_").slice(1).join("_"),
      name: nameEntry ? nameEntry.name : null,
      parentSession: header?.parentSession || null,
      cwd: (header && header.cwd) || null,
      timestamp:
        (header && header.timestamp) ||
        firstTimestamp || stat.mtime.toISOString(),
      mtimeMs: stat.mtimeMs,
      sizeBytes: stat.size,
      messageCount,
      preview: preview ?? "",
    };
  } catch (err) {
    return {
      path: filePath,
      id: path.basename(filePath, ".jsonl"),
      error: err.message,
      timestamp: new Date(0).toISOString(),
      mtimeMs: 0,
      sizeBytes: 0,
      messageCount: 0,
      preview: "",
    };
  } finally {
    if (handle) await handle.close().catch(() => {});
  }
}

/** 列出某个工作目录下的会话；cwd 为空则列出全部。 */
async function listSessions(cwd) {
  const root = sessionsRoot();
  let dirs;
  try {
    dirs = await fsp.readdir(root, { withFileTypes: true });
  } catch {
    return { sessions: [], root, exists: false };
  }

  const wanted = cwd ? encodeCwdForSessionDir(cwd) : null;
  // 新建会话前后的 cwd 大小写可能不同。按文件系统规则匹配 Windows 分组，
  // 同时保留磁盘上的原名，供历史条目和 switch_session 使用。
  const targetDirs = dirs
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .filter((name) => !wanted || name === wanted ||
      (process.platform === "win32" && name.toLowerCase() === wanted.toLowerCase()));

  const sessions = [];
  for (const dirName of targetDirs) {
    const dirPath = path.join(root, dirName);
    let files;
    try {
      files = await fsp.readdir(dirPath);
    } catch {
      continue;
    }
    for (const file of files) {
      if (!file.endsWith(".jsonl")) continue;
      const summary = await readSessionSummary(path.join(dirPath, file));
      summary.group = dirName;
      sessions.push(summary);
    }
  }

  sessions.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return { sessions, root, exists: true };
}

/** 列出所有工作目录分组，用于「其它目录的会话」浏览。 */
async function listSessionGroups() {
  const root = sessionsRoot();
  try {
    const dirs = await fsp.readdir(root, { withFileTypes: true });
    return dirs
      .filter((d) => d.isDirectory())
      .map((d) => ({ name: d.name, path: path.join(root, d.name) }));
  } catch {
    return [];
  }
}

const IGNORED_DIRS = new Set([
  "node_modules",
  ".git",
  ".hg",
  ".svn",
  "dist",
  "build",
  "out",
  ".next",
  ".nuxt",
  "target",
  "vendor",
  "__pycache__",
  ".venv",
  "venv",
  ".cache",
  ".turbo",
  "coverage",
  ".workbuddy",
]);

const IGNORED_FILES = new Set([".DS_Store", "Thumbs.db", "desktop.ini"]);

/**
 * 读工作区文件树。
 * @param {string} root 工作区根目录
 * @param {{ maxDepth?: number, maxEntries?: number }} options
 */
async function readWorkspaceTree(root, options = {}) {
  const maxDepth = options.maxDepth ?? 3;
  const maxEntries = options.maxEntries ?? 4000;
  let count = 0;
  let truncated = false;
  const files = [];

  async function walk(dir, depth, relBase) {
    if (depth > maxDepth) return [];
    let dirents;
    try {
      dirents = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      return [];
    }
    const nodes = [];
    for (const dirent of dirents) {
      if (count >= maxEntries) {
        truncated = true;
        break;
      }
      const name = dirent.name;
      if (dirent.isDirectory()) {
        if (IGNORED_DIRS.has(name)) continue;
        count += 1;
        nodes.push({
          name,
          path: path.join(relBase, name),
          type: "dir",
          children: await walk(path.join(dir, name), depth + 1, path.join(relBase, name)),
        });
      } else if (dirent.isFile()) {
        if (IGNORED_FILES.has(name)) continue;
        count += 1;
        const node = { name, path: path.join(relBase, name), type: "file", size: 0 };
        files.push(node);
        nodes.push(node);
      }
    }
    // 目录在前，各自按名字排序
    nodes.sort((a, b) => {
      if (a.type !== b.type) return a.type === "dir" ? -1 : 1;
      return a.name.localeCompare(b.name, "zh-CN");
    });
    return nodes;
  }

  const children = await walk(root, 1, "");
  // 保留原遍历、排序和截断顺序，仅并发读取已入选文件的元数据。
  let next = 0;
  async function fillSizes() {
    while (next < files.length) {
      const file = files[next++];
      try { file.size = (await fsp.stat(path.join(root, file.path))).size; }
      catch { /* 枚举后文件移走或无法访问，仍按原约定返回 size: 0。 */ }
    }
  }
  await Promise.all(Array.from({ length: Math.min(8, files.length) }, fillSizes));
  return { root, children, truncated, count };
}

// 预览只读一次打开的普通文件，限制实际读取量，避免 stat 后文件增长导致越读。
async function readWorkspaceFile(root, relativePath) {
  let handle;
  try {
    const base = await fsp.realpath(root);
    const candidate = path.resolve(base, relativePath);
    const outside = file => {
      const rel = path.relative(base, file);
      return rel === ".." || rel.startsWith(".." + path.sep) || path.isAbsolute(rel);
    };
    if (outside(candidate)) return { ok: false, error: "路径超出工作区" };
    const file = await fsp.realpath(candidate);
    if (outside(file)) return { ok: false, error: "路径超出工作区" };
    const before = await fsp.stat(file);
    if (!before.isFile()) return { ok: false, error: "只能预览普通文件" };
    const { O_RDONLY, O_NONBLOCK, O_NOFOLLOW } = fs.constants;
    handle = await fsp.open(file, O_RDONLY | (O_NONBLOCK || 0) | (O_NOFOLLOW || 0));
    const stat = await handle.stat();
    if (!stat.isFile() || stat.dev !== before.dev || stat.ino !== before.ino || outside(await fsp.realpath(file))) {
      return { ok: false, error: "文件已变化，请重新预览" };
    }
    if (stat.size > 2 * 1024 * 1024) return { ok: false, error: "文件超过 2MB，不预览" };
    const buffer = Buffer.allocUnsafe(stat.size);
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    return { ok: true, content: buffer.toString("utf8", 0, offset), size: offset };
  } catch (error) {
    return { ok: false, error: error.message };
  } finally {
    if (handle) await handle.close().catch(() => {});
  }
}

// 只关心树结构变化；写文件内容不会触发整棵树重读。
function watchWorkspaceTree(root, notify, maxDepth = 3) {
  let timer;
  let watcher;
  let fallback;
  const retryByPolling = () => {
    watcher?.close();
    if (!fallback) fallback = setInterval(notify, 5000);
  };
  try {
    watcher = fs.watch(root, { recursive: true }, (event, filename) => {
      if (event !== "rename") return;
      const parts = filename ? filename.split(path.sep) : [];
      if (parts.length > maxDepth || parts.some(part => IGNORED_DIRS.has(part))) return;
      if (!timer) timer = setTimeout(() => { timer = null; notify(); }, 180);
    });
    watcher.on("error", retryByPolling);
  } catch {
    retryByPolling();
  }
  return () => {
    watcher?.close();
    clearTimeout(timer);
    clearInterval(fallback);
  };
}

module.exports = {
  watchWorkspaceTree,
  listSessions,
  listSessionGroups,
  readWorkspaceTree,
  readWorkspaceFile,
  encodeCwdForSessionDir,
  sessionsRoot,
  agentDir,
};
