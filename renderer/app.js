/**
 * 主控制器：状态、事件分发、界面交互。
 */
(function () {
const { $, el, clear, formatTokens, formatCost, formatBytes, formatTime, truncate, blocksToText, toast } =
  window.UiUtils;
const { StreamingMessage, ToolCard, renderAssistantMessage, renderUserMessage, renderSystemMessage } =
  window.MessageRender;

const api = window.piGui;

const actions = { settings: ["Pi 设置", showPiSettings], model: ["切换模型", chooseModel],
  clear: ["清空上下文，保留历史", newSession], new: ["新建会话", newSession],
  compact: ["压缩上下文", compactContext], name: ["重命名会话", renameSession],
  clone: ["克隆会话", cloneSession], export: ["导出 HTML", exportHtml],
  tree: ["查看分叉树", () => $("treeButton").click()], provider: ["编辑自定义 Provider", () => nativePi("provider")],
  login: ["在原生 Pi 登录 Provider", showPiLogin],
  logout: ["在原生 Pi 退出 Provider", () => nativePi("terminal", "/logout")] };
const modelKey = (model) => `${model.provider}/${model.id}`;
async function switchModel(key) {
  const m = state.models.find((entry) => modelKey(entry) === key);
  if (!m) throw new Error("未找到模型，请使用 /model 查看可用模型。");
  await request("set_model", { provider: m.provider, modelId: m.id });
  await refreshState(); await refreshThinkingLevels(); toast(`已切换到 ${key}`, "success");
}
async function chooseModel(key) {
  await refreshModels();
  if (key) return switchModel(key);
  const select = $("modelSelect").cloneNode(true); select.removeAttribute("id");
  select.value = $("modelSelect").value;
  openDialog({title: "切换当前会话模型", body: () => el("div", {}, select, !select.options.length && "暂无可用模型，请先配置 Provider。"),
    foot: close => [el("button", {class:"ghost-button", onclick:close}, "取消"), el("button", {class:"primary-button", disabled: !select.options.length, onclick:async () => {close(); try {await switchModel(select.value);} catch(e){toast(e.message,"error");}}}, "切换")]});
}
async function nativePi(action, command) {
  try {const result = await api.nativePi(action); if (!result.ok) throw new Error(result.error);
    toast(action === "provider" ? "保存 models.json 后重启工作台中的 Pi。" : `已打开独立 Pi 会话，请在新窗口输入 ${command || "/"}。`, "info", 6500);
  } catch(e) {toast(e.message, "error");}
}
function showPiLogin() {
  const provider = el("select", {"aria-label":"Provider ID"});
  const key = el("input", {type:"checkbox"});
  const secret = el("input", {type:"password", autocomplete:"off", placeholder:"粘贴 API Key", "aria-label":"API Key"});
  const field = el("label", {}, "API Key：", secret);
  const submit = el("button", {class:"primary-button"});
  const refresh = () => {
    const previous = provider.value;
    const ids = key.checked ? ["openai", "anthropic", "deepseek", "google", "openrouter", "groq", "mistral", "xai", "moonshotai", ...(state.models || []).map(m => m.provider).filter(id => id && !["openai-codex","github-copilot"].includes(id))] : ["openai-codex", "github-copilot"];
    clear(provider); for (const id of new Set(ids)) provider.append(el("option", {value:id}, id));
    if (ids.includes(previous)) provider.value = previous;
    field.hidden = !key.checked; secret.value = ""; submit.textContent = key.checked ? "保存 API Key" : "开始登录";
  };
  key.addEventListener("change", () => {refresh(); if (key.checked) secret.focus();});
  refresh();
  openDialog({title:"登录 Provider", onClose:() => {secret.value = "";}, onMount:() => provider.focus(), body:() => el("div", {},
    el("label", {}, "Provider ID：", provider), el("p", {}, el("label", {}, key, " 使用 API Key")), field),
    foot:close => el("div", {}, el("button", {class:"ghost-button", onclick:close}, "取消"),
      Object.assign(submit, {onclick:async event => {
        const id = provider.value.trim();
        const useKey = key.checked;
        if (useKey && !secret.value.trim()) {secret.focus(); return toast("请先输入 API Key。", "error");}
        if (!/^[a-z0-9][a-z0-9._-]{0,127}$/i.test(id)) return toast("请输入有效的 Provider ID。", "error");
        const button = event.currentTarget; button.disabled = true;
        try {
          const result = await api.nativePi(useKey ? "login-key" : "login", id, useKey ? secret.value : undefined);
          if (!result.ok) throw new Error(result.error);
          close(); toast(useKey ? "API Key 已保存。重启工作台中的 Pi 后即可使用。" : "请在 Pi 登录窗口完成验证，然后重启工作台中的 Pi。", "info", 6500);
        } catch (err) { toast(err.message, "error"); } finally { button.disabled = false; }
      }}))});
}
function showPiSettings() {
  openDialog({title:"Pi 设置与命令", body:close => el("div", {},
    el("p", {}, "当前工作台会话"), ...["model","clear","compact","name","clone","export","tree"].map(k => el("button", {class:"ghost-button", onclick:() => {close(); actions[k][1]();}}, `/${k} · ${actions[k][0]}`)),
    el("p", {}, "Provider 与原生命令（所有模式可用）"),
    el("button", {class:"ghost-button", onclick:() => nativePi("provider")}, "编辑 models.json"),
    el("button", {class:"ghost-button", onclick:() => {close(); showPiLogin();}}, "登录 Provider /login"),
    el("button", {class:"ghost-button", onclick:() => nativePi("terminal")}, "打开原生 Pi · 全部命令"),
    el("p", {}, "原生终端是独立会话，使用 Pi 自身的权限，不继承或修改工作台的权限模式。Provider 配置共享，修改后请重启工作台中的 Pi。输入框键入 / 可查找当前已加载的扩展、技能和模板。"),
    renderProxySettings(), renderPiUpdate()),
    foot:close => el("button", {class:"primary-button", onclick:close}, "关闭")});
}
/* ───────── 状态 ───────── */

const state = {
  cwd: null,
  status: "stopped",
  permissionMode: "ask",
  switchingPermission: false,
  connecting: true,
  isDirectRunning: false,
  error: null,
  isStreaming: false,
  model: null,
  models: [],
  thinkingLevel: "off",
  thinkingLevels: ["off"],
  commands: [],
  sessions: [],
  activeSessionPath: null,
  queue: { steering: [], followUp: [] },
  attachments: [],
  loadingAttachments: 0,
  touchedFiles: new Set(),
  observedTools: new Set(),
  extensionStatus: new Map(),
  widgets: new Map(),
  toolCards: new Map(),
  streamingMessage: null,
  pendingUserBubbles: new Map(),
  commandMenuIndex: 0,
  filteredCommands: [],
  autoScroll: true,
};

/* ───────── 启动 ───────── */

async function bootstrap() {
  bindStaticEvents();
  const info = await api.appInfo();
  $("versionText").textContent = `everyonecoding ${info.version} · Electron ${info.electron}`;
  state.cwd = info.cwd;
  $("cwdText").textContent = state.cwd;

  const theme = await api.theme();
  applyTheme(theme.dark ? "dark" : "light");

  api.onElementReference(reference => {
    const input = $("promptInput");
    input.value += `${input.value ? "\n\n" : ""}${reference}\n`;
    showPane("conversationPane");
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  });
  api.onWorkspaceTreeChanged((root) => {
    if (root === state.cwd) refreshWorkspaceTree();
  });
  api.onEvent(handleEvent);
  api.onStatus(handleStatus);
  api.onExtensionUi(handleExtensionUi);
  api.onStderr(handleStderr);
  api.onThemeChanged(({ dark }) => applyTheme(dark ? "dark" : "light"));
  api.onVisualProjectNotice(({ text }) => toast(text, "info", 8000));

  // 成功路径由 afterReady 加载侧栏；离线时也要保留浏览能力。
  if (!await startPi()) await Promise.all([refreshSessions(), refreshWorkspaceTree()]);
}

async function startPi(cwd) {
  state.connecting = true;
  renderPermissions();
  setConnection("starting", "正在启动 pi…");
  try {
    const result = await api.start(cwd);
    if (result.cwd) {
      state.cwd = result.cwd;
      $("cwdText").textContent = state.cwd;
    }
    if (!result.ok) {
      setConnection("error", result.error || "启动失败");
      toast(`pi 启动失败：${result.error}`, "error", 8000);
      return false;
    }
    await afterReady();
    return true;
  } catch (error) {
    setConnection("error", error.message);
    toast(`工作台连接失败：${error.message}`, "error", 8000);
    return false;
  } finally {
    state.connecting = false;
    renderPermissions();
  }
}

/** pi 就绪后拉取全部初始状态。 */
async function afterReady() {
  setConnection("ok", "pi 已连接");
  await Promise.all([
    refreshState(),
    refreshModels(),
    refreshCommands(),
    refreshStats(),
    refreshMessages(),
  ]);
  // 思考级别依赖当前模型，必须等模型列表就位后再拉
  await refreshThinkingLevels();
  renderToolTags();
  await Promise.all([refreshSessions(), refreshWorkspaceTree()]);
}

/* ───────── RPC 便捷封装 ───────── */

async function request(type, payload, timeoutMs) {
  const result = await api.request(type, payload, timeoutMs);
  if (!result.ok) {
    throw new Error(result.error || `${type} 失败`);
  }
  return result.data;
}

/* ───────── 状态栏与连接 ───────── */

function setConnection(kind, text) {
  const dot = $("connectionDot");
  dot.className = "dot " + (kind === "ok" ? "ok" : kind === "error" ? "err" : "warn");
  $("connectionText").textContent = text;
}

const PERMISSION_HINTS = {
  plan: "计划：只读分析，不修改文件、不运行命令。",
  ask: "帮我批准：只读操作自动执行，修改文件和运行命令逐次审批。",
  full: "完全允许：Pi 工具不经工作台审批，启用已配置的扩展和 MCP。",
};

function renderPermissions() {
  const select = $("permissionMode");
  const transitioning = state.connecting || state.switchingPermission;
  const locked = state.status !== "ready" || transitioning;
  $("cwdButton").disabled = transitioning;
  $("restartButton").disabled = transitioning;
  select.value = state.permissionMode;
  select.disabled = locked || state.isStreaming || state.isDirectRunning;
  $("permissionControl").dataset.mode = state.permissionMode;
  $("permissionControl").title = PERMISSION_HINTS[state.permissionMode];
  $("sendButton").disabled = locked;
  $("availableCommandsButton").disabled = locked;
  if (locked) setAvailableCommandsOpen(false);
  $("bashButton").disabled = locked || state.permissionMode === "plan" || state.isDirectRunning;
  $("bashButton").title = state.permissionMode === "plan" ? "计划模式不允许执行命令" : "不经模型，直接在 Pi 里执行命令";
}

async function changePermission(event) {
  const next = event.target.value;
  state.switchingPermission = true;
  renderPermissions();
  try {
    const result = await api.setPermission(next);
    if (result.permissionMode) state.permissionMode = result.permissionMode;
    if (result.ok) {
      await afterReady();
      toast(PERMISSION_HINTS[state.permissionMode], "success");
    } else if (!result.cancelled) {
      toast(`权限切换失败：${result.error}`, "error", 7000);
    }
  } catch (error) {
    toast(`权限切换失败：${error.message}`, "error", 7000);
  } finally {
    state.switchingPermission = false;
    renderPermissions();
  }
}

function handleStatus(payload) {
  state.status = payload.status;
  state.error = payload.error || null;
  if (payload.status === "error" || payload.status === "stopped") state.streamingMessage?.flushPaint();
  if (payload.permissionMode) state.permissionMode = payload.permissionMode;
  if (payload.status !== "ready" && $("permissionDialog").open) {
    $("permissionDialog").close("deny");
  }
  if (payload.status === "starting") {
    setConnection("starting", "正在启动 pi…");
  } else if (payload.status === "ready") {
    setConnection("ok", "pi 已连接");
  } else if (payload.status === "stopped") {
    setConnection("error", payload.error || "pi 已停止");
    setStreaming(false);
  } else if (payload.status === "error") {
    setConnection("error", payload.error || "pi 出错");
    setStreaming(false);
  }
  renderExtensionStatus();
  renderPermissions();
}

function setStreaming(streaming) {
  state.isStreaming = streaming;
  $("sendButton").hidden = streaming;
  $("abortButton").hidden = !streaming;
  $("runStateText").textContent = streaming ? "运行中" : "空闲";
  renderPermissions();
}

function handleStderr(text) {
  const log = $("stderrLog");
  log.textContent += text;
  // 只保留尾部，避免无限增长
  if (log.textContent.length > 20000) {
    log.textContent = log.textContent.slice(-12000);
  }
  log.scrollTop = log.scrollHeight;
}

/* ───────── 事件流处理 ───────── */

function handleEvent(event) {
  switch (event.type) {
    case "agent_start":
      clearWelcome();
      setStreaming(true);
      break;

    case "agent_end":
      break;

    case "agent_settled":
      setStreaming(false);
      finishStreaming();
      refreshStats();
      refreshState();
      refreshWorkspaceTree();
      break;

    case "message_start": {
      const message = event.message;
      if (message.role === "assistant") {
        const container = el("div", { class: "msg msg-assistant" });
        $("messageList").append(container);
        finishStreaming();
        state.streamingMessage = new StreamingMessage(container, message, () => scrollToBottom());
        scrollToBottom();
      }
      break;
    }

    case "message_update": {
      if (!state.streamingMessage) break;
      if (!state.streamingMessage.applyDelta(event.assistantMessageEvent)) scrollToBottom();
      break;
    }

    case "message_end": {
      const message = event.message;
      if (message.role === "assistant") {
        finalizeAssistant(message);
      } else if (message.role === "user") {
        // pi 实际接受的用户消息。发送时我们乐观插入了一个气泡，
        // 这里按内容去重，避免出现两个一样的气泡。
        reconcileUserBubble(message);
      }
      break;
    }

    case "tool_execution_start": {
      clearWelcome();
      const card = new ToolCard(event);
      state.toolCards.set(event.toolCallId, card);
      state.observedTools.add(event.toolName);
      $("messageList").append(card.node);
      touchFile(event.args);
      renderToolTags();
      scrollToBottom();
      break;
    }

    case "tool_execution_update": {
      const card = state.toolCards.get(event.toolCallId);
      if (card) {
        card.applyPartial(event.partialResult);
        scrollToBottom();
      }
      break;
    }

    case "tool_execution_end": {
      const card = state.toolCards.get(event.toolCallId);
      if (card) card.finish(event);
      state.toolCards.delete(event.toolCallId);
      refreshStats();
      break;
    }

    case "queue_update":
      state.queue = { steering: event.steering || [], followUp: event.followUp || [] };
      renderQueue();
      break;

    case "session_info_changed":
      refreshState();
      refreshSessions();
      break;

    case "thinking_level_changed":
      state.thinkingLevel = event.level;
      $("thinkingSelect").value = event.level;
      break;

    case "compaction_start":
      toast(`正在压缩上下文（${compactionReason(event.reason)}）`, "info");
      $("runStateText").textContent = "压缩中";
      break;

    case "compaction_end":
      if (event.errorMessage) {
        toast(`压缩失败：${event.errorMessage}`, "error");
      } else if (event.result) {
        const before = formatTokens(event.result.tokensBefore);
        const after = formatTokens(event.result.estimatedTokensAfter);
        toast(`上下文已压缩：${before} → ${after}`, "success");
      }
      $("runStateText").textContent = state.isStreaming ? "运行中" : "空闲";
      refreshStats();
      refreshMessages();
      break;

    case "auto_retry_start":
      toast(
        `请求失败，${event.delayMs}ms 后重试（${event.attempt}/${event.maxAttempts}）：${event.errorMessage || ""}`,
        "warning",
        6000,
      );
      break;

    case "auto_retry_end":
      if (!event.success) {
        toast(`重试失败：${event.finalError || "未知错误"}`, "error", 8000);
      }
      break;

    case "summarization_retry_scheduled":
      toast(`摘要生成失败，稍后重试（${event.attempt}/${event.maxAttempts}）`, "warning");
      break;

    case "extension_error":
      toast(`扩展出错：${event.error}`, "error", 7000);
      break;

    case "bash_execution_update":
      appendBashOutput(event);
      break;

    case "entry_appended":
      break;

    default:
      break;
  }
}

function compactionReason(reason) {
  if (reason === "manual") return "手动触发";
  if (reason === "threshold") return "达到阈值";
  if (reason === "overflow") return "上下文溢出";
  return reason || "";
}

/** 发消息或收到事件前，把欢迎屏移掉。 */
function clearWelcome() {
  const welcome = $("messageList").querySelector(".welcome");
  if (welcome) welcome.remove();
}

/** 流式结束后给助手消息补上用量信息。 */
function finalizeAssistant(message) {
  const streaming = state.streamingMessage;
  if (streaming) {
    // 用权威的完整消息重渲一次，修正增量过程中可能的格式偏差
    const container = streaming.container;
    streaming.cancelPaint();
    clear(container);
    const rendered = renderAssistantMessage(message, { streamBlocks: streaming.blocks });
    for (const child of [...rendered.childNodes]) container.append(child);
    state.streamingMessage = null;
    scrollToBottom();
  } else {
    $("messageList").append(renderAssistantMessage(message));
  }

  if (message.errorMessage) {
    toast(message.errorMessage, "error", 8000);
  }
}

function finishStreaming() {
  state.streamingMessage?.flushPaint();
  state.streamingMessage = null;
}

/** 把 pi 确认的用户消息与本地乐观插入的气泡对齐。 */
function reconcileUserBubble(message) {
  const text = blocksToText(message.content);
  for (const [key, node] of state.pendingUserBubbles) {
    if (key === text) {
      state.pendingUserBubbles.delete(key);
      return;
    }
  }
  // 本地没有对应气泡（历史回放或扩展注入），直接追加
  $("messageList").append(renderUserMessage(message));
  scrollToBottom();
}

/* ───────── 右侧面板 ───────── */

async function refreshState() {
  try {
    const data = await request("get_state");
    state.model = data.model || null;
    state.thinkingLevel = data.thinkingLevel || "off";
    if (state.activeSessionPath !== (data.sessionFile || null)) {
      state.activeSessionPath = data.sessionFile || null;
      renderSessionList();
    }
    $("sessionNameValue").textContent = data.sessionName || "（未命名）";
    $("sessionIdValue").textContent = data.sessionId ? data.sessionId.slice(0, 8) : "—";
    $("autoCompactionValue").textContent = data.autoCompactionEnabled ? "开" : "关";
    $("queueModeValue").textContent = queueModeLabel(data);
    if (state.model) $("modelSelect").value = modelKey(state.model);
    $("thinkingSelect").value = state.thinkingLevel;
    if (data.isStreaming !== undefined && data.isStreaming !== state.isStreaming) {
      setStreaming(data.isStreaming);
    }
  } catch (err) {
    // 状态刷新失败不阻塞主流程
  }
}

async function refreshModels() {
  try {
    const data = await request("get_available_models");
    state.models = data.models || [];
    const select = $("modelSelect");
    clear(select);
    // 按 provider 分组，模型多的时候好找
    const groups = new Map();
    for (const model of state.models) {
      const key = model.provider || "其它";
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(model);
    }
    for (const [provider, models] of [...groups].sort((a, b) => a[0].localeCompare(b[0]))) {
      const group = el("optgroup", { label: provider });
      for (const model of models) {
        group.append(el("option", { value: modelKey(model) }, model.name || model.id));
      }
      select.append(group);
    }
    if (state.model) select.value = modelKey(state.model);
  } catch (err) {
    toast(`读取模型列表失败：${err.message}`, "error");
  }
}

async function refreshThinkingLevels() {
  try {
    const data = await request("get_available_thinking_levels");
    state.thinkingLevels = data.levels || ["off"];
    const select = $("thinkingSelect");
    clear(select);
    for (const level of state.thinkingLevels) {
      select.append(el("option", { value: level }, thinkingLabel(level)));
    }
    select.value = state.thinkingLevels.includes(state.thinkingLevel)
      ? state.thinkingLevel
      : state.thinkingLevels[0];
    select.disabled = state.thinkingLevels.length <= 1;
  } catch (err) {
    // 忽略
  }
}

function thinkingLabel(level) {
  const labels = {
    off: "关闭",
    minimal: "极少",
    low: "低",
    medium: "中",
    high: "高",
    xhigh: "很高",
    max: "最高",
  };
  return labels[level] || level;
}

/** 排队模式的中文说明。 */
function queueModeLabel(data) {
  const steering = data.steeringMode === "one-at-a-time" ? "逐条" : "全部";
  const followUp = data.followUpMode === "one-at-a-time" ? "逐条" : "全部";
  return `转向${steering} · 后续${followUp}`;
}

async function refreshCommands() {
  try {
    const data = await request("get_commands");
    state.commands = [...Object.entries(actions).map(([name, [description]]) => ({name, description, source:"工作台"})), ...(data.commands || []).filter(c => !Object.hasOwn(actions, c.name) && !c.name.startsWith("everyonecoding-permission-"))];
    renderAvailableCommands();
  } catch (err) {
    // 忽略
  }
}

let statsRequest = 0;

function renderCacheHitRate(tokens) {
  const { input, cacheRead, cacheWrite } = tokens ?? {};
  // Pi 分开统计普通输入、缓存读取和缓存写入；输出不计入分母。
  const hasCounts = [input, cacheRead, cacheWrite].every(n => Number.isFinite(n) && n >= 0);
  const promptTokens = hasCounts ? input + cacheRead + cacheWrite : 0;
  $("cacheHitRate").textContent = promptTokens > 0 ? `${(cacheRead / promptTokens * 100).toFixed(1)}%` : "—";
  $("cacheHitDetail").textContent = promptTokens > 0
    ? `命中 ${cacheRead.toLocaleString("zh-CN")} / 输入 ${promptTokens.toLocaleString("zh-CN")} token`
    : "暂无用量";
}

async function refreshStats() {
  const version = ++statsRequest;
  try {
    const data = await request("get_session_stats");
    if (version !== statsRequest) return;
    renderCacheHitRate(data.tokens);
    const usage = data.contextUsage;
    if (usage && usage.percent !== null && usage.percent !== undefined) {
      const percent = Math.round(usage.percent);
      $("contextPercent").textContent = percent + "%";
      $("contextDetail").textContent = `${formatTokens(usage.tokens)} / ${formatTokens(usage.contextWindow)}`;
      const bar = $("contextBar");
      bar.style.width = Math.min(100, percent) + "%";
      bar.className = "progress-fill" + (percent >= 90 ? " danger" : percent >= 70 ? " warn" : "");
    } else {
      $("contextPercent").textContent = "—";
      $("contextDetail").textContent = "暂无数据";
      $("contextBar").style.width = "0";
    }
    $("costValue").textContent = formatCost(data.cost);
    $("toolCallValue").textContent = data.toolCalls ?? "—";
    $("messageCountValue").textContent = data.totalMessages ?? "—";
    $("tokenValue").textContent = formatTokens(data.tokens ? data.tokens.total : null);
  } catch (err) {
    // 忽略
  }
}

/** pi 内置工具清单。RPC 协议没有暴露只读的工具列表命令，
 *  所以这里用内置清单 + 会话里实际出现过的工具名合并展示。 */
const BUILTIN_TOOLS = ["read", "write", "edit", "bash", "find", "grep", "ls"];

function renderToolTags() {
  const container = $("toolTags");
  clear(container);
  const tools = state.permissionMode === "plan" ? ["read", "grep", "find", "ls"] : BUILTIN_TOOLS;
  const seen = new Set(tools);
  if (state.permissionMode === "full") {
    for (const card of state.toolCards.values()) seen.add(card.toolName);
    for (const name of state.observedTools) seen.add(name);
  }
  for (const name of seen) {
    const observed = state.observedTools.has(name);
    container.append(
      el("span", { class: "tag" + (observed ? "" : " muted"), title: observed ? "本次会话调用过" : "内置工具" }, name),
    );
  }
}

function renderAvailableCommands() {
  const list = $("availableCommandList");
  clear(list);
  if (state.commands.length === 0) {
    list.append(el("p", { class: "command-hint" }, "暂无斜杠命令"));
  }
  for (const command of state.commands) {
    const button = el("button", { type: "button", class: "command-item" }, ...commandItemContent(command));
    button.addEventListener("click", () => applyCommand(command));
    list.append(button);
  }
}

function setAvailableCommandsOpen(open) {
  const trigger = $("availableCommandsButton");
  if (open) {
    if (trigger.disabled) return;
    hideCommandMenu();
    renderAvailableCommands();
  }
  $("availableCommands").hidden = !open;
  trigger.setAttribute("aria-expanded", String(open));
}

function renderQueue() {
  const bar = $("queueBar");
  const items = $("queueItems");
  const all = [
    ...state.queue.steering.map((text) => ({ kind: "转向", text })),
    ...state.queue.followUp.map((text) => ({ kind: "后续", text })),
  ];
  if (all.length === 0) {
    bar.hidden = true;
    return;
  }
  bar.hidden = false;
  clear(items);
  for (const item of all) {
    items.append(
      el(
        "div",
        { class: "queue-item", title: item.text },
        el("span", { class: "kind" }, item.kind),
        truncate(item.text, 40),
      ),
    );
  }
}

/* ───────── 消息列表 ───────── */

async function refreshMessages() {
  try {
    const data = await request("get_messages");
    const list = $("messageList");
    clear(list);
    state.toolCards.clear();
    state.pendingUserBubbles.clear();
    state.streamingMessage?.cancelPaint();
    state.streamingMessage = null;

    const messages = data.messages || [];
    if (messages.length === 0) {
      list.append(renderWelcome());
      return;
    }

    // 把 toolResult 关联回对应的 toolCall，重建工具卡片
    const resultsByCallId = new Map();
    for (const message of messages) {
      if (message.role === "toolResult") resultsByCallId.set(message.toolCallId, message);
    }

    for (const message of messages) {
      if (message.role === "user") {
        list.append(renderUserMessage(message));
      } else if (message.role === "assistant") {
        // 先渲染文本与思考块，再渲染它发起的工具调用
        const rendered = renderAssistantMessage(message);
        list.append(rendered);
        for (const block of message.content || []) {
          if (block && block.type === "toolCall") {
            const result = resultsByCallId.get(block.id);
            const card = new ToolCard({
              toolCallId: block.id,
              toolName: block.name,
              args: block.arguments || {},
            });
            list.append(card.node);
            if (result) {
              card.finish({
                result: { content: result.content, details: result.details },
                isError: result.isError,
              });
            }
          }
        }
      } else if (message.role === "system") {
        const node = renderSystemMessage(message);
        if (node) list.append(node);
      }
      // toolResult 已在上面随 toolCall 渲染，不再单独出现
    }
    scrollToBottom(true);
  } catch (err) {
    toast(`读取消息失败：${err.message}`, "error");
  }
}

function renderWelcome() {
  const tips = [
    ["直接描述", "让 pi 读代码、改文件、跑命令"],
    ["/", "唤出扩展命令、提示模板与技能"],
    ["@", "引用工作区里的文件"],
    ["运行中发送", "选择转向或排到完成后"],
  ];
  return el(
    "div",
    { class: "welcome" },
    el("div", { class: "welcome-label" }, "PI  /  编程工作台"),
    el("h1", { class: "welcome-title" }, "想让 Pi 从哪里开始？"),
    el("div", { class: "welcome-sub" }, "工作目录", el("code", null, state.cwd || "—")),
    el(
      "div",
      { class: "welcome-tips" },
      tips.map(([key, desc]) =>
        el("div", { class: "welcome-tip" }, el("kbd", null, key), el("span", null, desc)),
      ),
    ),
  );
}

function scrollToBottom(force) {
  const list = $("messageList");
  if (!force && !state.autoScroll) return;
  list.scrollTop = list.scrollHeight;
}

/* ───────── 会话列表 ───────── */

let historyRequest = 0;
async function refreshSessions() {
  const version = ++historyRequest;
  try {
    const data = await api.listSessions($("sessionScope").value === "all" ? null : state.cwd);
    if (version !== historyRequest) return;
    state.sessions = data.sessions || [];
    renderSessionList();
  } catch (err) {
    toast(`读取会话列表失败：${err.message}`, "error");
  }
}

function renderSessionList() {
  const container = $("sessionList");
  clear(container);
  if (state.sessions.length === 0) {
    container.append(el("div", { class: "empty-hint" }, "此目录还没有会话"));
    return;
  }
  for (const session of state.sessions) {
    const active = session.path === state.activeSessionPath;
    const node = el(
      "button",
      { type: "button", class: "list-item" + (active ? " active" : ""), "aria-current": active ? "true" : null },
      el("span", { class: "list-item-title" }, session.name || truncate(session.preview, 28) || "（空会话）"),
      el(
        "span",
        { class: "list-item-sub" },
        `${session.parentSession ? "分支副本 · " : ""}${formatTime(session.timestamp)} · ${session.messageCount} 条 · ${formatBytes(session.sizeBytes)}`,
      ),
    );
    if ($("sessionScope").value === "all") {
      node.append(el("span", { class: "list-item-sub" }, session.cwd || session.group));
    }
    node.addEventListener("click", () => {
      if ($("sessionScope").value === "all" && session.cwd !== state.cwd &&
          !window.confirm(`原会话目录：${session.cwd || session.group}\n当前工作目录：${state.cwd}\n要在当前工作目录继续这段对话吗？`)) return;
      openSession(session);
    });
    container.append(node);
  }
}

async function openSession(session) {
  if (state.isStreaming) {
    toast("pi 正在运行，先中止再切换会话", "warning");
    return;
  }
  try {
    await request("switch_session", { sessionPath: session.path }, 30000);
    state.activeSessionPath = session.path;
    renderSessionList();
    await Promise.all([refreshMessages(), refreshState(), refreshStats()]);
    showPane("conversationPane");
    toast("已切换会话", "success", 2000);
  } catch (err) {
    toast(`切换会话失败：${err.message}`, "error");
  }
}

/* ───────── 文件树 ───────── */

let treeScan = null;
let treeDirty = false;
let treeRoot = null;
const collapsedTreePaths = new Set();
function refreshWorkspaceTree() {
  if (treeScan) { treeDirty = true; return treeScan; }
  treeScan = (async () => {
    try {
      do {
        treeDirty = false;
        await scanWorkspaceTree();
      } while (treeDirty);
    } finally { treeScan = null; }
  })();
  return treeScan;
}

async function scanWorkspaceTree() {
  const root = state.cwd;
  try {
    const data = await api.workspaceTree(root, { maxDepth: 3 });
    if (root !== state.cwd) return;
    if (treeRoot !== root) collapsedTreePaths.clear();
    treeRoot = root;
    const container = $("fileTree");
    clear(container);
    if (!data.children || data.children.length === 0) {
      container.append(el("div", { class: "empty-hint" }, "空目录"));
      return;
    }
    container.append(renderTreeNodes(data.children));
    if (data.truncated) {
      container.append(el("div", { class: "empty-hint" }, "文件较多，已截断显示"));
    }
  } catch (err) {
    // 忽略
  }
}

function renderTreeNodes(nodes) {
  const fragment = document.createDocumentFragment();
  for (const node of nodes) {
    const isDir = node.type === "dir";
    const touched = !isDir && state.touchedFiles.has(node.path);
    const expandable = isDir && node.children?.length > 0;
    const row = el(
      !isDir || expandable ? "button" : "span",
      {
        type: !isDir || expandable ? "button" : null,
        "aria-expanded": expandable ? String(!collapsedTreePaths.has(node.path)) : null,
        class: `tree-node ${isDir ? "dir" : "file"}${touched ? " touched" : ""}`,
        title: node.path,
      },
      isDir ? node.name + "/" : node.name,
    );
    if (!isDir) {
      row.addEventListener("click", () => insertFileReference(node.path));
    }
    const wrapper = el("div", null, row);
    if (expandable) {
      const children = el("div", { class: "tree-children" }, renderTreeNodes(node.children));
      children.hidden = collapsedTreePaths.has(node.path);
      wrapper.append(children);
      row.addEventListener("click", () => {
        children.hidden = !children.hidden;
        row.setAttribute("aria-expanded", String(!children.hidden));
        if (children.hidden) collapsedTreePaths.add(node.path);
        else collapsedTreePaths.delete(node.path);
      });
    }
    fragment.append(wrapper);
  }
  return fragment;
}

function insertFileReference(relativePath) {
  const input = $("promptInput");
  showPane("conversationPane");
  const token = "@" + relativePath.replace(/\\/g, "/");
  input.value = input.value + (input.value && !input.value.endsWith(" ") ? " " : "") + token + " ";
  input.focus();
  autoGrow(input);
}

/** 工具动过的文件在文件树里高亮。 */
function touchFile(args) {
  if (!args || typeof args !== "object") return;
  for (const key of ["path", "file_path", "filePath"]) {
    const value = args[key];
    if (typeof value !== "string" || !value) continue;
    // 可能是绝对路径，转成相对工作区的形式
    const normalized = value.replace(/\\/g, "/");
    const cwdNormalized = (state.cwd || "").replace(/\\/g, "/").replace(/\/$/, "");
    const relative = normalized.startsWith(cwdNormalized + "/")
      ? normalized.slice(cwdNormalized.length + 1)
      : normalized;
    state.touchedFiles.add(relative);
  }
}

/* ───────── 输入与发送 ───────── */

async function sendPrompt() {
  if (state.connecting || state.switchingPermission || state.status !== "ready") return;
  const input = $("promptInput");
  const text = input.value.trim();
  if (state.loadingAttachments) return toast("附件正在读取，请稍候。", "info");
  if (!text && state.attachments.length === 0) return;

  const slash = /^\/([^\s/]+)(?:\s+([\s\S]*))?$/.exec(text);
  if (slash && state.attachments.length) return toast("命令不能附带附件，请先移除附件。", "warning");
  if (slash && Object.hasOwn(actions, slash[1])) {
    if (slash[2] && slash[1] !== "model") return toast("此快捷命令不接受参数；完整语法请使用原生 Pi。", "warning");
    input.value = ""; autoGrow(input); hideCommandMenu();
    try { await actions[slash[1]][1](slash[2]); } catch(e) {toast(e.message, "error");}
    return;
  }
  if (slash && !state.commands.some(c => c.name === slash[1])) {
    toast("当前会话未注册该命令。请从 Pi 设置打开原生 Pi 查看完整命令。", "warning"); return;
  }
  const attachments = state.attachments;
  const images = attachments.filter((item) => item.data).map(({ data, mimeType }) => ({
    type: "image", data, mimeType,
  }));
  const files = attachments.filter((item) => item.path).map(({ name, path }) => ({ name, path }));
  const message = files.length ? [text, "本地附件（可按绝对路径读取，文件内容未内嵌）：\n" +
    files.map((file) => `- ${JSON.stringify(file)}`).join("\n")].filter(Boolean).join("\n\n") : text;
  const payload = { message };
  if (images.length > 0) payload.images = images;

  // 运行中必须声明行为，否则 pi 会拒绝
  if (state.isStreaming) {
    payload.streamingBehavior = $("streamingBehavior").value;
  }

  // 乐观插入用户气泡
  clearWelcome();
  const bubble = renderUserMessage({ content: [...(message ? [{ type: "text", text: message }] : []), ...images] });
  $("messageList").append(bubble);
  state.pendingUserBubbles.set(message, bubble);

  input.value = "";
  autoGrow(input);
  state.attachments = [];
  renderAttachments();
  hideCommandMenu();
  scrollToBottom(true);

  try {
    const data = await request("prompt", payload, 20000);
    if (data.disposition === "queued") {
      toast("已加入队列", "info", 2000);
    } else if (data.disposition === "handled") {
      // 扩展命令自己处理完了，不需要等运行
      setStreaming(false);
      refreshMessages();
      refreshStats();
    }
  } catch (err) {
    toast(`发送失败：${err.message}`, "error", 7000);
    if (state.pendingUserBubbles.get(message) === bubble) {
      state.pendingUserBubbles.delete(message);
      bubble.remove();
      if (!input.value) { input.value = text; autoGrow(input); }
      state.attachments = [...attachments, ...state.attachments];
      renderAttachments();
    }
    setStreaming(false);
  }
}

async function abortRun() {
  try {
    // pi 的交互式 Esc 行为：先清队列把文字还回输入框，再中止
    const cleared = await request("clear_queue");
    const restored = [...(cleared.steering || []), ...(cleared.followUp || [])].join("\n");
    if (restored) {
      $("promptInput").value = restored;
      autoGrow($("promptInput"));
    }
    await request("abort", {}, 30000);
    setStreaming(false);
    toast("已中止", "info", 2000);
  } catch (err) {
    toast(`中止失败：${err.message}`, "error");
  }
}

async function runBash() {
  if (state.connecting || state.switchingPermission || state.status !== "ready" || state.permissionMode === "plan" || state.isDirectRunning) return;
  const input = $("promptInput");
  const command = input.value.trim();
  if (!command) {
    toast("先在输入框里写要执行的命令", "warning");
    return;
  }
  input.value = "";
  autoGrow(input);

  const card = new ToolCard({ toolCallId: `local-${Date.now()}`, toolName: "bash", args: { command } });
  $("messageList").append(card.node);
  card.applyPartial({ content: [] });
  state.toolCards.set(card.toolCallId, card);
  scrollToBottom(true);

  try {
    state.isDirectRunning = true;
    renderPermissions();
    const data = await request("bash", { command }, 600000);
    card.finish({
      result: { content: [{ type: "text", text: data.output || "" }], details: data },
      isError: data.exitCode !== 0,
    });
  } catch (err) {
    card.finish({
      result: { content: [{ type: "text", text: err.message }] },
      isError: true,
    });
  } finally {
    state.isDirectRunning = false;
    state.toolCards.delete(card.toolCallId);
    renderPermissions();
    refreshStats();
  }
}

/** RPC 的 bash 命令通过事件流式推送输出。 */
function appendBashOutput(event) {
  const card = state.toolCards.get(event.id);
  if (!card) return;
  card.outputText = (card.outputText || "") + (event.delta || "");
  card.applyPartial({ content: [{ type: "text", text: card.outputText }] });
  scrollToBottom();
}

/* ───────── 附件 ───────── */

function renderAttachments() {
  const container = $("attachmentList");
  clear(container);
  for (const item of state.attachments) {
    const node = el(
      "span",
      { class: "attachment" },
      item.data ? el("img", { src: `data:${item.mimeType};base64,${item.data}`, alt: "" }) : "",
      el("span", { class: "attachment-name", title: item.path || item.name }, item.name),
      el("button", { type: "button", title: `移除 ${item.name}`, onclick: () => removeAttachment(item.id) }, "×"),
    );
    container.append(node);
  }
}

function removeAttachment(id) {
  state.attachments = state.attachments.filter((item) => item.id !== id);
  renderAttachments();
}

const INLINE_IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
let nextAttachmentId = 0;

async function handleAttachmentFiles(files) {
  state.loadingAttachments++;
  try {
    for (const file of files) {
      try {
        const item = { id: ++nextAttachmentId, name: file.name, mimeType: file.type };
        if (INLINE_IMAGE_TYPES.has(file.type)) {
          item.data = await readFileAsBase64(file);
        }
        if (!item.data) {
          item.path = window.piGui.getAttachmentPath(file);
          if (!item.path) throw new Error("无法获取本地路径，请先将文件保存到磁盘再添加。");
        }
        state.attachments.push(item);
        renderAttachments();
      } catch (error) {
        toast(`无法添加 ${file.name}：${error.message}`, "warning");
      }
    }
  } finally {
    state.loadingAttachments--;
  }
}

function readFileAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || "");
      const base64 = result.includes(",") ? result.split(",")[1] : result;
      resolve(base64);
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

/* ───────── 斜杠命令菜单 ───────── */

function updateCommandMenu() {
  const input = $("promptInput");
  const value = input.value;
  const menu = $("commandMenu");

  // 只有以 / 开头且还没打空格时才算命令补全
  if (!value.startsWith("/") || value.includes(" ") || value.includes("\n")) {
    hideCommandMenu();
    return;
  }
  const query = value.slice(1).toLowerCase();
  state.filteredCommands = state.commands.filter(
    (command) =>
      command.name.toLowerCase().includes(query) ||
      (command.description || "").toLowerCase().includes(query),
  );
  if (state.filteredCommands.length === 0) {
    hideCommandMenu();
    return;
  }
  state.commandMenuIndex = 0;
  renderCommandMenu();
  menu.hidden = false;
}

function renderCommandMenu() {
  const menu = $("commandMenu");
  clear(menu);
  state.filteredCommands.slice(0, 12).forEach((command, index) => {
    const node = el(
      "div",
      { class: "command-item" + (index === state.commandMenuIndex ? " selected" : "") },
      ...commandItemContent(command),
    );
    node.addEventListener("mousedown", (event) => {
      event.preventDefault();
      applyCommand(command);
    });
    menu.append(node);
  });
}

function commandItemContent(command) {
  return [
    el("span", { class: "command-name" }, "/" + command.name),
    el("span", { class: "command-desc" }, command.description || ""),
    el("span", { class: "command-source" }, sourceLabel(command.source)),
  ];
}

function sourceLabel(source) {
  if (source === "extension") return "扩展";
  if (source === "skill") return "技能";
  if (source === "prompt") return "模板";
  return source || "";
}

function applyCommand(command) {
  const input = $("promptInput");
  input.value = "/" + command.name + " ";
  hideCommandMenu();
  setAvailableCommandsOpen(false);
  autoGrow(input);
  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);
}

