"use strict";

/**
 * 界面自动化验证：启动真实窗口、连真实 pi、发真实 prompt，
 * 在关键节点截图后退出。用于确认渲染层和桥接层确实联通。
 *
 * 用法：
 *   npx electron scripts/verify-ui.js <输出目录> [cwd]
 *
 * 截图靠 webContents.capturePage()，不需要屏幕可见，
 * 但应用必须能创建窗口（Windows 上没问题）。
 */

const { app, BrowserWindow } = require("electron");
const path = require("node:path");
const fs = require("node:fs");

const outDir = process.argv[2] || path.join(process.cwd(), "verify-out");
const cwd = process.argv[3] || process.cwd();

fs.mkdirSync(outDir, { recursive: true });

// 复用正式主进程的 IPC 注册与窗口配置
const mainPath = path.join(__dirname, "..", "electron", "main.js");

let mainWindow = null;
const logs = [];

function log(message) {
  const line = `[${new Date().toLocaleTimeString("zh-CN")}] ${message}`;
  logs.push(line);
  console.log(line);
}

async function capture(name) {
  const image = await mainWindow.webContents.capturePage();
  const file = path.join(outDir, `${name}.png`);
  fs.writeFileSync(file, image.toPNG());
  log(`截图 -> ${file}`);
  return file;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** 在渲染进程里执行一段脚本并取回结果。 */
async function evaluate(code) {
  return mainWindow.webContents.executeJavaScript(code, true);
}

/** 等到渲染进程里的条件成立。 */
async function waitFor(description, predicateCode, timeoutMs = 60000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const ok = await evaluate(predicateCode).catch(() => false);
    if (ok) {
      log(`条件成立：${description}`);
      return true;
    }
    await sleep(400);
  }
  log(`条件超时：${description}`);
  return false;
}

app.whenReady().then(async () => {
  // 让正式主进程注册 IPC 并创建窗口
  process.argv = process.argv.filter((arg) => !arg.includes("verify-ui.js"));
  require(mainPath);

  await sleep(1500);
  mainWindow = BrowserWindow.getAllWindows()[0];
  if (!mainWindow) {
    log("没有找到窗口");
    app.exit(1);
    return;
  }
  log(`窗口已创建 ${mainWindow.getSize().join("x")}`);

  // 收集渲染进程的报错
  mainWindow.webContents.on("console-message", (_event, level, message) => {
    if (level >= 2) log(`[渲染进程] ${message}`);
  });
  mainWindow.webContents.on("render-process-gone", (_event, details) => {
    log(`[渲染进程崩溃] ${JSON.stringify(details)}`);
  });

  try {
    // 1. 等 pi 连上
    const connected = await waitFor(
      "pi 已连接",
      `document.getElementById('connectionDot').classList.contains('ok')`,
      90000,
    );
    if (!connected) {
      const text = await evaluate(`document.getElementById('connectionText').textContent`);
      log(`连接失败，状态栏显示：${text}`);
      await capture("01-connect-failed");
      throw new Error("pi 未连接");
    }

    await sleep(1500);
    await capture("01-ready");

    // 2. 检查初始状态面板
    const snapshot = await evaluate(`({
      model: document.getElementById('modelSelect').value,
      modelCount: document.getElementById('modelSelect').options.length,
      thinking: document.getElementById('thinkingSelect').value,
      thinkingCount: document.getElementById('thinkingSelect').options.length,
      contextPercent: document.getElementById('contextPercent').textContent,
      toolTags: document.getElementById('toolTags').children.length,
      availableCommands: document.getElementById('availableCommandList').querySelectorAll('button').length,
      sessionCount: document.getElementById('sessionList').children.length,
      treeNodes: document.getElementById('fileTree').querySelectorAll('.tree-node').length,
      welcome: !!document.querySelector('.welcome'),
    })`);
    log(`初始状态：${JSON.stringify(snapshot)}`);

    // 3. 发一条会触发工具调用的 prompt
    const prompt = "用 bash 工具执行 `echo verify-ui-ok`，然后用一句话说明结果。";
    await evaluate(`
      (() => {
        const input = document.getElementById('promptInput');
        input.value = ${JSON.stringify(prompt)};
        input.dispatchEvent(new Event('input'));
        document.getElementById('sendButton').click();
      })()
    `);
    log("已发送 prompt");

    const approval = await waitFor("模型命令请求审批", `document.getElementById('permissionDialog').open`);
    if (!approval) throw new Error("bash 工具没有进入审批流程");
    await evaluate(`document.querySelector('#permissionDialog button[value=allow]').click()`);

    // 4. 等工具卡片出现
    const toolSeen = await waitFor(
      "工具卡片出现",
      `document.querySelectorAll('.tool-card').length > 0`,
      60000,
    );
    if (toolSeen) {
      await sleep(600);
      await capture("02-tool-running");
    }

    // 5. 等运行结束
    const settled = await waitFor(
      "运行结束",
      `document.getElementById('runStateText').textContent === '空闲'`,
      120000,
    );
    await sleep(1200);
    await capture("03-settled");

    // 6. 打开分叉树
    await evaluate(`document.getElementById('treeButton').click()`);
    await waitFor(
      "分叉树渲染",
      `document.querySelectorAll('.fork-row').length > 0`,
      20000,
    );
    await sleep(500);
    await capture("04-fork-tree");

    // 7. 收集最终 DOM 状态
    const finalState = await evaluate(`({
      messages: document.querySelectorAll('.msg').length,
      toolCards: document.querySelectorAll('.tool-card').length,
      toolOk: document.querySelectorAll('.tool-card.ok').length,
      assistantText: [...document.querySelectorAll('.msg-assistant .msg-body')].map(n => n.textContent.trim()).join(' | ').slice(0, 300),
      contextPercent: document.getElementById('contextPercent').textContent,
      cost: document.getElementById('costValue').textContent,
      toolCalls: document.getElementById('toolCallValue').textContent,
      forkRows: document.querySelectorAll('.fork-row').length,
      stderrLength: document.getElementById('stderrLog').textContent.length,
    })`);
    log(`最终状态：${JSON.stringify(finalState, null, 2)}`);

    log(settled ? "验证通过" : "运行未在限时内结束");
  } catch (err) {
    log(`验证出错：${err.message}`);
    await capture("99-error").catch(() => {});
    process.exitCode = 1;
  } finally {
    fs.writeFileSync(path.join(outDir, "verify.log"), logs.join("\n") + "\n", "utf8");
    await sleep(300);
    app.exit(process.exitCode || 0);
  }
});

app.on("window-all-closed", () => app.exit(process.exitCode || 0));
