/**
 * 渲染层通用工具：DOM 构造、格式化、Markdown 轻量渲染。
 *
 * 注意：所有 renderer 脚本都是普通 <script>（不是 ES module），
 * 共享同一个全局作用域。为避免 const 重名冲突，每个文件都包一层 IIFE，
 * 只把需要的入口挂到 window 上。
 */
(function () {
const $ = (id) => document.getElementById(id);

/** 创建元素。attrs 里 on* 视为事件，style 支持对象。 */
function el(tag, attrs, ...children) {
  const node = document.createElement(tag);
  if (attrs) {
    for (const [key, value] of Object.entries(attrs)) {
      if (value === null || value === undefined || value === false) continue;
      if (key.startsWith("on") && typeof value === "function") {
        node.addEventListener(key.slice(2).toLowerCase(), value);
      } else if (key === "style" && typeof value === "object") {
        Object.assign(node.style, value);
      } else if (key === "class") {
        node.className = value;
      } else if (key === "dataset") {
        Object.assign(node.dataset, value);
      } else if (value === true) {
        node.setAttribute(key, "");
      } else {
        node.setAttribute(key, String(value));
      }
    }
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

function clear(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
}

/* ───────── 格式化 ───────── */

const numberFormat = new Intl.NumberFormat("zh-CN");

function formatTokens(n) {
  if (n === null || n === undefined) return "—";
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1) + "M";
  if (n >= 1000) return (n / 1000).toFixed(n >= 100_000 ? 0 : 1) + "K";
  return String(n);
}

function formatCost(n) {
  if (n === null || n === undefined) return "—";
  if (n === 0) return "$0";
  if (n < 0.01) return "$" + n.toFixed(4);
  return "$" + n.toFixed(2);
}

function formatBytes(n) {
  if (!n) return "";
  if (n >= 1024 * 1024) return (n / 1024 / 1024).toFixed(1) + " MB";
  if (n >= 1024) return (n / 1024).toFixed(1) + " KB";
  return n + " B";
}

function formatDuration(ms) {
  if (ms === null || ms === undefined) return "";
  if (ms < 1000) return Math.round(ms) + "ms";
  return (ms / 1000).toFixed(1) + "s";
}

function formatTime(iso) {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  const time = date.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
  if (sameDay) return time;
  return `${date.getMonth() + 1}-${date.getDate()} ${time}`;
}

/** 截断长文本用于标题显示。 */
function truncate(text, max = 60) {
  if (!text) return "";
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? flat.slice(0, max) + "…" : flat;
}

/* ───────── Markdown ───────── */

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** 行内格式：代码、加粗、斜体、链接。输入必须是已转义文本。 */
function renderInline(escaped) {
  return escaped
    .replace(/`([^`\n]+)`/g, (_, code) => `<code>${code}</code>`)
    .replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>")
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer">$1</a>');
}

/**
 * 轻量 Markdown 渲染。
 * 只覆盖模型常用语法：围栏代码、标题、列表、引用、表格、段落。
 * 流式渲染时未闭合的围栏也能正确处理（按当前状态切分）。
 */
function renderMarkdown(source) {
  if (!source) return "";
  const lines = String(source).replace(/\r\n/g, "\n").split("\n");
  const out = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index];

    // 围栏代码块
    const fence = line.match(/^```(\w*)\s*$/);
    if (fence) {
      const body = [];
      index += 1;
      while (index < lines.length && !/^```\s*$/.test(lines[index])) {
        body.push(lines[index]);
        index += 1;
      }
      index += 1; // 跳过收尾围栏（未闭合时正好走到末尾）
      out.push(`<pre><code>${escapeHtml(body.join("\n"))}</code></pre>`);
      continue;
    }

    // 空行
    if (!line.trim()) {
      index += 1;
      continue;
    }

    // 标题
    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      const level = Math.min(heading[1].length, 3);
      out.push(`<h${level}>${renderInline(escapeHtml(heading[2]))}</h${level}>`);
      index += 1;
      continue;
    }

    // 引用
    if (/^>\s?/.test(line)) {
      const body = [];
      while (index < lines.length && /^>\s?/.test(lines[index])) {
        body.push(lines[index].replace(/^>\s?/, ""));
        index += 1;
      }
      out.push(`<blockquote>${renderInline(escapeHtml(body.join("\n"))).replace(/\n/g, "<br>")}</blockquote>`);
      continue;
    }

    // 表格
    if (line.includes("|") && index + 1 < lines.length && /^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(lines[index + 1])) {
      const parseRow = (row) =>
        row
          .trim()
          .replace(/^\||\|$/g, "")
          .split("|")
          .map((cell) => renderInline(escapeHtml(cell.trim())));
      const head = parseRow(line);
      index += 2;
      const rows = [];
      while (index < lines.length && lines[index].includes("|") && lines[index].trim()) {
        rows.push(parseRow(lines[index]));
        index += 1;
      }
      const headHtml = head.map((cell) => `<th>${cell}</th>`).join("");
      const bodyHtml = rows
        .map((row) => `<tr>${row.map((cell) => `<td>${cell}</td>`).join("")}</tr>`)
        .join("");
      out.push(`<table><thead><tr>${headHtml}</tr></thead><tbody>${bodyHtml}</tbody></table>`);
      continue;
    }

    // 无序列表
    if (/^\s*[-*+]\s+/.test(line)) {
      const items = [];
      while (index < lines.length && /^\s*[-*+]\s+/.test(lines[index])) {
        items.push(lines[index].replace(/^\s*[-*+]\s+/, ""));
        index += 1;
      }
      out.push(`<ul>${items.map((item) => `<li>${renderInline(escapeHtml(item))}</li>`).join("")}</ul>`);
      continue;
    }

    // 有序列表
    if (/^\s*\d+\.\s+/.test(line)) {
      const items = [];
      while (index < lines.length && /^\s*\d+\.\s+/.test(lines[index])) {
        items.push(lines[index].replace(/^\s*\d+\.\s+/, ""));
        index += 1;
      }
      out.push(`<ol>${items.map((item) => `<li>${renderInline(escapeHtml(item))}</li>`).join("")}</ol>`);
      continue;
    }

    // 段落：连续非空行合并
    const paragraph = [];
    while (
      index < lines.length &&
      lines[index].trim() &&
      !/^```/.test(lines[index]) &&
      !/^#{1,6}\s/.test(lines[index]) &&
      !/^>\s?/.test(lines[index]) &&
      !/^\s*[-*+]\s+/.test(lines[index]) &&
      !/^\s*\d+\.\s+/.test(lines[index])
    ) {
      paragraph.push(lines[index]);
      index += 1;
    }
    out.push(`<p>${renderInline(escapeHtml(paragraph.join("\n"))).replace(/\n/g, "<br>")}</p>`);
  }

  return out.join("");
}

/* ───────── 提示条 ───────── */

function toast(message, type = "info", durationMs = 4200) {
  const layer = $("toastLayer");
  if (!layer) return;
  const node = el("div", { class: `toast ${type}` }, message);
  layer.append(node);
  setTimeout(() => {
    node.style.opacity = "0";
    node.style.transition = "opacity 0.2s";
    setTimeout(() => node.remove(), 220);
  }, durationMs);
}

/* ───────── 内容块辅助 ───────── */

/** 把 content 数组拼成纯文本（跳过思考块和工具调用块）。 */
function blocksToText(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter((block) => block && block.type === "text")
    .map((block) => block.text)
    .join("");
}

/** 从工具参数里挑一个最有信息量的目标路径。 */
function toolTarget(args) {
  if (!args || typeof args !== "object") return "";
  for (const key of ["path", "file_path", "filePath", "pattern", "query", "command", "url", "name"]) {
    if (typeof args[key] === "string" && args[key]) return args[key];
  }
  return "";
}

window.UiUtils = {
  $,
  el,
  clear,
  formatTokens,
  formatCost,
  formatBytes,
  formatDuration,
  formatTime,
  truncate,
  escapeHtml,
  renderMarkdown,
  blocksToText,
  toolTarget,
  toast,
};
})();
