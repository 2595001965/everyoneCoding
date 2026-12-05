"use strict";

/**
 * 桥接层冒烟测试：不启动 Electron，直接验证 pi RPC 通道。
 * 用法：node scripts/smoke-bridge.js [cwd]
 */

const path = require("node:path");
const { PiBridge } = require("../electron/pi-bridge");

const cwd = process.argv[2] || process.cwd();
const events = [];

const bridge = new PiBridge({
  cwd,
  onEvent: (event) => {
    events.push(event.type);
    if (event.type === "tool_execution_start") {
      console.log(`  [事件] 工具开始 ${event.toolName}`);
    }
  },
  onStatus: ({ status, error, launcher }) => {
    console.log(`[状态] ${status}${launcher ? ` (启动器: ${launcher})` : ""}${error ? ` - ${error}` : ""}`);
  },
  onExtensionUi: (request) => {
    console.log(`  [扩展请求] ${request.method}: ${request.title || request.message || ""}`);
  },
  onStderr: (text) => process.stderr.write(`[pi stderr] ${text}`),
});

(async () => {
  try {
    console.log(`工作目录: ${cwd}\n`);
    await bridge.start();

    const state = await bridge.request("get_state");
    console.log("get_state ->", {
      model: state.model ? state.model.id : null,
      thinkingLevel: state.thinkingLevel,
      isStreaming: state.isStreaming,
      sessionId: state.sessionId,
      messageCount: state.messageCount,
    });

    const models = await bridge.request("get_available_models");
    console.log(`get_available_models -> ${models.models.length} 个模型`);
    if (models.models.length > 0) {
      console.log("  前几个:", models.models.slice(0, 4).map((m) => m.id).join(", "));
    }

    const levels = await bridge.request("get_available_thinking_levels");
    console.log("get_available_thinking_levels ->", levels.levels);

    const commands = await bridge.request("get_commands");
    console.log(`get_commands -> ${commands.commands.length} 个命令`);
    for (const cmd of commands.commands.slice(0, 6)) {
      console.log(`  /${cmd.name} (${cmd.source}) ${cmd.description || ""}`);
    }

    const stats = await bridge.request("get_session_stats");
    console.log("get_session_stats ->", {
      totalMessages: stats.totalMessages,
      contextUsage: stats.contextUsage,
      cost: stats.cost,
    });

    const tree = await bridge.request("get_tree");
    console.log(`get_tree -> 根节点 ${tree.tree.length} 个, leafId=${tree.leafId}`);

    console.log("\n握手与全部只读命令均正常。");
    console.log("收到的事件类型:", [...new Set(events)].join(", ") || "(无)");
  } catch (err) {
    console.error("\n失败:", err.message);
    if (bridge.stderrTail.length) {
      console.error("pi stderr 尾部:\n" + bridge.stderrTail.join(""));
    }
    process.exitCode = 1;
  } finally {
    await bridge.stop();
  }
})();
