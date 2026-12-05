"use strict";

// 使用项目的 Electron 可执行文件；只连接本地模型桩，不使用用户配置。
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { app, BrowserWindow, dialog, nativeImage } = require("electron");

const root = fs.mkdtempSync(path.join(os.tmpdir(), "weft-permissions-"));
const workspace = path.join(root, "project-one");
const other = path.join(root, "project-two");
const userData = path.join(root, "gui");
const agentDir = path.join(root, "agent");
const sessionDir = path.join(root, "sessions");
for (const dir of [workspace, other, userData, agentDir, sessionDir]) fs.mkdirSync(dir);
app.setPath("userData", userData);
process.env.PI_CODING_AGENT_DIR = agentDir;
// 使用隔离 agentDir 下的标准会话分组，确保工作台能列出测试分支。
delete process.env.PI_CODING_AGENT_SESSION_DIR;
process.env.PI_OFFLINE = "1";
process.chdir(workspace);

const marker = path.join(workspace, "permission-marker.txt");
const command = "printf executed > permission-marker.txt";
const report = path.join(root, "result.txt");
let confirmations = 0;
let confirmFull = false;
let window;
let lastExposedTools;
let sequence = 0;
let finishCloneReply;
const model = http.createServer(async (req, res) => {
  try {
    let body = "";
    for await (const part of req) body += part;
    const data = JSON.parse(body);
    lastExposedTools = (data.tools || []).map(({ function: tool }) => tool.name);
    const last = data.messages.at(-1);
    const text = typeof last.content === "string" ? last.content : last.content?.find?.(({ type }) => type === "text")?.text;
    const write = last.role === "user" && text?.startsWith("写入测试：");
    const id = `weft-test-${++sequence}`;
    const delta = write ? { role: "assistant", tool_calls: [{
      index: 0, id: `call-${sequence}`, type: "function", function: {
        name: "write", arguments: JSON.stringify({ path: text.slice(5), content: "approved" }),
      },
    }] } : { role: "assistant", content: "本地测试响应完成" };
    const chunk = { id, object: "chat.completion.chunk", created: 1, model: "weft-test" };
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    res.write(`data: ${JSON.stringify({ ...chunk, choices: [{ index: 0, delta, finish_reason: null }] })}\n\n`);
    if (text === "克隆测试：保持生成") {
      await new Promise(resolve => { finishCloneReply = resolve; });
      res.write(`data: ${JSON.stringify({ ...chunk, choices: [{ index: 0, delta: { content: "，原会话继续输出" }, finish_reason: null }] })}\n\n`);
    }
    res.write(`data: ${JSON.stringify({ ...chunk, choices: [{ index: 0, delta: {}, finish_reason: write ? "tool_calls" : "stop" }] })}\n\n`);
    if (text === "缓存测试：未命中" || text === "缓存测试：有命中") {
      const hit = text === "缓存测试：有命中";
      const usage = {
        prompt_tokens: hit ? 200 : 100,
        completion_tokens: 50,
        total_tokens: hit ? 250 : 150,
        prompt_tokens_details: { cached_tokens: hit ? 120 : 0, cache_write_tokens: hit ? 30 : 0 },
      };
      res.write(`data: ${JSON.stringify({ ...chunk, choices: [], usage })}\n\n`);
    }
    res.end("data: [DONE]\n\n");
  } catch {
    res.writeHead(500).end();
  }
});

async function startLocalModel() {
  await new Promise((resolve, reject) => {
    model.once("error", reject);
    model.listen(0, "127.0.0.1", resolve);
  });
  process.env.NO_PROXY = [process.env.NO_PROXY, "127.0.0.1"].filter(Boolean).join(",");
  fs.writeFileSync(path.join(agentDir, "settings.json"), JSON.stringify({ defaultProvider: "weft-local", defaultModel: "weft-test" }));
  fs.writeFileSync(path.join(agentDir, "models.json"), JSON.stringify({ providers: { "weft-local": {
    baseUrl: `http://127.0.0.1:${model.address().port}/v1`, api: "openai-completions", apiKey: "test-only",
    models: [{ id: "weft-test", input: ["text", "image"] }],
  } } }));
}

dialog.showMessageBox = async (_window, options) => {
  assert.equal(options.title, "完全允许");
  assert.equal(options.defaultId, 0);
  assert.equal(options.cancelId, 0);
  confirmations++;
  return { response: Number(confirmFull) };
};

