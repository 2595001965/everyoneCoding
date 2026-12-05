/**
 * 消息与工具卡片渲染。
 *
 * 关键设计：流式期间不重建整个 DOM，而是给正在流式输出的助手消息
 * 保留一个「活动块」引用，增量到达时只更新那个块，避免闪烁和滚动跳动。
 */
(function () {
const { el, clear, renderMarkdown, blocksToText, toolTarget, formatDuration } =
  window.UiUtils;

function thinkingPanel(label, text, open) {
  const body = el("div", { class: "thinking-body" }, text);
  const headLabel = el("span", null, label);
  const head = el("summary", { class: "thinking-head" }, headLabel,
    el("span", { class: "when-closed" }, "点击展开"),
    el("span", { class: "when-open" }, "点击折叠"));
  const node = el("details", { class: "thinking", open }, head, body);
  return { node, body, headLabel };
}

/** 一条助手消息的流式状态。 */
class StreamingMessage {
  constructor(container, meta, onPaint) {
    this.container = container;
    this.meta = meta;
    this.onPaint = onPaint;
    this.dirty = new Set();
    this.frame = null;
    this.blocks = new Map(); // contentIndex -> { type, node, raw }
    this.thinkingStart = null;
    this.thinkingDurationMs = null;
    this.finished = false;
  }

  #queuePaint(block) {
    this.dirty.add(block);
    if (this.frame === null) this.frame = requestAnimationFrame(() => {
      this.frame = null;
      this.flushPaint();
    });
    return true; // 这一批增量的滚动也推迟到绘制后
  }

  cancelPaint() {
    if (this.frame !== null) cancelAnimationFrame(this.frame);
    this.frame = null;
    this.dirty.clear();
  }

  flushPaint() {
    const changed = this.dirty.size > 0;
    for (const block of this.dirty) {
      if (block.type === "text") block.node.innerHTML = renderMarkdown(block.raw);
      else block.body.textContent = block.raw;
    }
    this.cancelPaint();
    if (changed) this.onPaint?.();
  }

  /** 处理一个 message_update 增量。 */
  applyDelta(event) {
    const type = event.type;
    const index = event.contentIndex ?? 0;

    if (type === "text_start") {
      this.#ensureBlock(index, "text");
      return;
    }
    if (type === "text_delta") {
      const block = this.#ensureBlock(index, "text");
      block.raw += event.delta || "";
      return this.#queuePaint(block);
    }
    if (type === "text_end") {
      const block = this.#ensureBlock(index, "text");
      this.dirty.delete(block);
      if (!this.dirty.size) this.cancelPaint();
      // content 字段是权威的完整内容，用它覆盖增量拼接的结果
      if (typeof event.content === "string") block.raw = event.content;
      block.node.innerHTML = renderMarkdown(block.raw);
      return;
    }
    if (type === "thinking_start") {
      const block = this.#ensureBlock(index, "thinking");
      this.thinkingStart = Date.now();
      return;
    }
    if (type === "thinking_delta") {
      const block = this.#ensureBlock(index, "thinking");
      block.raw += event.delta || "";
      return this.#queuePaint(block);
    }
    if (type === "thinking_end") {
      const block = this.#ensureBlock(index, "thinking");
      this.dirty.delete(block);
      if (!this.dirty.size) this.cancelPaint();
      if (typeof event.content === "string" && event.content.trim()) block.raw = event.content;
      block.body.textContent = block.raw;
      block.node.hidden = !block.raw.trim();
      if (this.thinkingStart) {
        this.thinkingDurationMs = Date.now() - this.thinkingStart;
        block.headLabel.textContent = `思考 · ${formatDuration(this.thinkingDurationMs)}`;
      }
      return;
    }
    // toolcall_start / toolcall_delta / toolcall_end 由工具卡片负责，这里忽略
  }

  #ensureBlock(index, type) {
    let block = this.blocks.get(index);
    if (block) return block;

    if (type === "text") {
      const node = el("div", { class: "msg-body" });
      this.container.append(node);
      block = { type, node, raw: "" };
    } else {
      block = { type, ...thinkingPanel("思考中…", "等待思考内容…", true), raw: "" };
      this.container.append(block.node);
    }
    this.blocks.set(index, block);
    return block;
  }
}