function hideCommandMenu() {
  $("commandMenu").hidden = true;
  state.filteredCommands = [];
}

function moveCommandSelection(delta) {
  if (state.filteredCommands.length === 0) return;
  const max = Math.min(state.filteredCommands.length, 12) - 1;
  state.commandMenuIndex = Math.max(0, Math.min(max, state.commandMenuIndex + delta));
  renderCommandMenu();
}

/* ───────── 扩展 UI ───────── */

function showPermissionApproval(record) {
  const dialog = $("permissionDialog");
  if (dialog.open || state.status !== "ready") {
    void api.respondExtensionUi({ id: record.id, confirmed: false });
    return;
  }
  $("permissionProject").textContent = `当前项目：${state.cwd}`;
  $("permissionDetails").textContent = record.message || "";
  dialog.returnValue = "deny";
  const timer = setTimeout(() => dialog.close("deny"), 90000);
  dialog.addEventListener("close", () => {
    clearTimeout(timer);
    const confirmed = dialog.returnValue === "allow";
    $("permissionDetails").textContent = "";
    void api.respondExtensionUi({ id: record.id, confirmed });
  }, { once: true });
  dialog.showModal();
}

async function handleExtensionUi(record) {
  if (state.permissionMode === "ask" && record.method === "confirm" && record.title === "批准 Pi 工具执行") {
    showPermissionApproval(record);
    return;
  }
  switch (record.method) {
    case "select":
      openDialog({
        title: record.title || "请选择",
        body: (close) => {
          const list = el("div", { class: "option-list" });
          for (const option of record.options || []) {
            const item = el("div", { class: "option-item" }, option);
            item.addEventListener("click", () => close({ value: option }));
            list.append(item);
          }
          return list;
        },
        foot: (close) => [
          el("button", { class: "ghost-button", onclick: () => close({ cancelled: true }) }, "取消"),
        ],
        onClose: (response) => api.respondExtensionUi({ id: record.id, ...response }),
      });
      break;

    case "confirm":
      openDialog({
        title: record.title || "请确认",
        body: () => el("p", { class: "modal-message" }, record.message || ""),
        foot: (close) => [
          el("button", { class: "ghost-button", onclick: () => close({ cancelled: true }) }, "取消"),
          el("button", { class: "ghost-button", onclick: () => close({ confirmed: false }) }, "否"),
          el("button", { class: "primary-button", onclick: () => close({ confirmed: true }) }, "是"),
        ],
        onClose: (response) => api.respondExtensionUi({ id: record.id, ...response }),
      });
      break;

    case "input": {
      let field;
      openDialog({
        title: record.title || "请输入",
        body: () => {
          field = el("input", { class: "modal-input", placeholder: record.placeholder || "" });
          return field;
        },
        foot: (close) => [
          el("button", { class: "ghost-button", onclick: () => close({ cancelled: true }) }, "取消"),
          el(
            "button",
            { class: "primary-button", onclick: () => close({ value: field.value }) },
            "确定",
          ),
        ],
        onClose: (response) => api.respondExtensionUi({ id: record.id, ...response }),
        onMount: () => field && field.focus(),
      });
      break;
    }

    case "editor": {
      let field;
      openDialog({
        title: record.title || "编辑内容",
        wide: true,
        body: () => {
          field = el("textarea", { class: "modal-textarea" });
          field.value = record.prefill || "";
          return field;
        },
        foot: (close) => [
          el("button", { class: "ghost-button", onclick: () => close({ cancelled: true }) }, "取消"),
          el(
            "button",
            { class: "primary-button", onclick: () => close({ value: field.value }) },
            "确定",
          ),
        ],
        onClose: (response) => api.respondExtensionUi({ id: record.id, ...response }),
        onMount: () => field && field.focus(),
      });
      break;
    }

    case "notify":
      toast(record.message || "", record.notifyType || "info", 5000);
      break;

    case "setStatus":
      if (record.statusText) {
        state.extensionStatus.set(record.statusKey, record.statusText);
      } else {
        state.extensionStatus.delete(record.statusKey);
      }
      renderExtensionStatus();
      break;

    case "setWidget": {
      const key = record.widgetKey;
      if (!record.widgetLines) {
        state.widgets.delete(key);
      } else {
        state.widgets.set(key, { lines: record.widgetLines, placement: record.widgetPlacement });
      }
      renderWidgets();
      break;
    }

    case "setTitle":
      document.title = record.title || "everyonecoding";
      break;

    case "set_editor_text":
      $("promptInput").value = record.text || "";
      autoGrow($("promptInput"));
      $("promptInput").focus();
      break;

    default:
      break;
  }
}