const evaluate = (code) => window.webContents.executeJavaScript(code);
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitFor(code, description) {
  const deadline = Date.now() + 25000;
  while (Date.now() < deadline) {
    if (await evaluate(code)) return;
    await pause(50);
  }
  throw new Error(`超时：${description}`);
}

async function verifyModelHook() {
  const { default: gate } = await import("../electron/permission-gate.mjs");
  const load = (mode) => {
    const previous = process.env.PI_GUI_PERMISSION_MODE;
    const events = new Map();
    process.env.PI_GUI_PERMISSION_MODE = mode;
    try {
      gate({ on: (name, handler) => events.set(name, handler), registerCommand() {} });
    } finally {
      if (previous === undefined) delete process.env.PI_GUI_PERMISSION_MODE;
      else process.env.PI_GUI_PERMISSION_MODE = previous;
    }
    return events.get("tool_call");
  };
  const plan = load("plan");
  for (const toolName of ["read", "find", "grep", "ls"]) assert.equal(await plan({ toolName }, {}), undefined);
  for (const toolName of ["write", "edit", "bash", "powershell", "mcp__example"]) {
    assert.equal((await plan({ toolName }, {})).block, true);
  }
  const ask = load("ask");
  let prompts = 0;
  let approved = false;
  const event = { toolName: "write", input: { path: "file.txt", content: "example" } };
  const ctx = { hasUI: true, ui: { confirm: async (title, message) => {
    prompts++;
    assert.match(title, /批准/);
    assert.match(message, /file\.txt/);
    assert.match(message, /example/);
    return approved;
  } } };
  assert.equal(await ask({ toolName: "read" }, ctx), undefined);
  assert.equal(prompts, 0);
  assert.equal((await ask(event, ctx)).block, true);
  approved = true;
  assert.equal(await ask(event, ctx), undefined);
  assert.equal(await ask(event, ctx), undefined);
  assert.equal(prompts, 3, "批准不能复用");
  assert.equal((await ask(event, { hasUI: false })).block, true);
  const controller = new AbortController();
  assert.equal((await ask(event, { hasUI: true, signal: controller.signal, ui: { confirm: async () => {
    controller.abort();
    return true;
  } } })).block, true);
}

async function verifyAttachments(rpc, active) {
  const file = path.join(workspace, "附件 测试.custom-format");
  const extensionless = path.join(workspace, "LICENSE");
  fs.writeFileSync(file, Buffer.from([0, 1, 2, 255]));
  fs.writeFileSync(extensionless, "extensionless attachment");
  assert.equal(await evaluate(`document.querySelector('#attachmentInput').hasAttribute('accept')`), false);
  const debuggerClient = window.webContents.debugger;
  debuggerClient.attach();
  try {
    const { root: documentNode } = await debuggerClient.sendCommand("DOM.getDocument");
    const { nodeId } = await debuggerClient.sendCommand("DOM.querySelector", { nodeId: documentNode.nodeId, selector: "#attachmentInput" });
    await debuggerClient.sendCommand("DOM.setFileInputFiles", { nodeId, files: [file, extensionless] });
  } finally {
    debuggerClient.detach();
  }
  await waitFor(`document.querySelectorAll('#attachmentList .attachment').length === 2`, "添加任意格式与无扩展名文件");
  assert.deepEqual(await evaluate(`Array.from(document.querySelectorAll('#attachmentList .attachment-name'), node => node.textContent)`), [path.basename(file), "LICENSE"]);
  await evaluate(`document.querySelector('#attachmentList .attachment:last-child button').click()`);
  const png = nativeImage.createFromBitmap(Buffer.from([0, 0, 255, 255]), { width: 1, height: 1 }).toPNG().toString("base64");
  await evaluate(`{
    const transfer = new DataTransfer();
    const bytes = Uint8Array.from(atob(${JSON.stringify(png)}), char => char.charCodeAt(0));
    transfer.items.add(new File([bytes], 'clipboard.png', { type: 'image/png' }));
    document.querySelector('#promptInput').dispatchEvent(new ClipboardEvent('paste', { clipboardData: transfer, cancelable: true }));
  }`);
  await waitFor(`document.querySelector('#attachmentList img')?.naturalWidth === 1`, "粘贴图片并显示缩略图");
  const requestsBefore = sequence;
  await evaluate(`document.querySelector('#sendButton').click()`);
  await waitFor(`document.querySelector('#messageList').textContent.includes('本地测试响应完成') && (${active})`, "纯附件消息完成");
  assert.ok(sequence > requestsBefore);
  assert.equal(await evaluate(`document.querySelector('#attachmentList').children.length`), 0);
  const message = (await rpc("get_messages")).data.messages.filter(({ role }) => role === "user").at(-1);
  const text = message.content.find(({ type }) => type === "text").text;
  const fileReference = JSON.parse(text.split("\n")[1].slice(2));
  assert.deepEqual(fileReference, { name: path.basename(file), path: file });
  assert.equal(message.content.find(({ type }) => type === "image").data, png);
}