/**
 * 把一条已完成的助手消息渲染成 DOM。
 * 用在历史消息回放（get_messages）上。
 */
function renderAssistantMessage(message, options = {}) {
  const container = el("div", { class: "msg msg-assistant" });
  const content = Array.isArray(message.content) ? message.content : [];

  for (const [index, block] of content.entries()) {
    if (!block) continue;
    if (block.type === "text") {
      const body = el("div", { class: "msg-body" });
      body.innerHTML = renderMarkdown(block.text || "");
      container.append(body);
    } else if (block.type === "thinking") {
      if (block.redacted) continue;
      const streamed = options.streamBlocks?.get(index);
      const text = typeof block.thinking === "string" && block.thinking.trim()
        ? block.thinking : streamed?.type === "thinking" ? streamed.raw : "";
      if (text.trim()) container.append(thinkingPanel("思考", text, false).node);
    }
    // toolCall 块由工具卡片单独渲染
  }

  if (message.errorMessage) {
    container.append(el("div", { class: "msg-error" }, message.errorMessage));
  }

  const meta = renderUsageMeta(message);
  if (meta) container.append(meta);

  const raw = blocksToText(content);
  if (raw) container.append(copyButton(raw));
  return container;
}

function copyButton(raw) {
  return el("button", { type: "button", class: "msg-copy", title: "复制消息原文", onclick: async () => {
    try {
      await navigator.clipboard.writeText(raw);
      window.UiUtils.toast("消息已复制", "info", 1400);
    } catch {
      window.UiUtils.toast("未能写入剪贴板，请选中正文后按 Ctrl+C", "error");
    }
  } }, "复制消息");
}

/** 渲染用户消息。 */
function renderUserMessage(message) {
  const text = blocksToText(message.content);
  const bubble = el("div", { class: "bubble msg-body" });
  bubble.innerHTML = renderMarkdown(text || "（空消息）");
  return el("div", { class: "msg msg-user" }, bubble, text && copyButton(text));
}

/** 渲染系统消息（只在需要时显示，比如提示词变更）。 */
function renderSystemMessage(message) {
  const text = blocksToText(message.content);
  if (!text) return null;
  return el("div", { class: "msg" }, el("div", { class: "msg-role" }, "系统"), el("div", { class: "msg-body" }, text));
}

/** 助手消息的用量小字。 */
function renderUsageMeta(message) {
  const usage = message.usage;
  if (!usage) return null;
  const parts = [];
  if (usage.model || message.model) parts.push(message.model || usage.model);
  if (usage.totalTokens) parts.push(`${usage.totalTokens.toLocaleString("zh-CN")} token`);
  if (usage.cost && usage.cost.total) parts.push("$" + usage.cost.total.toFixed(4));
  if (message.stopReason && !["stop", "toolUse", "pending"].includes(message.stopReason)) {
    parts.push(`结束原因 ${message.stopReason}`);
  }
  if (parts.length === 0) return null;
  return el("div", { class: "msg-meta" }, parts.map((part) => el("span", null, part)));
}

/* ───────── 工具卡片 ───────── */

/** 各工具的参数摘要：显示在卡片头部，让人一眼看出它在动哪个文件。 */
function describeTool(toolName, args) {
  const target = toolTarget(args);
  return { name: toolName, target };
}

class ToolCard {
  constructor(event) {
    this.toolCallId = event.toolCallId;
    this.toolName = event.toolName;
    this.args = event.args || {};
    this.startedAt = Date.now();
    this.state = "running";
    this.outputText = "";

    const { name, target } = describeTool(this.toolName, this.args);

    this.targetNode = el("span", { class: "tool-target" }, target);
    this.statsNode = el("span", { class: "tool-stats" });
    this.bodyNode = el("div", { class: "tool-body" });

    this.headNode = el(
      "button",
      {
        type: "button",
        class: "tool-head",
        "aria-expanded": "false",
        onclick: () => this.headNode.setAttribute("aria-expanded", String(!this.node.classList.toggle("collapsed"))),
      },
      el("span", { class: "tool-dot" }),
      el("span", { class: "tool-name" }, name),
      this.targetNode,
      this.statsNode,
    );

    this.node = el("div", { class: "tool-card running collapsed" }, this.headNode, this.bodyNode);
    this.#setStats([{ text: "运行中" }]);
    this.#renderArgs();
  }

