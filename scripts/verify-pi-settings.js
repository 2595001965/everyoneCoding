"use strict";
const { app, BrowserWindow } = require("electron");
const assert = require("node:assert/strict");
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
require("../electron/main");
app.whenReady().then(async () => {
  async function until(fn) { const end = Date.now()+60000; do { const result = await fn(); if(result) return result; await wait(150); } while(Date.now()<end); throw Error("等待界面状态超时"); }
  try {
    const win = await until(() => BrowserWindow.getAllWindows()[0]);
    const run = code => win.webContents.executeJavaScript(code);
    await until(() => run('document.querySelector("#connectionDot.ok") && document.querySelector("#modelSelect option") !== null'));
    await run('document.querySelector("#piSettings").click()');
    assert.match(await run('document.querySelector("#modalLayer").textContent'), /原生 Pi/);
    await run('document.querySelector("#modalLayer .modal-foot button").click()');
    const send = text => run(`document.querySelector("#promptInput").value=${JSON.stringify(text)}; document.querySelector("#sendButton").click()`);
    await until(() => run('!document.querySelector("#permissionMode").disabled'));
    await send("/model");
    await until(() => run('!!document.querySelector("#modalLayer select option")'));
    await run('document.querySelector("#modalLayer .primary-button").click()');
    await until(() => run('document.body.innerText.includes("已切换到")'));
    const session = () => run('piGui.request("get_state").then(r => r.data.sessionId)');
    const old = await session();
    await send("/clear");
    await until(async () => (await session()) !== old);
    const fs = require("node:fs"), path = require("node:path");
    const config = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "pi-settings-"));
    const launches = [], cp = require("node:child_process"), spawn = cp.spawn;
    cp.spawn = function(file, args, opts) {
      if (!/[\\/](notepad|conhost)\.exe$/i.test(file)) return spawn.call(this, file, args, opts);
      launches.push({file:path.basename(file), args});
      const proc = new (require("node:events").EventEmitter)(); proc.unref = () => {};
      process.nextTick(() => proc.emit("spawn")); return proc;
    };
    const { dialog } = require("electron");
    const confirm = dialog.showMessageBox;
    dialog.showMessageBox = (...args) => args.at(-1).title === "完全允许" ? Promise.resolve({ response: 1 }) : confirm.apply(dialog, args);
    const previous = process.env.PI_CODING_AGENT_DIR;
    try {
      for (const mode of ["ask", "plan", "full"]) {
        const result = await run(`piGui.setPermission(${JSON.stringify(mode)})`);
        assert.equal(result.ok, true, result.error);
        process.env.PI_CODING_AGENT_DIR = config;
        try {
          await run('document.querySelector("#piSettings").click()');
          for (const label of ["编辑 models.json", "登录 Provider /login", "打开原生 Pi · 全部命令"]) {
            const count = launches.length;
            await run(`Array.from(document.querySelectorAll("#modalLayer button")).find(b => b.textContent === ${JSON.stringify(label)}).click()`);
            if (label.includes("/login")) {
              if (mode === "plan") {
                await run(`document.querySelector('#modalLayer input[type=checkbox]').click(); document.querySelector('#modalLayer select').value='deepseek'`);
                assert.ok(await run(`document.querySelector('#modalLayer input[type=password]').offsetWidth > 0`));
                await run(`document.querySelector('#modalLayer input[type=password]').value='demo-test-only'`);
              } else await run(`document.querySelector('#modalLayer select').value='openai-codex'`);
              await run(`document.querySelector('#modalLayer .primary-button').click()`);
              await until(() => run('document.querySelector("#modalLayer").hidden'));
              if (mode === "plan") {
                assert.equal(launches.length, count);
                assert.deepEqual(JSON.parse(fs.readFileSync(path.join(config,"auth.json"))).deepseek, {type:"api_key", key:"demo-test-only"});
              } else assert.deepEqual(launches.at(-1).args.slice(-3), ["auth", "login", "openai-codex"]);
              await run('document.querySelector("#piSettings").click()');
            }
            if (mode !== "plan" || !label.includes("/login")) await until(() => launches.length > count);
          }
          const expected = mode === "plan" ? ["notepad.exe", "conhost.exe"] : ["notepad.exe", "conhost.exe", "conhost.exe"];
          assert.deepEqual(launches.slice(-expected.length).map(item => item.file), expected);
          assert.equal((await run('piGui.status()')).permissionMode, mode);
          await run('document.querySelector("#modalLayer .modal-foot button").click()');
        } finally { if (previous == null) delete process.env.PI_CODING_AGENT_DIR; else process.env.PI_CODING_AGENT_DIR = previous; }
      }
      assert.deepEqual(JSON.parse(fs.readFileSync(path.join(config, "models.json"))), {providers:{}});
    } finally { cp.spawn = spawn; dialog.showMessageBox = confirm; }
    console.log("通过：模型切换、上下文清空；三种模式下 Provider 编辑、登录和原生终端入口均发起启动，且未改变当前权限。");
    app.exit(0);
  } catch(e) { console.error(e); app.exit(1); }
});