function renderExtensionStatus() {
  const parts = [...state.extensionStatus.values()];
  $("extensionStatus").textContent = parts.join(" · ");
}

function renderWidgets() {
  const above = [];
  const below = [];
  for (const widget of state.widgets.values()) {
    (widget.placement === "belowEditor" ? below : above).push(widget.lines.join("\n"));
  }
  const aboveNode = $("widgetAbove");
  const belowNode = $("widgetBelow");
  aboveNode.hidden = above.length === 0;
  belowNode.hidden = below.length === 0;
  aboveNode.textContent = above.join("\n\n");
  belowNode.textContent = below.join("\n\n");
}

/* ───────── 弹窗 ───────── */

/**
 * 通用弹窗。close(response) 会关闭弹窗并把 response 交给 onClose。
 * 按 Esc 等同于取消（cancelled: true）。
 */
function openDialog({ title, wide, body, foot, onClose, onMount }) {
  const layer = $("modalLayer");
  const close = (response) => {
    layer.hidden = true;
    clear(layer);
    document.removeEventListener("keydown", onKey, true);
    if (onClose) onClose(response);
  };
  const onKey = (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      close({ cancelled: true });
    }
  };
  document.addEventListener("keydown", onKey, true);

  const modal = el(
    "div",
    { class: "modal" + (wide ? " wide" : "") },
    el("div", { class: "modal-head" }, el("div", { class: "modal-title" }, title)),
    el("div", { class: "modal-body" }, body ? body(close) : null),
    el("div", { class: "modal-foot" }, foot ? foot(close) : null),
  );
  clear(layer);
  layer.append(modal);
  layer.hidden = false;
  if (onMount) onMount();
}

