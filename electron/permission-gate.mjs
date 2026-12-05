// Loaded explicitly by the Pi CLI in restricted modes; no project extension is trusted here.
const READ_ONLY = new Set(["read", "grep", "find", "ls"]);
const APPROVAL_TITLE = "批准 Pi 工具执行";

export default function permissionGate(pi) {
  const mode = process.env.PI_GUI_PERMISSION_MODE;
  const reason = "当前为「计划」权限，只能读取和分析，不能修改文件或运行命令。";

  async function approve(tool, args, ctx) {
    if (!ctx.hasUI || ctx.signal?.aborted) return false;
    // Render structured data as text, keeping arguments visible and escaping display-control characters.
    const details = JSON.stringify(args, null, 2).replace(/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, (char) =>
      "\\u" + char.charCodeAt(0).toString(16).padStart(4, "0"));
    return (await ctx.ui.confirm(APPROVAL_TITLE, `${tool}\n\n${details}`, {
      timeout: 90000,
      signal: ctx.signal,
    })) === true && !ctx.signal?.aborted;
  }

  pi.on("tool_call", async (event, ctx) => {
    if (READ_ONLY.has(event.toolName)) return;
    if (mode !== "ask") return { block: true, reason };
    if (!(await approve(event.toolName, event.input, ctx))) {
      return { block: true, reason: "此工具调用未获批准，没有执行。" };
    }
  });

  // Direct commands in the composer use RPC bash, not the model's bash tool.
  pi.on("user_bash", async (event, ctx) => {
    if (mode !== "ask") throw new Error(reason);
    if (!(await approve("直接执行命令", { command: event.command }, ctx))) {
      throw new Error("此命令未获批准，没有执行。");
    }
  });

  pi.on("before_agent_start", (event) => ({
    systemPrompt: `${event.systemPrompt}\n\n${mode === "plan"
      ? "当前是计划模式。可以只读调研；请给出实施步骤和验证方案，不要尝试执行命令或修改文件。"
      : "当前是审批模式。写文件、编辑文件或执行命令须经用户逐次批准。未获批准就停止该操作，不要尝试绕过。"}`,
  }));

  // The bridge checks this before accepting any renderer command.
  pi.registerCommand(`everyonecoding-permission-${mode}`, { handler: async () => {} });
}
