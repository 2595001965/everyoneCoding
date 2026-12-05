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

    // 逐行读取，读够 200 行就停 —— 会话文件可能有几十 MB，全量解析没必要。
    // 注意：不能在 for-await 里直接 break 后 destroy，那样会让迭代提前收尾丢数据。
    // 这里用同步 split 读取文件头部若干字节，逻辑简单且不会丢行。
    const MAX_BYTES = 2 * 1024 * 1024;
    const fd = fs.openSync(filePath, "r");
    const headBuf = Buffer.alloc(Math.min(MAX_BYTES, stat.size));
    fs.readSync(fd, headBuf, 0, headBuf.length, 0);
    fs.closeSync(fd);

    const raw = headBuf.toString("utf8");
    const lines = [];
    let cursor = 0;
    while (lines.length < 200 && cursor < raw.length) {
      const nl = raw.indexOf("\n", cursor);
      if (nl === -1) {
        // 末行可能不完整（文件被截断读），只有当它确实是最后一行时才采纳
        if (raw.length === stat.size) {
          const rest = raw.slice(cursor).trim();
          if (rest) lines.push(rest);
        }
        break;
      }
      const line = raw.slice(cursor, nl).trim();
      if (line) lines.push(line);
      cursor = nl + 1;
    }

    let header = null;
    const entries = [];
    for (const line of lines) {
      let record;
      try {
        record = JSON.parse(line);
      } catch {
        continue;
      }
      if (record.type === "session") {
        if (!header) header = record;
        continue;
      }
      entries.push(record);
    }

    const firstUser = entries.find(
      (e) => e.type === "message" && e.message && e.message.role === "user",
    );
    const nameEntry = [...entries].reverse().find((e) => e.type === "session_name");
    const messageEntries = entries.filter((e) => e.type === "message");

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
        (entries[0] && entries[0].timestamp) ||
        stat.mtime.toISOString(),
      mtimeMs: stat.mtimeMs,
      sizeBytes: stat.size,
      messageCount: messageEntries.length,
      preview: firstUser ? messagePreview(firstUser.message).slice(0, 160) : "",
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
        let size = 0;
        try {
          size = (await fsp.stat(path.join(dir, name))).size;
        } catch {
          /* 读不到大小不影响展示 */
        }
        nodes.push({ name, path: path.join(relBase, name), type: "file", size });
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
  return { root, children, truncated, count };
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
  encodeCwdForSessionDir,
  sessionsRoot,
  agentDir,
};