/* ───────── 主题 ───────── */

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  state.theme = theme;
}

/* ───────── 杂项 ───────── */

function autoGrow(textarea) {
  textarea.style.height = "auto";
  textarea.style.height = Math.min(220, textarea.scrollHeight) + "px";
}

async function pickDirectory() {
  const result = await api.pickDirectory();
  if (!result.ok) return;
  await startPi(result.path);
}

async function restartPi() {
  state.connecting = true;
  renderPermissions();
  setConnection("starting", "正在重启 pi…");
  try {
    const result = await api.restart();
    if (result.ok) {
      await afterReady();
      toast("pi 已重启", "success", 2000);
    } else {
      setConnection("error", result.error || "重启失败");
      toast(`重启失败：${result.error}`, "error", 7000);
    }
  } finally {
    state.connecting = false;
    renderPermissions();
  }
}

async function compactContext() {
  try {
    await request("compact", {}, 600000);
  } catch (err) {
    toast(`压缩失败：${err.message}`, "error");
  }
}

async function cloneSession() {
  const button = $("cloneButton");
  if (button.disabled) return;
  button.disabled = true;
  try {
    await request("clone", {}, 30000);
    // 结果由分支组件通知；只刷新历史列表，不重绘对话或改变当前选择。
    await refreshSessions();
  } catch (err) {
    toast(`克隆失败：${err.message}`, "error");
  } finally {
    button.disabled = false;
  }
}

