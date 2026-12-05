"use strict";

/**
 * pi 进程桥接层。
 *
 * 以 `pi --mode rpc` 启动一个常驻子进程，通过 stdin / stdout 收发 JSONL 记录：
 *   stdin  -> 命令（prompt / steer / abort / get_state / ...）
 *   stdout -> response（按 id 关联命令）+ session 事件（无 id，描述运行状态）
 *           + extension_ui_request（扩展向界面发起交互）
 *
 * 关键约束（pi 文档明确警告）：
 *   - 只能按 LF 字节切分记录。JSON 字符串里合法包含 U+2028 / U+2029，
 *     而 Node 的 readline 会把它们也当行边界，所以这里手写切分器。
 *   - stdout 归协议独占，诊断信息走 stderr，不可当作协议数据解析。
 *   - 必须持续读取 stdout，否则管道缓冲写满会卡住 pi。
 */

const { spawn, execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const IS_WIN = process.platform === "win32";

/** 一次 RPC 调用的默认超时。null 表示不超时（用于 prompt 这类立即返回的也有兜底）。 */
const DEFAULT_TIMEOUT_MS = 30000;

/**
 * 解析 pi 的启动方式。
 *
 * 优先返回 { node, cli } 以便完全绕开 shell —— 这样 cwd 与参数都不会被 shell 二次解析，
 * 路径里带空格或特殊字符也安全。找不到时才退化为 { command: "pi", shell: true }。
 */
function resolvePiLauncher() {
  if (process.resourcesPath && fs.existsSync(path.join(process.resourcesPath, "runtime", "node.exe"))) {
    const root = path.join(process.resourcesPath, "runtime");
    return { node: path.join(root, "node.exe"), cli: path.join(root, "pi", "dist", "bundle", "cli.js"), source: "bundled" };
  }
  const fromEnv = process.env.PI_GUI_PI_BIN;
  if (fromEnv) {
    if (fromEnv.endsWith(".js")) {
      return { node: resolveNode(), cli: fromEnv, source: "PI_GUI_PI_BIN" };
    }
    return { command: fromEnv, shell: IS_WIN && !/\.exe$/i.test(fromEnv), source: "PI_GUI_PI_BIN" };
  }

  const cliSuffix = path.join(
    "node_modules",
    "@earendil-works",
    "pi-coding-agent",
    "dist",
    "bundle",
    "cli.js",
  );

  for (const shim of findOnPath("pi")) {
    const cli = path.join(path.dirname(shim), cliSuffix);
    if (fs.existsSync(cli)) {
      return { node: resolveNode(), cli, source: shim };
    }
  }

  // npm 全局安装时 cli.js 可能在 node_modules 根下
  try {
    const globalRoot = execFileSync(IS_WIN ? "npm.cmd" : "npm", ["root", "-g"], {
      encoding: "utf8",
      shell: IS_WIN,
      timeout: 15000,
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    const cli = path.join(globalRoot, "@earendil-works", "pi-coding-agent", "dist", "bundle", "cli.js");
    if (fs.existsSync(cli)) {
      return { node: resolveNode(), cli, source: globalRoot };
    }
  } catch {
    /* 没有 npm 也没关系，继续退化为 PATH 调用 */
  }

  if (IS_WIN) {
    const executable = findOnPath("pi").find((file) => /\.exe$/i.test(file));
    if (executable) return { command: executable, shell: false, source: executable };
  }
  return { command: "pi", shell: IS_WIN, source: "PATH" };
}

function findOnPath(name) {
  try {
    const out = execFileSync(IS_WIN ? "where" : "which", IS_WIN ? [name] : ["-a", name], {
      encoding: "utf8",
      shell: false,
      timeout: 15000,
      stdio: ["ignore", "pipe", "ignore"],
    });
    return out
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .filter((line) => !line.startsWith("INFO:"))
      .filter((line) => fs.existsSync(line));
  } catch {
    return [];
  }
}

function resolveNode() {
  const candidates = findOnPath("node").filter((p) => {
    // 排除 nvm 的 shim 包装脚本，只认真正的 node 可执行文件
    return IS_WIN ? p.toLowerCase().endsWith("node.exe") : path.basename(p) === "node";
  });
  if (candidates.length > 0) return candidates[0];
  if (process.env.PI_GUI_NODE_BIN) return process.env.PI_GUI_NODE_BIN;
  return process.execPath;
}

/**
 * 按 LF 切分 JSONL。
 *
 * 不用 readline 的原因见文件头注释。实现上先累积到缓冲区，
 * 只有遇到 0x0A 才切出一条完整记录，因此 U+2028 / U+2029 不会造成误切。
 */
class JsonlSplitter {
  constructor(onRecord) {
    this.onRecord = onRecord;
    this.buffer = null;
    this.used = 0;
    this.discard = false;
  }

  push(chunk) {
    const limit = 64 * 1024 * 1024;
    for (let start = 0; start < chunk.length;) {
      const nl = chunk.indexOf(0x0a, start);
      const end = nl < 0 ? chunk.length : nl;
      const size = this.used + end - start;
      if (this.discard || size > limit) {
        // 抛弃整条超限记录，不能把它的后半段当成下一条。
        this.buffer = null;
        this.used = 0;
        this.discard = nl < 0;
      } else if (nl >= 0 && !this.used) {
        const to = end > start && chunk[end - 1] === 13 ? end - 1 : end;
        if (to > start) this.onRecord(chunk.toString("utf8", start, to));
      } else {
        // 跨块时按倍数扩容，只扫描新字节；微小分片也不会积累大量 Buffer 引用。
        if (size > (this.buffer?.length ?? 0)) {
          const next = Buffer.allocUnsafe(Math.max(size, Math.min(limit, (this.buffer?.length ?? 512) * 2)));
          if (this.used) this.buffer.copy(next, 0, 0, this.used);
          this.buffer = next;
        }
        chunk.copy(this.buffer, this.used, start, end);
        this.used = size;
        if (nl >= 0) {
          const to = this.buffer[size - 1] === 13 ? size - 1 : size;
          const text = this.buffer.toString("utf8", 0, to);
          this.buffer = null;
          this.used = 0;
          if (text) this.onRecord(text);
        }
      }
      start = end + 1;
    }
  }

  flush() {
    const rest = this.used ? this.buffer.toString("utf8", 0, this.used).trim() : "";
    this.buffer = null;
    this.used = 0;
    this.discard = false;
    if (rest) this.onRecord(rest);
  }
}

class PiBridge {
  /**
   * @param {{ cwd: string, onEvent: Function, onStatus: Function, onExtensionUi: Function, onStderr: Function }} options
   */
  constructor(options) {
    this.cwd = options.cwd;
    this.env = options.env;
    this.permissionMode = options.permissionMode ?? "ask";
    if (!["plan", "ask", "full"].includes(this.permissionMode)) {
      throw new Error("无效的 Pi 权限模式");
    }
    this.onEvent = options.onEvent;
    this.onStatus = options.onStatus;
    this.onExtensionUi = options.onExtensionUi;
    this.onStderr = options.onStderr;

    this.child = null;
    this.pending = new Map();
    this.nextId = 1;
    this.closed = null;
    this.stopping = null;
    this.status = "stopped";
    this.lastError = null;
    this.stderrTail = [];
  }

  get running() {
    return this.child !== null && this.child.exitCode === null && this.child.signalCode === null && !this.child.killed;
  }

  #setStatus(status, extra) {
    this.status = status;
    this.onStatus({ status, error: this.lastError, ...(extra || {}) });
  }

  /**
   * 启动 pi 子进程并等它真正可用。
   * 用 get_state 探活：命令能成功返回才说明 RPC 通道已经就绪。
   */
  start() {
    if (this.stopping) return this.stopping.then(() => this.start());
    if (this.starting) return this.starting;
    if (this.running) return Promise.resolve();
    this.starting = this.#start().finally(() => { this.starting = null; });
    return this.starting;
  }

  async #start() {
    if (this.child) await this.closed;
    this.lastError = null;
    const launcher = resolvePiLauncher();
    const args = ["--mode", "rpc"];
    const env = { ...(this.env || process.env) };
    delete env.PI_GUI_PERMISSION_MODE;
    if (this.permissionMode !== "full") {
      if (launcher.shell) {
        throw new Error("受控权限需要直接启动 Pi。请安装 Pi 或将 PI_GUI_PI_BIN 指向 Pi 的 cli.js 或可执行文件。");
      }
      env.PI_GUI_PERMISSION_MODE = this.permissionMode;
      const tools = this.permissionMode === "plan" ? "read,grep,find,ls" :
        `read,grep,find,ls,write,edit,bash${IS_WIN ? ",powershell" : ""}`;
      args.push("--no-extensions", "--no-mcp", "--no-approve", "--tools", tools,
        "--extension", path.join(__dirname, "permission-gate.mjs"));
    }

    if (!launcher.shell) args.push("--extension", path.join(__dirname, "clone-branch.mjs"));

    const spawnOptions = {
      cwd: this.cwd,
      env,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    };

    let child;
    try {
      if (launcher.node && launcher.cli) {
        child = spawn(launcher.node, [launcher.cli, ...args], spawnOptions);
      } else {
        child = spawn(launcher.command, args, { ...spawnOptions, shell: launcher.shell });
      }
    } catch (err) {
      this.lastError = `无法启动 pi：${err.message}`;
      this.#setStatus("error", { launcher: launcher.source });
      throw err;
    }

    this.child = child;
    this.closed = new Promise(resolve => child.once("close", resolve));
    this.#setStatus("starting", { launcher: launcher.source });

    const splitter = new JsonlSplitter(line => this.#handleLine(line));
    child.stdout.on("data", chunk => splitter.push(chunk));
    child.stdout.on("end", () => splitter.flush());
    child.stderr.on("data", (chunk) => {
      const text = chunk.toString("utf8");
      this.stderrTail.push(text);
      if (this.stderrTail.length > 40) this.stderrTail.shift();
      this.onStderr(text);
    });

    const fail = (err) => {
      this.lastError = `pi 进程错误：${err.message}`;
      this.#rejectAll(this.lastError);
      this.#setStatus("error");
    };
    child.on("error", fail);
    child.stdin.on("error", fail);

    // close 在 stdio 收尾之后触发，且 spawn 失败没有 exit 时也一定会触发。
    child.once("close", (code, signal) => {
      const wasRunning = this.status === "ready" || this.status === "starting";
      this.child = null;
      const reason = signal ? `信号 ${signal}` : `退出码 ${code}`;
      if (wasRunning && code !== 0) {
        this.lastError = `pi 进程已退出（${reason}）`;
      }
      this.#rejectAll(this.lastError || `pi 进程已退出（${reason}）`);
      this.#setStatus("stopped", { code, signal });
    });

    // 探活：get_state 成功即代表握手完成
    try {
      const state = await this.request("get_state", {}, 20000);
      if (this.permissionMode !== "full") {
        const { commands } = await this.request("get_commands", {}, 5000);
        if (!commands?.some(({ name, source }) => name === `everyonecoding-permission-${this.permissionMode}` && source === "extension")) {
          throw new Error("未能加载权限守卫，已阻止启动");
        }
      }
      this.#setStatus("ready", { state });
    } catch (err) {
      await this.stop();
      this.lastError = `pi 启动后握手失败：${err.message}`;
      this.#setStatus("error");
      throw err;
    }
  }

  /** 优雅关闭：先关 stdin 让 pi 自行收尾，超时后再强杀。 */
  stop(graceMs = 4000) {
    if (this.stopping) return this.stopping;
    const child = this.child;
    if (!child) return Promise.resolve();
    const closed = this.closed;
    this.stopping = (async () => {
      try { child.stdin.end(); } catch { /* 管道已断 */ }
      const signal = name => {
        if (child.pid && child.exitCode === null && child.signalCode === null) {
          try { child.kill(name); } catch { /* 最终期限会报告未退出 */ }
        }
      };
      const term = setTimeout(() => signal("SIGTERM"), graceMs);
      const kill = setTimeout(() => {
        signal("SIGKILL");
        // 后代进程可能仍持有继承的管道，不能让退出工作台无限等 EOF。
        child.stdout.destroy();
        child.stderr.destroy();
      }, graceMs + 1000);
      let deadline;
      try {
        await Promise.race([closed, new Promise((_, reject) => {
          deadline = setTimeout(() => reject(new Error("等待 Pi 进程退出超时")), graceMs + 2500);
        })]);
      } finally {
        clearTimeout(term);
        clearTimeout(kill);
        clearTimeout(deadline);
        this.stopping = null;
      }
    })();
    return this.stopping;
  }

  /** 写入一条命令（不等待响应）。 */
  send(record) {
    if (!this.running) throw new Error("pi 未运行");
    const line = JSON.stringify(record) + "\n";
    if (!this.child.stdin.writable || this.stopping) throw new Error("pi 输入管道已关闭");
    this.child.stdin.write(line);
  }

  /** 发送命令并等待对应 id 的响应。 */
  request(type, payload = {}, timeoutMs = DEFAULT_TIMEOUT_MS) {
    if (!this.running) return Promise.reject(new Error("pi 未运行"));
    const id = `gui-${this.nextId++}`;
    return new Promise((resolve, reject) => {
      const timer =
        timeoutMs > 0
          ? setTimeout(() => {
              this.pending.delete(id);
              reject(new Error(`命令 ${type} 超时（${timeoutMs}ms）`));
            }, timeoutMs)
          : null;
      this.pending.set(id, { resolve, reject, timer, type });
      try {
        this.send({ ...payload, id, type });
      } catch (err) {
        this.pending.delete(id);
        if (timer) clearTimeout(timer);
        reject(err);
      }
    });
  }

  /** 回复扩展 UI 请求。 */
  respondExtensionUi(response) {
    if (!this.running) return;
    this.send({ type: "extension_ui_response", ...response });
  }

  #handleLine(line) {
    let record;
    try {
      record = JSON.parse(line);
    } catch {
      // 协议外的杂散输出（正常情况下不会出现），交给 stderr 通道展示
      this.onStderr(`[非协议输出] ${line}\n`);
      return;
    }

    if (!record || typeof record !== "object" || typeof record.type !== "string") {
      this.onStderr(`[非协议输出] ${line}\n`);
      return;
    }
    if (record.type === "response") {
      const entry = record.id ? this.pending.get(record.id) : null;
      if (!entry) return;
      this.pending.delete(record.id);
      if (entry.timer) clearTimeout(entry.timer);
      if (record.success) {
        entry.resolve(record.data === undefined ? {} : record.data);
      } else {
        entry.reject(new Error(record.error || `命令 ${entry.type} 失败`));
      }
      return;
    }

    if (record.type === "extension_ui_request") {
      this.onExtensionUi(record);
      return;
    }

    // 其余都是 session 事件，直接转发
    this.onEvent(record);
  }

  #rejectAll(message) {
    for (const [id, entry] of this.pending) {
      this.pending.delete(id);
      if (entry.timer) clearTimeout(entry.timer);
      entry.reject(new Error(message));
    }
  }
}

module.exports = { PiBridge, JsonlSplitter, resolvePiLauncher, resolveNode };
