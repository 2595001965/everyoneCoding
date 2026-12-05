"use strict";
(() => {
  const el = id => document.getElementById("git" + id);
  const dialog = el("Dialog"), list = el("Files"), notice = el("Notice"), diff = el("Diff"), commit = el("Commit"), message = el("Message");
  let cwd, root, busy = false, stagedCount = 0;
  async function call(action, args = {}) {
    const r = await window.piGui.gitPanel(action, cwd, { ...args, root });
    if (!r.ok) throw Error(r.error);
    return r;
  }
  async function perform(fn) {
    if (busy) return;
    busy = true; notice.textContent = "处理中…";
    try { notice.textContent = (await fn()) || ""; } catch (e) { notice.textContent = e.message; }
    finally { busy = false; update(); }
  }
  function update() {
    commit.disabled = busy || !stagedCount || !message.value.trim();
    el("RemoteSave").disabled = busy || !el("RemoteUrl").value.trim();
    el("Init").disabled = busy;
  }
  el("RemoteUrl").oninput = update;
  el("RemoteSave").onclick = () => perform(async () => {
    await call("setOrigin", { url: el("RemoteUrl").value }); await refresh(); return "已保存 origin 地址，未连接远程仓库。";
  });
  el("Init").onclick = () => perform(async () => { await call("init"); await refresh(); return "已初始化，可以设置远程地址。"; });
  function button(label, fn) { const b = document.createElement("button"); b.textContent = label; b.onclick = () => perform(fn); return b; }
  async function refresh() {
    stagedCount = 0; list.replaceChildren(); diff.textContent = ""; el("Repo").textContent = "";
    el("RemoteBox").hidden = el("Init").hidden = true; el("RemoteUrl").value = "";
    const r = await call("status"); cwd = r.cwd;
    if (r.value.missing) {
      root = cwd; message.value = ""; el("Repo").textContent = "尚未初始化 Git 仓库：" + cwd;
      el("Init").hidden = false; return "可先初始化此目录，再设置远程地址。";
    }
    el("RemoteCurrent").textContent = r.value.origin === null ? "尚未设置远程地址。" : "当前地址：" + r.value.origin;
    el("RemoteBox").hidden = false;
    if (root !== r.value.root) message.value = "";
    root = r.value.root; el("Repo").textContent = r.value.branch + " · " + root;
    for (const staged of [true, false]) {
      const files = r.value.files.filter(f => staged ? ![" ", "?"].includes(f.x) : f.y !== " ");
      if (staged) stagedCount = files.length;
      const h = document.createElement("h3"); h.textContent = (staged ? "已暂存" : "未暂存") + ` (${files.length})`; list.append(h);
      for (const f of files) {
        const row = document.createElement("div"), name = document.createElement("span"); name.textContent = `${staged ? f.x : f.y}  ${f.path}`;
        row.append(name, button("差异", async () => { diff.textContent = (await call("diff", { path: f.path, staged })).value || "无文本差异"; }), button(staged ? "取消暂存" : "暂存", async () => { await call(staged ? "unstage" : "stage", { path: f.path }); await refresh(); })); list.append(row);
      }
    }
    if (!r.value.files.length) return "工作区干净，没有待提交的更改。";
  }
  el("Open").onclick = () => { dialog.showModal(); perform(refresh); };
  el("Close").onclick = () => dialog.close(); el("Refresh").onclick = () => perform(refresh);
  message.oninput = update;
  commit.onclick = () => perform(async () => { const r = await call("commit", { message: message.value }); message.value = ""; await refresh(); return r.value.trim(); });
})();
