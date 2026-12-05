"use strict";
const { Menu } = require("electron");

// 在隔离世界内读取右键命中位置，不向被预览页面暴露工作台 IPC。
function inspect(kind, x, y) {
  const hit = document.elementFromPoint(x, y);
  if (!hit) return null;
  if (kind === "source") {
    const row = hit.closest("[data-source-line]");
    if (row) {
      const panel = row.closest(".source-panel");
      const file = panel?.querySelector(".source-file-picker option:checked")?.textContent || panel?.querySelector(".source-path span")?.textContent;
      if (!file) return null;
      const sel = getSelection();
      const lineOf = n => (n?.nodeType === 1 ? n : n?.parentElement)?.closest("[data-source-line]");
      const a = lineOf(sel?.anchorNode), b = lineOf(sel?.focusNode);
      let first = +row.dataset.sourceLine, last = first;
      if (!sel?.isCollapsed && a && b && panel.contains(a) && panel.contains(b)) {
        const ends = [+a.dataset.sourceLine, +b.dataset.sourceLine].sort((m,n) => m-n);
        if (ends[0] <= first && ends[1] >= first) [first,last] = ends;
      }
      const lines = Array.from(panel.querySelectorAll("[data-source-line]")).slice(first-1, Math.min(last, first+19));
      return `${file}:L${first}${last === first ? "" : `-L${last}`}\n${lines.map(l => l.querySelector("code")?.textContent).join("\n").slice(0,1500)}`;
    }
    const node = hit.closest(".react-flow__node[data-id], [data-node-id], [data-edge-id]");
    if (!node) return null;
    return [node.dataset.nodeId || node.dataset.edgeId || node.dataset.id, node.textContent.trim().slice(0,240)].filter(Boolean).join(" · ");
  }
  if (hit.matches("iframe,frame")) return null;
  const parts = [];
  for (let el = hit; el && parts.length < 32; el = el.parentElement) {
    if (el.id && document.querySelectorAll(`#${CSS.escape(el.id)}`).length === 1) { parts.unshift(`#${CSS.escape(el.id)}`); break; }
    let index = 1;
    for (let prev = el.previousElementSibling; prev; prev = prev.previousElementSibling) if (prev.localName === el.localName) index++;
    parts.unshift(`${CSS.escape(el.localName)}:nth-of-type(${index})`);
  }
  return `页面：${location.pathname}\n元素：${parts.join(" > ")}`;
}

function enableReferences(win, parent, project, kind, entry = "") {
  const wc = win.webContents;
  wc.on("context-menu", async (event, params) => {
    if (params.frame && params.frame !== wc.mainFrame) return;
    event.preventDefault();
    try {
      const code = `(${inspect.toString()})(${JSON.stringify(kind)},${Number(params.x)},${Number(params.y)})`;
      const value = await wc.executeJavaScriptInIsolatedWorld(999, [{ code }]);
      if (!value || win.isDestroyed() || parent.isDestroyed()) return;
      Menu.buildFromTemplate([{ label: "引用此元素到当前会话", click() {
        if (parent.isDestroyed() || win.isDestroyed()) return;
        const label = kind === "source" ? "源码" : "前端元素";
        parent.webContents.send("visual-project:reference", `【${label}引用】\n项目：${project}\n${entry ? `入口：${entry}\n` : ""}${value.slice(0,3000)}`);
        parent.focus();
      } }]).popup({ window: win });
    } catch (error) { if (!win.isDestroyed()) console.warn("读取元素引用失败", error.message); }
  });
}
module.exports = { enableReferences };