  #setStats(items) {
    clear(this.statsNode);
    for (const item of items) {
      this.statsNode.append(
        el("span", { class: item.className || null }, item.text),
      );
    }
  }

  /** 参数区：只展示有意义的字段，避免一大坨 JSON。 */
  #renderArgs() {
    const args = this.args;
    const entries = Object.entries(args).filter(
      ([, value]) => value !== null && value !== undefined && value !== "",
    );
    if (entries.length === 0) return;

    const lines = [];
    for (const [key, value] of entries) {
      if (key === "edits" && Array.isArray(value)) {
        lines.push(`edits: ${value.length} 处修改`);
        continue;
      }
      if (key === "content" && typeof value === "string") {
        lines.push(`content: ${value.length} 字符`);
        continue;
      }
      const text = typeof value === "string" ? value : JSON.stringify(value);
      lines.push(`${key}: ${text.length > 200 ? text.slice(0, 200) + "…" : text}`);
    }
    this.bodyNode.append(
      el("div", { class: "tool-section-label" }, "参数"),
      el("pre", { class: "tool-output" }, lines.join("\n")),
    );
  }

  /** 处理 tool_execution_update 的增量输出。 */
  applyPartial(partialResult) {
    const text = blocksToText(partialResult && partialResult.content);
    if (!text) return;
    this.outputText = text;
    this.#renderOutput();
  }

  #renderOutput() {
    if (!this.outputNode) {
      this.outputNode = el("pre", { class: "tool-output" });
      this.bodyNode.append(
        el("div", { class: "tool-section-label" }, "输出"),
        this.outputNode,
      );
    }
    this.outputNode.textContent = this.outputText;
  }

  /** 处理 tool_execution_end，定稿。 */
  finish(event) {
    const isError = Boolean(event.isError);
    this.state = isError ? "error" : "ok";
    this.node.classList.remove("running");
    this.node.classList.add(this.state);

    const result = event.result || {};
    const contentText = blocksToText(result.content);

    // 输出：以最终结果为准
    if (contentText) {
      this.outputText = contentText;
      this.#renderOutput();
    }

    // diff：edit 工具的 details.diff 是展示用的差异文本
    const details = result.details;
    const diff = details && typeof details.diff === "string" ? details.diff : null;
    let addCount = 0;
    let delCount = 0;
    if (diff) {
      const stats = renderDiff(diff, this.bodyNode);
      addCount = stats.add;
      delCount = stats.del;
    }

    const items = [];
    if (addCount || delCount) {
      items.push({ text: `+${addCount}`, className: "stat-add" });
      items.push({ text: `-${delCount}`, className: "stat-del" });
    }
    if (event.durationMs !== undefined) {
      items.push({ text: formatDuration(event.durationMs) });
    }
    if (isError) items.push({ text: "失败", className: "stat-del" });
    if (items.length === 0) items.push({ text: "完成" });
    this.#setStats(items);
  }
}

/** 渲染 unified diff，返回增删行数。 */
function renderDiff(diffText, container) {
  const lines = diffText.replace(/\r\n/g, "\n").split("\n");
  const wrapper = el("div", { class: "diff" });
  let add = 0;
  let del = 0;

  for (const line of lines) {
    if (line.startsWith("+++") || line.startsWith("---")) continue;
    if (line.startsWith("@@")) {
      wrapper.append(el("div", { class: "diff-line hunk" }, line));
      continue;
    }
    if (line.startsWith("+")) {
      add += 1;
      wrapper.append(el("div", { class: "diff-line add" }, line));
      continue;
    }
    if (line.startsWith("-")) {
      del += 1;
      wrapper.append(el("div", { class: "diff-line del" }, line));
      continue;
    }
    if (line.startsWith("\\")) continue;
    wrapper.append(el("div", { class: "diff-line ctx" }, line));
  }

  container.append(el("div", { class: "tool-section-label" }, "改动"), wrapper);
  return { add, del };
}

window.MessageRender = {
  StreamingMessage,
  ToolCard,
  renderAssistantMessage,
  renderUserMessage,
  renderSystemMessage,
  renderUsageMeta,
};
})();