async function exportHtml() {
  try {
    const data = await request("export_html", {}, 120000);
    toast(`已导出：${data.path || data.file || "完成"}`, "success", 6000);
  } catch (err) {
    toast(`导出失败：${err.message}`, "error");
  }
}

async function renameSession() {
  const current = $("sessionNameValue").textContent;
  let field;
  openDialog({
    title: "重命名会话",
    body: () => {
      field = el("input", { class: "modal-input", placeholder: "会话名称" });
      field.value = current === "（未命名）" ? "" : current;
      return field;
    },
    foot: (close) => [
      el("button", { class: "ghost-button", onclick: () => close(null) }, "取消"),
      el("button", { class: "primary-button", onclick: () => close(field.value.trim()) }, "确定"),
    ],
    onClose: async (value) => {
      if (value === null) return;
      try {
        await request("set_session_name", { name: value });
        await refreshState();
        await refreshSessions();
      } catch (err) {
        toast(`重命名失败：${err.message}`, "error");
      }
    },
    onMount: () => field && field.focus(),
  });
}

async function newSession() {
  if (state.isStreaming) {
    toast("pi 正在运行，先中止再新建", "warning");
    return;
  }
  try {
    const result = await request("new_session", {}, 30000);
    if (result.cancelled) return toast("新建会话已取消，原上下文未变。", "warning");
    state.pendingUserBubbles.clear();
    state.activeSessionPath = null;
    await Promise.all([refreshMessages(), refreshState(), refreshStats(), refreshSessions()]);
    showPane("conversationPane");
    toast("已新建会话", "success", 2000);
  } catch (err) {
    toast(`新建失败：${err.message}`, "error");
  }
}

