/**
 * 会话分叉树视图。
 *
 * pi 的会话是 append-only 的条目树：每个条目有 id / parentId，
 * 分叉只是换掉「当前叶子」，历史条目一条都不会丢。
 * 终端里只能靠命令切换，这里把它画出来。
 */
(function () {
const { $, el, clear, truncate, blocksToText, formatTime } = window.UiUtils;

const api = window.piGui;

/** 收集从根到当前叶子的激活路径上的所有 id。 */
function collectActivePath(roots, leafId) {
  const path = new Set();
  if (!leafId) return path;

  function walk(nodes, trail) {
    for (const node of nodes) {
      const next = [...trail, node.entry.id];
      if (node.entry.id === leafId) {
        for (const id of next) path.add(id);
        return true;
      }
      if (node.children && node.children.length > 0) {
        if (walk(node.children, next)) return true;
      }
    }
    return false;
  }

  walk(roots, []);
  return path;
}

/** 把一个条目描述成一行文字。 */
function describeEntry(entry) {
  if (!entry) return { badge: "?", text: "", meta: "" };

  switch (entry.type) {
    case "message": {
      const message = entry.message || {};
      const role = message.role;
      if (role === "user") {
        return { badge: "用户", text: blocksToText(message.content) || "（空）", meta: "" };
      }
      if (role === "assistant") {
        const blocks = Array.isArray(message.content) ? message.content : [];
        const toolCalls = blocks.filter((block) => block && block.type === "toolCall");
        const text = blocksToText(blocks);
        if (toolCalls.length > 0) {
          const names = [...new Set(toolCalls.map((block) => block.name))].join(", ");
          return { badge: "工具", text: `${names}`, meta: text ? truncate(text, 40) : "" };
        }
        return { badge: "助手", text: text || "（无文本）", meta: "" };
      }
      if (role === "toolResult") {
        return { badge: "结果", text: message.toolName || "", meta: message.isError ? "失败" : "" };
      }
      if (role === "system") {
        return { badge: "系统", text: "系统提示", meta: "" };
      }
      return { badge: role || "消息", text: "", meta: "" };
    }
    case "model_change":
      return { badge: "模型", text: `${entry.provider || ""}/${entry.modelId || ""}`.replace(/^\//, ""), meta: "" };
    case "thinking_level_change":
      return { badge: "思考", text: entry.thinkingLevel || "", meta: "" };
    case "session_name":
      return { badge: "命名", text: entry.name || "", meta: "" };
    case "compaction":
    case "compaction_summary":
      return { badge: "压缩", text: "上下文压缩", meta: "" };
    case "branch_summary":
      return { badge: "摘要", text: "分支摘要", meta: "" };
    default:
      return { badge: entry.type || "条目", text: "", meta: formatTime(entry.timestamp) };
  }
}

function renderNode(node, activePath, leafId, depth = 0) {
  const { badge, text, meta } = describeEntry(node.entry);
  const onPath = activePath.has(node.entry.id);
  const isLeaf = node.entry.id === leafId;

  const row = el(
    "div",
    {
      class: "fork-row" + (onPath ? " active-path" : "") + (isLeaf ? " leaf" : ""),
      title: (node.entry.timestamp || "") + (text ? "\n" + text : ""),
    },
    el("span", { class: "fork-badge" }, badge),
    el("span", { class: "fork-text" }, truncate(text, 70) || "—"),
    meta ? el("span", { class: "fork-meta" }, meta) : null,
  );

  const wrapper = el("div", { class: "fork-node" }, row);

  if (node.children && node.children.length > 0) {
    const childrenBox = el("div", { class: "fork-children" });
    // 只有一个孩子时是主干延续，多个孩子时是分叉点
    const hasBranch = node.children.length > 1;
    for (const child of node.children) {
      childrenBox.append(renderNode(child, activePath, leafId, depth + 1));
    }
    // 不在激活路径上的子树整体淡出
    const anyChildOnPath = node.children.some((child) => activePath.has(child.entry.id));
    if (hasBranch && !anyChildOnPath) childrenBox.classList.add("abandoned");
    wrapper.append(childrenBox);
  }

  return wrapper;
}

async function open() {
  const layer = $("modalLayer");
  const body = el("div", { class: "fork-tree" }, el("div", { class: "empty-hint" }, "读取中…"));
  const footNote = el("div", { class: "fork-meta" }, "");

  const close = () => {
    layer.hidden = true;
    clear(layer);
    document.removeEventListener("keydown", onKey, true);
  };
  const onKey = (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      close();
    }
  };
  document.addEventListener("keydown", onKey, true);

  const modal = el(
    "div",
    { class: "modal wide" },
    el(
      "div",
      { class: "modal-head" },
      el("div", { class: "modal-title" }, "会话分叉树"),
      el("button", { class: "ghost-button", onclick: close }, "关闭"),
    ),
    el("div", { class: "modal-body" }, body),
    el(
      "div",
      { class: "modal-foot" },
      footNote,
      el("div", { style: { flex: "1" } }),
      el("button", { class: "ghost-button", onclick: close }, "关闭"),
    ),
  );
  clear(layer);
  layer.append(modal);
  layer.hidden = false;

  try {
    const result = await api.request("get_tree", {}, 30000);
    if (!result.ok) throw new Error(result.error || "读取失败");
    const roots = result.data.tree || [];
    const leafId = result.data.leafId || null;

    clear(body);
    if (roots.length === 0) {
      body.append(el("div", { class: "empty-hint" }, "会话还是空的"));
      footNote.textContent = "";
      return;
    }

    const activePath = collectActivePath(roots, leafId);
    for (const root of roots) {
      body.append(renderNode(root, activePath, leafId));
    }

    let total = 0;
    const count = (nodes) => {
      for (const node of nodes) {
        total += 1;
        if (node.children) count(node.children);
      }
    };
    count(roots);
    footNote.textContent = `共 ${total} 个条目 · 高亮为当前激活路径 · 虚线为已放弃分支`;
  } catch (err) {
    clear(body);
    body.append(el("div", { class: "msg-error" }, `读取分叉树失败：${err.message}`));
  }
}

window.ForkTree = { open };
})();