async function verifyTreeBurst() {
  const sessions = require("../electron/sessions");
  const read = sessions.readWorkspaceTree;
  let release;
  const firstScan = new Promise(resolve => { release = resolve; });
  let calls = 0, active = 0, peak = 0;
  sessions.readWorkspaceTree = async (...args) => {
    const id = ++calls;
    peak = Math.max(peak, ++active);
    try {
      if (id === 1) await firstScan;
      const data = await read(...args);
      const name = `tree-burst-${id}`;
      return { ...data, children: [{ type: "file", path: name, name, size: 0 }] };
    } finally { active--; }
  };
  try {
    await evaluate(`for (let n = 0; n < 20; n++) document.querySelector('#refreshTreeButton').click()`);
    release();
    await waitFor(`document.querySelector('#fileTree').textContent.includes('tree-burst-2')`, "变化发生在扫描期间时补扫");
    assert.deepEqual([calls, peak], [2, 1], "20 次刷新应合并为互不重叠的两次扫描");
  } finally { release(); sessions.readWorkspaceTree = read; }
}

async function verifyWorkbench() {
  // ready 早于异步的上次项目恢复与托盘初始化，不等于窗口已经创建。
  const deadline = Date.now() + 15000;
  while (!(window = BrowserWindow.getAllWindows()[0]) && Date.now() < deadline) await pause(30);
  assert.ok(window, "工作台窗口应在启动后创建");
  if (window.webContents.isLoading()) await new Promise((resolve) => window.webContents.once("did-finish-load", resolve));
  const active = (mode) => `document.querySelector('#permissionMode').value === '${mode}' && !document.querySelector('#permissionMode').disabled`;
  const open = `document.querySelector('#permissionDialog').open`;
  const runCommand = () => evaluate(`{
    document.querySelector('#promptInput').value = ${JSON.stringify(command)};
    document.querySelector('#availableCommandsButton').click();
    document.querySelector('#bashButton').click();
  }`);
  const rpc = (type, payload = {}) => evaluate(`piGui.request(${JSON.stringify(type)}, ${JSON.stringify(payload)})`);
  const choose = (mode) => evaluate(`{
    const select = document.querySelector('#permissionMode');
    select.value = '${mode}';
    select.dispatchEvent(new Event('change'));
  }`);

  await waitFor(active("ask"), "默认审批模式");
  await verifyTreeBurst();
  const cacheRateIs = (value) => `document.querySelector('#cacheHitRate').textContent === ${JSON.stringify(value)}`;
  assert.equal(await evaluate(cacheRateIs("—")), true, "空会话不可显示为 0% 命中");
  for (const [message, rate] of [["缓存测试：未命中", "0.0%"], ["缓存测试：有命中", "40.0%"]]) {
    assert.equal((await rpc("prompt", { message })).ok, true);
    await waitFor(`${cacheRateIs(rate)} && (${active("ask")})`, `会话缓存命中率 ${rate}`);
  }
  assert.equal(await evaluate(`document.querySelector('#cacheHitDetail').textContent`), "命中 120 / 输入 300 token");
  const cacheSession = (await rpc("get_state")).data;
  await evaluate(`document.querySelector('#newSessionButton').click()`);
  await waitFor(cacheRateIs("—"), "新建会话清除上一会话命中率");
  assert.notEqual((await rpc("get_state")).data.sessionId, cacheSession.sessionId);

  const original = (await rpc("get_state")).data;
  const history = () => evaluate(`piGui.listSessions(${JSON.stringify(workspace)}).then(r => r.sessions)`);
  assert.equal((await rpc("prompt", { message: "克隆测试：保持生成" })).ok, true);
  await waitFor(`document.querySelector('#runStateText').textContent === '运行中' && document.querySelector('#messageList').textContent.includes('本地测试响应完成')`, "收到流式回复前半段");
  try {
    assert.equal((await rpc("prompt", { message: "克隆测试：队列续问", streamingBehavior: "followUp" })).data.disposition, "queued");
    await evaluate(`document.querySelector('#cloneButton').click(); document.querySelector('#cloneButton').click()`);
    await waitFor(`document.querySelectorAll('#sessionList .list-item').length === 3`, "运行中克隆单个分支副本");
    const current = (await rpc("get_state")).data;
    assert.equal(current.sessionId, original.sessionId, "克隆不能替换活动会话");
    assert.equal(current.isStreaming, true, "克隆不能中止流式输出");
    assert.equal(current.pendingMessageCount, 1, "克隆不能清空待处理消息");
  } finally { finishCloneReply?.(); }
  await waitFor(`document.querySelector('#messageList').textContent.includes('原会话继续输出') && document.querySelector('#messageList').textContent.includes('克隆测试：队列续问') && (${active("ask")})`, "原会话收到完整回复并处理队列续问");
  const [branch] = (await history()).filter(s => s.id !== original.sessionId && s.id !== cacheSession.sessionId);
  const records = fs.readFileSync(branch.path, "utf8").trim().split("\n").map(line => JSON.parse(line));
  assert.equal(records[0].parentSession, original.sessionFile);
  assert.ok(records.some(e => JSON.stringify(e.message || {}).includes("克隆测试：保持生成")));
  assert.ok(!records.some(e => JSON.stringify(e.message || {}).includes("原会话继续输出")));
  await evaluate(`document.querySelector('#promptInput').value = '/clone'; document.querySelector('#sendButton').click()`);
  await waitFor(`document.querySelectorAll('#sessionList .list-item').length === 4`, "空闲时通过 /clone 创建副本");
  assert.equal((await rpc("get_state")).data.sessionId, original.sessionId);
  assert.equal((await rpc("switch_session", { sessionPath: branch.path })).ok, true);
  assert.equal((await rpc("get_state")).data.sessionId, branch.id, "副本可独立打开");
  await evaluate(`document.querySelector('#newSessionButton').click()`);
  await waitFor(`!document.querySelector('#messageList').textContent.includes('原会话继续输出') && !!document.querySelector('#messageList .welcome')`, "清除上一用例的对话界面");

  const commandsOpen = `!document.querySelector('#availableCommands').hidden`;
  const toggleCommands = () => evaluate(`document.querySelector('#availableCommandsButton').click()`);
  assert.equal(await evaluate(commandsOpen), false, "命令面板默认折叠");
  await toggleCommands();
  assert.equal(await evaluate(commandsOpen), true);
  assert.equal(await evaluate(`document.querySelector('#availableCommandsButton').getAttribute('aria-expanded')`), "true");
  await evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  assert.equal(await evaluate(commandsOpen), false, "Esc 收起命令面板");
  await toggleCommands();
  await evaluate(`Array.from(document.querySelectorAll('#availableCommandList button')).find(button => button.firstElementChild.textContent === '/settings').click()`);
  assert.equal(await evaluate(`document.querySelector('#promptInput').value`), "/settings ");
  assert.equal(await evaluate(commandsOpen), false, "选择命令后收起");
  await evaluate(`document.querySelector('#sendButton').click()`);
  await waitFor(`document.querySelector('#modalLayer .modal-title')?.textContent === 'Pi 设置与命令'`, "发送所选命令后打开设置");
  await evaluate(`document.querySelector('#modalLayer .modal-foot button').click()`);
  await runCommand();
  await waitFor(open, "直接命令弹出审批");
  assert.equal(fs.existsSync(marker), false, "等待审批时不能执行命令");
  assert.match(await evaluate(`document.querySelector('#permissionDetails').textContent`), /printf executed/);
  assert.equal((await evaluate(`piGui.setPermission('plan')`)).ok, false, "审批中不可切换");
  await evaluate(`document.querySelector('#permissionDialog button[value=deny]').click()`);
  await waitFor(active("ask"), "拒绝后恢复空闲");
  assert.equal(fs.existsSync(marker), false, "拒绝后不能执行命令");
  await runCommand();
  await waitFor(open, "重试须再次审批");
  await evaluate(`document.querySelector('#permissionDialog button[value=allow]').click()`);
  await waitFor(active("ask"), "批准后执行完成");
  assert.equal(fs.readFileSync(marker, "utf8"), "executed");

  assert.equal((await rpc("get_state")).data.model?.id, "weft-test");
  await verifyAttachments(rpc, active("ask"));
  const askModel = async (file, choice) => {
    const target = path.join(workspace, file);
    const prompt = `写入测试：${file}`;
    assert.equal((await rpc("prompt", { message: prompt })).ok, true);
    await waitFor(open, "模型写入弹出审批");
    assert.equal(fs.existsSync(target), false);
    assert.match(await evaluate(`document.querySelector('#permissionDetails').textContent`), /write/);
    await evaluate(`document.querySelector('#permissionDialog button[value=${choice}]').click()`);
    await waitFor(active("ask"), "模型完成本轮");
    if (choice === "allow") assert.equal(fs.readFileSync(target, "utf8"), "approved");
    else assert.equal(fs.existsSync(target), false);
  };
  await askModel("denied-model-marker.txt", "deny");
  await askModel("approved-model-marker.txt", "allow");

  const sessionPath = path.join(sessionDir, "fixture.jsonl");
  const timestamp = new Date().toISOString();
  const fixture = [
    { type: "session", version: 3, id: "weft-permission-fixture", cwd: workspace, timestamp },
    { type: "message", id: "user-fixture", parentId: null, timestamp,
      message: { role: "user", content: [{ type: "text", text: "切换权限后仍应看到这条历史消息" }], timestamp: Date.now() } },
  ];
  fs.writeFileSync(sessionPath, fixture.map((line) => JSON.stringify(line)).join("\n") + "\n");
  assert.equal((await rpc("switch_session", { sessionPath })).ok, true);
  await choose("plan");
  await waitFor(active("plan"), "切换到计划");
  await toggleCommands();
  assert.equal(await evaluate(commandsOpen), true, "计划模式仍可选择斜杠命令");
  assert.equal(await evaluate(`document.querySelector('#bashButton').disabled`), true);
  await toggleCommands();
  assert.equal((await rpc("bash", { command })).ok, false);
  assert.equal((await evaluate(`piGui.send({ type: 'bash', command: ${JSON.stringify(command)} })`)).ok, false);
  assert.equal((await rpc("get_state", { type: "bash", command })).data.sessionId, "weft-permission-fixture");
  await waitFor(`document.querySelector('#messageList').textContent.includes('切换权限后仍应看到这条历史消息')`, "历史聊天恢复");
  assert.equal((await rpc("get_commands")).data.commands.some(({ name }) => name.startsWith("everyonecoding-permission-")), false);
  const requestsBeforePlan = sequence;
  assert.equal((await rpc("prompt", { message: "只规划，不执行" })).ok, true);
  await waitFor(`document.querySelector('#messageList').textContent.includes('本地测试响应完成') && (${active("plan")})`, "计划模式模型响应");
  assert.ok(sequence > requestsBeforePlan);
  assert.deepEqual([...lastExposedTools].sort(), ["find", "grep", "ls", "read"]);

  await choose("full");
  await waitFor(active("plan"), "取消提权保留旧模式");
  assert.equal(confirmations, 1);
  confirmFull = true;
  await choose("full");
  await waitFor(active("full"), "确认完全允许");
  assert.equal(confirmations, 2);
  const full = await rpc("bash", { command: "printf full > permission-marker.txt" });
  assert.equal(full.data?.exitCode, 0, JSON.stringify(full));
  assert.equal(fs.readFileSync(marker, "utf8"), "full");
  assert.equal(await evaluate(open), false);
  assert.equal((await evaluate(`piGui.start(${JSON.stringify(other)})`)).ok, true);
  await waitFor(active("ask"), "切换项目恢复默认审批");
}

startLocalModel().then(() => {
  const proxySettings = require("../electron/proxy-settings");
  const buildEnvironment = proxySettings.piProxyEnvironment;
  proxySettings.piProxyEnvironment = mode => buildEnvironment(mode, process.env, () => null);
  require("../electron/main");
  return app.whenReady();
}).then(async () => {
  try {
    await verifyModelHook();
    await verifyWorkbench();
    fs.writeFileSync(report, "验证通过：真实工具审批、直接命令拦截、会话恢复、完全允许和项目隔离\n");
    console.log(`权限验证通过：${report}`);
  } catch (error) {
    fs.writeFileSync(report, error.stack);
    console.error(error);
    process.exitCode = 1;
  } finally {
    if (window) await evaluate("piGui.stop()").catch(() => {});
    model.close();
    app.exit(process.exitCode || 0);
  }
}).catch((error) => {
  fs.writeFileSync(report, error.stack);
  console.error(error);
  app.exit(1);
});