/* ───────── 事件绑定 ───────── */

function bindVisualProject(dialog, showStatus, onChange = () => {}) {
  const container = dialog.querySelector("[data-visual-project]");
  container.append($("visualProjectTemplate").content.cloneNode(true));
  const mode = container.querySelector("[data-project-mode]");
  const display = container.querySelector("[data-project-path]");
  const pick = container.querySelector("[data-project-pick]");
  const follow = container.querySelector("[data-project-follow]");
  let project = null;
  const root = () => project ?? state.cwd;
  function render() {
    mode.textContent = project ? "手动指定项目" : "自动 · 跟随当前开发项目";
    display.textContent = root() || "尚未选择工作目录";
    follow.hidden = project === null;
  }
  function setBusy(busy) {
    pick.disabled = busy;
    follow.disabled = busy;
  }
  pick.addEventListener("click", async () => {
    setBusy(true);
    try {
      const result = await api.pickVisualProject(project);
      if (result.error) throw new Error(result.error);
      if (!result.ok || !dialog.open) return;
      project = result.path;
      render();
      showStatus("");
      onChange();
    } catch (error) {
      showStatus(error.message, true);
    } finally {
      setBusy(false);
    }
  });
  follow.addEventListener("click", () => {
    project = null;
    render();
    showStatus("");
    onChange();
  });
  return { render, root, override: () => project, setBusy, isPicking: () => pick.disabled };
}

