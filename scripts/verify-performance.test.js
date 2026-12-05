"use strict";
// node --test scripts/verify-performance.test.js；不读取真实 Pi 配置或调用模型。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { JsonlSplitter, PiBridge } = require("../electron/pi-bridge");
const { listSessions, readWorkspaceTree, readWorkspaceFile } = require("../electron/sessions");

async function fixture(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "everyonecoding-regression-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}
function env(t, key, value) {
  const old = process.env[key];
  process.env[key] = value;
  t.after(() => { if (old === undefined) delete process.env[key]; else process.env[key] = old; });
}

test("协议：逐字节 UTF-8、两种换行、Unicode 分隔符、空记录和 EOF", () => {
  const lines = [];
  const splitter = new JsonlSplitter(s => lines.push(s));
  const data = Buffer.from("中文\u2028甲\u2029乙\r\n\r\n\n末行");
  for (let i = 0; i < data.length; i++) splitter.push(data.subarray(i, i + 1));
  splitter.flush(); splitter.flush();
  assert.deepEqual(lines, ["中文\u2028甲\u2029乙", "末行"]);
});

test("协议：超过 64 MiB 的整行及其尾部均不派发；下一行正常", () => {
  const lines = [];
  const splitter = new JsonlSplitter(s => lines.push(s));
  const block = Buffer.alloc(1024 * 1024, 97);
  for (let i = 0; i < 65; i++) splitter.push(block);
  splitter.push(Buffer.from("尾部\n正常\n"));
  splitter.flush();
  assert.deepEqual(lines, ["正常"]);
});

test("流式渲染：同一帧 100 个增量只解析一次，结束和取消不依赖后台帧", async () => {
  const window = { UiUtils: {} };
  let pending, paints = 0, scrolls = 0;
  window.UiUtils.el = () => ({ append() {} });
  window.UiUtils.renderMarkdown = s => { paints++; return s; };
  const source = await fs.readFile(require.resolve("../renderer/messages"), "utf8");
  require("node:vm").runInNewContext(source, { window,
    requestAnimationFrame(fn) { assert.equal(pending, undefined); pending = fn; return 1; },
    cancelAnimationFrame() { pending = undefined; },
  });
  const stream = new window.MessageRender.StreamingMessage({ append() {} }, {}, () => scrolls++);
  for (let i = 0; i < 100; i++) stream.applyDelta({ type: "text_delta", delta: "文" });
  stream.applyDelta({ type: "thinking_delta", contentIndex: 1, delta: "思考" });
  assert.equal(paints, 0);
  const frame = pending; pending = undefined; frame();
  assert.equal(stream.blocks.get(0).node.innerHTML, "文".repeat(100));
  assert.equal(stream.blocks.get(1).body.textContent, "思考");
  assert.deepEqual([paints, scrolls], [1, 1]);
  stream.applyDelta({ type: "text_delta", delta: "待绘制" });
  stream.applyDelta({ type: "text_end", content: "最终正文" });
  assert.equal(stream.blocks.get(0).node.innerHTML, "最终正文");
  assert.equal(pending, undefined);
  stream.applyDelta({ type: "thinking_delta", contentIndex: 1, delta: "结束" });
  stream.flushPaint(); assert.equal(stream.blocks.get(1).body.textContent, "思考结束");
  stream.applyDelta({ type: "text_delta", delta: "已切换会话" });
  stream.cancelPaint(); assert.equal(pending, undefined); assert.equal(paints, 2);
});

const bridgeOptions = cwd => ({ cwd, permissionMode: "full", onStatus() {}, onEvent() {}, onExtensionUi() {}, onStderr() {} });
test("桥接：启动文件不存在时拒绝握手，清除挂起请求，stop 可重复", { timeout: 5000 }, async t => {
  const dir = await fixture(t);
  env(t, "PI_GUI_PI_BIN", path.join(dir, "not-installed.exe"));
  const bridge = new PiBridge(bridgeOptions(dir));
  await assert.rejects(bridge.start(), /ENOENT/i);
  assert.equal(bridge.running, false);
  assert.equal(bridge.pending.size, 0);
  await Promise.all([bridge.stop(0), bridge.stop(0)]);
});

test("桥接：并发握手与停止、异常协议输入、断管与无超时请求回收", { timeout: 10000 }, async t => {
  const dir = await fixture(t);
  const cli = path.join(dir, "mock.js");
  await fs.writeFile(cli, `const rl = require('node:readline').createInterface({ input: process.stdin });
rl.on('line', text => { const {type,id} = JSON.parse(text); if (type === 'get_state') {
  process.stdout.write('null\\n' + JSON.stringify({type:'response',id,success:true,data:{}}) + '\\n');
} });`);
  env(t, "PI_GUI_PI_BIN", cli);
  const diagnostics = [];
  const bridge = new PiBridge({ ...bridgeOptions(dir), onStderr: s => diagnostics.push(s) });
  t.after(() => bridge.stop(50));
  const start = bridge.start();
  assert.equal(start, bridge.start());
  await start;
  assert.equal(bridge.status, "ready");
  assert.ok(diagnostics.some(s => s.includes("非协议输出")));
  const pending = assert.rejects(bridge.request("wait", {}, 0), /EPIPE/);
  bridge.child.stdin.destroy(new Error("测试 EPIPE"));
  await pending;
  assert.equal(bridge.pending.size, 0);
  const stop = bridge.stop(50);
  assert.equal(stop, bridge.stop());
  await stop;
  assert.equal(bridge.child, null);
});

async function sessionDir(t) {
  const tmp = await fixture(t);
  env(t, "PI_CODING_AGENT_DIR", tmp);
  const dir = path.join(tmp, "sessions", "group");
  await fs.mkdir(dir, { recursive: true });
  return dir;
}
const message = text => JSON.stringify({ type: "message", message: { role: "user", content: text } });
test("摘要：跨块多字节、无换行末条、坏行和 2 MiB 半条截断", async t => {
  const dir = await sessionDir(t);
  const header = JSON.stringify({ type: "session", id: "中文" });
  const prefix = header + "\nnull\n损坏\n";
  const pad = 32767 - Buffer.byteLength(prefix + message("").split('""')[0] + '"');
  await fs.writeFile(path.join(dir, "u.jsonl"), prefix + " ".repeat(pad) + message("跨片中文"));
  await fs.writeFile(path.join(dir, "cut.jsonl"), header + "\n" + message("x".repeat(2 * 1024 * 1024)));
  const { sessions } = await listSessions(null);
  const u = sessions.find(s => s.path.endsWith("u.jsonl"));
  assert.equal(u.id, "中文"); assert.equal(u.preview, "跨片中文"); assert.equal(u.messageCount, 1);
  assert.equal(sessions.find(s => s.path.endsWith("cut.jsonl")).messageCount, 0);
});

test("摘要：200 行早停只读一块、只开一个句柄，读取异常也关闭", async t => {
  const dir = await sessionDir(t);
  await fs.writeFile(path.join(dir, "a.jsonl"), (message("样例") + "\n").repeat(200) + "x".repeat(2 * 1024 * 1024));
  const open = fs.open;
  let opens = 0, closes = 0, bytes = 0, fail = false;
  t.mock.method(fs, "open", async (...args) => {
    const file = await open(...args); opens++;
    return { stat: () => file.stat(), close: () => { closes++; return file.close(); },
      read: async (...a) => { if (fail) throw new Error("测试读失败"); const r = await file.read(...a); bytes += r.bytesRead; return r; } };
  });
  assert.equal((await listSessions(null)).sessions[0].messageCount, 200);
  assert.deepEqual([opens, closes, bytes], [1, 1, 32768]);
  fail = true;
  assert.equal((await listSessions(null)).sessions[0].error, "测试读失败");
  assert.equal(closes, 2);
});

test("树：元数据并发上限、排序、大小、文件消失和截断", async t => {
  const dir = await fixture(t);
  for (let i = 0; i < 24; i++) await fs.writeFile(path.join(dir, `${i}.txt`), "内容");
  await fs.mkdir(path.join(dir, "node_modules")); await fs.mkdir(path.join(dir, "child"));
  let active = 0, peak = 0;
  const stat = fs.stat;
  t.mock.method(fs, "stat", async file => {
    active++; peak = Math.max(peak, active);
    try { await new Promise(setImmediate); if (file.endsWith(path.sep + "0.txt")) throw new Error("已移走"); return await stat(file); }
    finally { active--; }
  });
  const tree = await readWorkspaceTree(dir);
  assert.equal(tree.count, 25); assert.equal(tree.truncated, false); assert.equal(tree.children[0].name, "child");
  assert.equal(peak, 8); assert.equal(tree.children.find(n => n.name === "0.txt").size, 0);
  assert.equal(tree.children.find(n => n.name === "1.txt").size, 6);
  const limited = await readWorkspaceTree(dir, { maxEntries: 3 });
  assert.equal(limited.count, 3); assert.equal(limited.truncated, true);
});

test("预览：普通文件、2 MiB 边界、目录、不存在的文件及链接范围", async t => {
  const dir = await fixture(t);
  const root = path.join(dir, "work"), other = path.join(dir, "work-copy");
  await fs.mkdir(root); await fs.mkdir(other);
  await fs.writeFile(path.join(other, "data"), "fixture");
  await fs.writeFile(path.join(root, "file"), "中文");
  assert.deepEqual(await readWorkspaceFile(root, "file"), { ok: true, size: 6, content: "中文" });
  assert.equal((await readWorkspaceFile(root, "missing")).ok, false);
  assert.equal((await readWorkspaceFile(root, ".")).ok, false);
  assert.equal((await readWorkspaceFile(root, path.join(other, "data"))).ok, false);
  await fs.symlink(other, path.join(root, "linked"), process.platform === "win32" ? "junction" : "dir");
  assert.equal((await readWorkspaceFile(root, path.join("linked", "data"))).ok, false);
  const large = path.join(root, "large");
  await fs.writeFile(large, Buffer.alloc(2 * 1024 * 1024));
  assert.equal((await readWorkspaceFile(root, "large")).size, 2 * 1024 * 1024);
  await fs.appendFile(large, "x");
  assert.equal((await readWorkspaceFile(root, "large")).ok, false);
});