function bindSourceAtlas() {
  const dialog = $("atlasDialog");
  const form = $("atlasForm");
  const submit = $("atlasSubmit");
  const cancel = $("atlasCancel");
  const status = $("atlasStatus");
  function showStatus(text, isError = false) {
    status.textContent = text;
    status.hidden = !text;
    status.classList.toggle("is-error", isError);
  }
  const project = bindVisualProject(dialog, showStatus);
  $("atlasButton").addEventListener("click", () => {
    showStatus("");
    project.render();
    dialog.showModal();
  });
  cancel.addEventListener("click", () => dialog.close());
  dialog.addEventListener("cancel", event => { if (submit.disabled) event.preventDefault(); });
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (submit.disabled || project.isPicking()) return;
    submit.disabled = cancel.disabled = true;
    project.setBusy(true);
    showStatus("正在打开图谱…");
    try {
      const result = await api.openSourceAtlas(project.override());
      if (!result.ok) throw new Error(result.error);
      dialog.close();
    } catch (error) {
      showStatus(error.message, true);
    } finally {
      submit.disabled = cancel.disabled = false;
      project.setBusy(false);
    }
  });
}

function bindProjectRunner() {
  const start = $("projectStart"), stop = $("projectStop");
  let busy = false, version = 0;
  async function refresh() {
    const id = ++version, cwd = state.cwd;
    if (busy || !cwd || state.connecting) { start.disabled = stop.disabled = true; return; }
    const result = await api.projectRun("status", cwd).catch(() => ({ ok: false }));
    if (id !== version || cwd !== state.cwd) return;
    start.disabled = !result.ok || result.running;
    stop.disabled = !result.ok || !result.running;
  }
  async function act(action) {
    if (busy || state.connecting) return;
    busy = true; version++; start.disabled = stop.disabled = true;
    try {
      const result = await api.projectRun(action, state.cwd);
      if (!result.ok) throw new Error(result.error);
      toast(action === "start" ? `已执行 ${result.command}` : "已发送项目停止请求", "info");
    } catch (error) { toast(error.message, "error"); }
    finally { busy = false; refresh(); }
  }
  start.onclick = () => act("start"); stop.onclick = () => act("stop");
  refresh(); window.setInterval(refresh, 1000);
}

function bindFrontendPreview() {
  const button = $("frontendPreviewButton");
  const dialog = $("frontendPreviewDialog");
  const url = $("frontendPreviewUrl");
  const status = $("frontendPreviewStatus");
  const html = $("frontendPreviewHtml");
  const auto = $("frontendPreviewAuto");
  const submit = $("frontendPreviewSubmit");
  const cancel = $("frontendPreviewCancel");
  let opening = false;

  function showStatus(text, isError = false) {
    status.textContent = text;
    status.hidden = !text;
    status.classList.toggle("is-error", isError);
  }

  const addresses = new Map();
  const project = bindVisualProject(dialog, showStatus, restoreAddress);
  function restoreAddress() {
    url.value = addresses.get(project.root()) || "";
  }
  url.addEventListener("input", () => addresses.set(project.root(), url.value));

  async function open(mode) {
    if (opening || project.isPicking()) return;
    if (mode === "url" && !url.value.trim()) {
      showStatus("请输入本机开发服务地址。", true);
      url.focus();
      return;
    }
    opening = true;
    for (const control of [url, html, auto, submit, cancel]) control.disabled = true;
    project.setBusy(true);
    showStatus(mode === "html" ? "请选择 HTML 文件…" : "正在打开预览…");
    try {
      const result = await api.openFrontendPreview({ mode, url: url.value.trim(), project: project.override() });
      if (!result.ok) throw new Error(result.error);
      if (result.canceled) showStatus("");
      else dialog.close();
    } catch (error) {
      showStatus(error.message, true);
    } finally {
      opening = false;
      for (const control of [url, html, auto, submit, cancel]) control.disabled = false;
      project.setBusy(false);
      if (dialog.open) (mode === "url" ? url : mode === "auto" ? auto : html).focus();
    }
  }

  button.addEventListener("click", () => {
    showStatus("");
    project.render();
    restoreAddress();
    dialog.showModal();
  });
  cancel.addEventListener("click", () => dialog.close());
  dialog.addEventListener("cancel", (event) => { if (opening) event.preventDefault(); });
  html.addEventListener("click", () => void open("html"));
  auto.addEventListener("click", () => void open("auto"));
  $("frontendPreviewForm").addEventListener("submit", (event) => {
    event.preventDefault();
    void open("url");
  });
}

function renderProxySettings() {
  const select = el("select", { id: "proxyMode", class: "modal-input", disabled: true },
    el("option", { value: "system" }, "跟随系统代理（默认）"),
    el("option", { value: "direct" }, "不使用代理（直连）"));
  const status = el("p", { id: "proxySettingsStatus", class: "preview-status", role: "status" });
  let savedMode;
  const save = el("button", { id: "proxySettingsSave", type: "submit", class: "ghost-button", disabled: true }, "保存代理设置");
  select.addEventListener("change", () => { save.disabled = select.value === savedMode; });
  const form = el("form", { onsubmit: async event => {
    event.preventDefault();
    if (save.disabled) return;
    select.disabled = save.disabled = true;
    try {
      const result = await api.saveProxySettings(select.value);
      if (!result.ok) throw new Error(result.error);
      savedMode = select.value;
      status.textContent = result.restartRequired ? "代理设置已保存，重启工作台后生效。" : "代理设置已保存，当前已生效。";
    } catch (error) {
      status.textContent = `保存失败：${error.message}`;
    } finally {
      select.disabled = false;
      save.disabled = select.value === savedMode;
    }
  } }, el("div", { class: "pi-settings-row" }, el("label", { for: "proxyMode" }, "网络连接方式"), select, save), status);
  api.proxySettings().then(settings => {
    if (!settings.ok) throw new Error(settings.error);
    select.value = savedMode = settings.mode;
    select.disabled = false;
    if (settings.mode !== settings.activeMode) status.textContent = "已保存的设置将在重启后生效。";
  }).catch(error => { status.textContent = `读取代理设置失败：${error.message}`; });
  return el("section", { class: "pi-settings-section" }, el("h3", {}, "代理设置"), form,
    el("p", { class: "modal-message" }, "保存后重启工作台生效，不修改系统代理。跟随模式下，Pi 优先使用 Windows 手动 HTTP(S) 代理，否则沿用启动环境的代理变量；Pi 不解析 PAC 脚本。"));
}

function renderPiUpdate() {
  const status = el("p", { id: "piUpdateStatus", class: "preview-status", role: "status" });
  const button = el("button", { id: "piUpdateButton", class: "ghost-button", onclick: async () => {
    button.disabled = true;
    status.textContent = "正在检测 Pi 更新…";
    try {
      const result = await api.checkPiUpdate();
      if (!result.ok) throw new Error(result.error);
      const { current, latest, installed } = result;
      status.textContent = installed
        ? `Pi 已从 ${current} 更新到 ${installed}。请重启工作台以使用新版本。`
        : `本机 Pi ${current}，最新稳定版 ${latest}，无需更新。`;
    } catch (error) {
      status.textContent = `未完成检测或更新：${error.message}`;
    } finally {
      button.disabled = false;
    }
  } }, "检测并更新");
  return el("section", { class: "pi-settings-section" }, el("h3", {}, "Pi CLI 更新"), button, status,
    el("p", { class: "modal-message" }, "发现新稳定版时自动安装。更新完成后请重启工作台。"));
}

// 只切换窄屏视图，不重建面板，保留草稿、列表和原有事件绑定。
function showPane(id) {
  $("app").dataset.pane = id;
  for (const button of $("paneNav").querySelectorAll("button")) {
    button.setAttribute("aria-pressed", String(button.getAttribute("aria-controls") === id));
  }
}

function bindWorkbenchLayout() {
  for (const button of $("paneNav").querySelectorAll("button")) {
    button.addEventListener("click", () => showPane(button.getAttribute("aria-controls")));
  }
  const toggle = $("toolbarToggle");
  const panel = $("toolbarPanel");
  const close = () => toggle.setAttribute("aria-expanded", "false");
  toggle.addEventListener("click", () => {
    toggle.setAttribute("aria-expanded", String(toggle.getAttribute("aria-expanded") !== "true"));
  });
  document.addEventListener("pointerdown", (event) => {
    if (!panel.contains(event.target) && !toggle.contains(event.target) && !document.querySelector("dialog[open], #modalLayer:not([hidden])")) close();
  });
  panel.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || toggle.getAttribute("aria-expanded") !== "true") return;
    close();
    toggle.focus();
  });
  toggle.addEventListener("keydown", (event) => { if (event.key === "Escape") close(); });
  matchMedia("(max-width: 1120px)").addEventListener("change", close);
}

function bindStaticEvents() {
  bindWorkbenchLayout();
  $("piSettings").addEventListener("click", showPiSettings);
  api.onPiUpdateProgress(({ latest }) => {
    const status = $("piUpdateStatus");
    if (status) status.textContent = `发现 Pi 新版本 ${latest}，正在自动安装…`;
  });
  $("permissionMode").addEventListener("change", changePermission);
  renderPermissions();
  bindSourceAtlas();
  bindFrontendPreview();
  bindProjectRunner();
  const input = $("promptInput");

  input.addEventListener("input", () => {
    setAvailableCommandsOpen(false);
    autoGrow(input);
    updateCommandMenu();
  });

  input.addEventListener("keydown", (event) => {
    const menuOpen = !$("commandMenu").hidden;
    if (menuOpen && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
      event.preventDefault();
      moveCommandSelection(event.key === "ArrowDown" ? 1 : -1);
      return;
    }
    if (menuOpen && event.key === "Tab") {
      event.preventDefault();
      const command = state.filteredCommands[state.commandMenuIndex];
      if (command) applyCommand(command);
      return;
    }
    if (menuOpen && event.key === "Escape") {
      event.preventDefault();
      hideCommandMenu();
      return;
    }
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      if (menuOpen && !state.commands.some(c => `/${c.name}` === input.value.trim())) {
        const command = state.filteredCommands[state.commandMenuIndex];
        if (command) {
          applyCommand(command);
          return;
        }
      }
      sendPrompt();
    }
  });

  function addTransferredFiles(event, transfer) {
    const files = [...(transfer?.files || [])];
    if (!files.length) return;
    event.preventDefault();
    if ([...(transfer.items || [])].some((item) => item.webkitGetAsEntry?.()?.isDirectory)) {
      return toast("附件不支持文件夹，请选择其中的文件或先打包。", "warning");
    }
    void handleAttachmentFiles(files);
  }
  input.addEventListener("paste", (event) => addTransferredFiles(event, event.clipboardData));

  const pane = $("conversationPane");
  pane.addEventListener("dragover", (event) => event.preventDefault());
  pane.addEventListener("drop", (event) => addTransferredFiles(event, event.dataTransfer));

  $("sendButton").addEventListener("click", sendPrompt);
  $("abortButton").addEventListener("click", abortRun);
  const commandsButton = $("availableCommandsButton");
  const commandsPanel = $("availableCommands");
  commandsButton.addEventListener("click", () => {
    const open = commandsPanel.hidden;
    setAvailableCommandsOpen(open);
    if (open && !commandsPanel.hidden) commandsPanel.querySelector("button:not(:disabled)")?.focus();
  });
  document.addEventListener("pointerdown", (event) => {
    if (!commandsPanel.hidden && !commandsPanel.contains(event.target) && !commandsButton.contains(event.target)) {
      setAvailableCommandsOpen(false);
    }
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || commandsPanel.hidden || event.defaultPrevented) return;
    setAvailableCommandsOpen(false);
    if (commandsPanel.contains(event.target)) {
      event.preventDefault();
      commandsButton.focus();
    }
  });
  $("bashButton").addEventListener("click", () => {
    setAvailableCommandsOpen(false);
    input.focus();
    void runBash();
  });
  $("attachmentInput").addEventListener("change", (event) => {
    void handleAttachmentFiles([...event.target.files]);
    event.target.value = "";
  });

  $("modelSelect").addEventListener("change", async (event) => {
    try {
      await switchModel(event.target.value);
    } catch (err) {
      toast(`切换模型失败：${err.message}`, "error");
      await refreshState();
    }
  });

  $("thinkingSelect").addEventListener("change", async (event) => {
    try {
      await request("set_thinking_level", { level: event.target.value });
      state.thinkingLevel = event.target.value;
    } catch (err) {
      toast(`设置思考级别失败：${err.message}`, "error");
      await refreshState();
    }
  });

  $("cwdButton").addEventListener("click", pickDirectory);
  $("restartButton").addEventListener("click", restartPi);
  $("newSessionButton").addEventListener("click", newSession);
  $("sessionScope").addEventListener("change", refreshSessions);
  $("refreshSessionsButton").addEventListener("click", refreshSessions);
  $("refreshTreeButton").addEventListener("click", refreshWorkspaceTree);
  $("compactButton").addEventListener("click", compactContext);
  $("cloneButton").addEventListener("click", cloneSession);
  $("exportButton").addEventListener("click", exportHtml);
  $("renameSessionButton").addEventListener("click", renameSession);
  $("clearQueueButton").addEventListener("click", async () => {
    try {
      const data = await request("clear_queue");
      const restored = [...(data.steering || []), ...(data.followUp || [])].join("\n");
      if (restored) {
        $("promptInput").value = restored;
        autoGrow($("promptInput"));
      }
      toast("队列已清空", "info", 2000);
    } catch (err) {
      toast(`清空队列失败：${err.message}`, "error");
    }
  });

  $("themeButton").addEventListener("click", () => {
    applyTheme(state.theme === "dark" ? "light" : "dark");
  });

  $("treeButton").addEventListener("click", () => window.ForkTree.open());

  // 用户往上翻时停止自动滚动
  const list = $("messageList");
  list.addEventListener("scroll", () => {
    const distance = list.scrollHeight - list.scrollTop - list.clientHeight;
    state.autoScroll = distance < 60;
  });
}

// 脚本位于 body 末尾，DOMContentLoaded 可能已经触发过，
// 所以直接判断 readyState 而不是等事件。
// 启动失败必须显式暴露，否则界面上只会看到「未连接」而不知道原因。
function runBootstrap() {
  bootstrap().catch((err) => {
    console.error("[everyonecoding] 启动失败:", err);
    setConnection("error", `启动失败：${err.message}`);
    toast(`界面启动失败：${err.message}`, "error", 12000);
  });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", runBootstrap);
} else {
  runBootstrap();
}
})();
