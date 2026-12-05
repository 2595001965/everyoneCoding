"use strict";

/**
 * 事件流验证：发一条真实 prompt，完整记录 pi 推送的事件结构，
 * 用来确认前端的渲染分支覆盖到了实际会出现的所有字段。
 *
 * 用法：node scripts/trace-events.js [cwd] [prompt]
 */

const { PiBridge } = require("../electron/pi-bridge");

const cwd = process.argv[2] || process.cwd();
const prompt =
  process.argv[3] || "用 bash 工具执行 `echo everyonecoding-probe`，然后用一句话说明结果。";

const bridge = new PiBridge({
  cwd,
  onEvent: (event) => logEvent(event),
  onStatus: ({ status, error }) => console.log(`[状态] ${status}${error ? ` - ${error}` : ""}`),
  onExtensionUi: (req) => {
    console.log(`\n=== 扩展 UI 请求 ===\n${JSON.stringify(req, null, 2)}`);
    bridge.respondExtensionUi({ id: req.id, cancelled: true });
  },
  onStderr: () => {},
});

let streamingText = "";

function logEvent(event) {
  const { type } = event;
  switch (type) {
    case "agent_start":
    case "turn_start":
      console.log(`\n--- ${type}`);
      break;
    case "message_start":
      console.log(`\n--- message_start role=${event.message.role}`);
      break;
    case "message_update": {
      const ame = event.assistantMessageEvent;
      if (ame.type === "text_delta") {
        streamingText += ame.delta;
        process.stdout.write(ame.delta);
      } else if (ame.type === "thinking_delta") {
        process.stdout.write(`[思考:${ame.delta.length}字]`);
      } else {
        console.log(`\n    [message_update] ${ame.type} keys=${Object.keys(ame).join(",")}`);
      }
      break;
    }
    case "message_end": {
      const m = event.message;
      console.log(`\n--- message_end role=${m.role}`);
      if (m.role === "assistant") {
        console.log(`    stopReason=${m.stopReason} blocks=${m.content.map((b) => b.type).join(",")}`);
        console.log(`    usage=${JSON.stringify(m.usage)}`);
        if (m.errorMessage) console.log(`    errorMessage=${m.errorMessage}`);
      }
      break;
    }
    case "tool_execution_start":
      console.log(`\n--- tool_execution_start ${event.toolName} id=${event.toolCallId}`);
      console.log(`    args=${JSON.stringify(event.args).slice(0, 300)}`);
      break;
    case "tool_execution_update":
      console.log(`--- tool_execution_update ${event.toolName}`);
      console.log(`    partialResult=${JSON.stringify(event.partialResult).slice(0, 300)}`);
      break;
    case "tool_execution_end": {
      console.log(`--- tool_execution_end ${event.toolName} isError=${event.isError} ${event.durationMs}ms`);
      const result = event.result || {};
      console.log(`    result keys=${Object.keys(result).join(",")}`);
      console.log(`    result.content=${JSON.stringify(result.content).slice(0, 300)}`);
      console.log(`    result.details=${JSON.stringify(result.details ?? null).slice(0, 400)}`);
      break;
    }
    case "turn_end":
      console.log(`\n--- turn_end toolResults=${event.toolResults.length}`);
      break;
    case "agent_end":
      console.log(`\n--- agent_end messages=${event.messages.length} willRetry=${event.willRetry}`);
      break;
    case "agent_settled":
      console.log(`\n--- agent_settled aborted=${event.aborted}`);
      break;
    default:
      console.log(`\n--- ${type} ${JSON.stringify(event).slice(0, 400)}`);
  }
}

(async () => {
  try {
    await bridge.start();
    console.log(`\n===== 发送 prompt =====\n${prompt}\n`);
    const res = await bridge.request("prompt", { message: prompt });
    console.log(`\nprompt 响应: disposition=${res.disposition}`);

    // 等到 agent_settled
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("等待 agent_settled 超时")), 120000);
      const original = bridge.onEvent;
      bridge.onEvent = (event) => {
        original(event);
        if (event.type === "agent_settled") {
          clearTimeout(timer);
          bridge.onEvent = original;
          resolve();
        }
      };
    });

    const stats = await bridge.request("get_session_stats");
    console.log("\n===== 会话统计 =====");
    console.log(JSON.stringify(stats, null, 2));

    const entries = await bridge.request("get_entries");
    console.log(`\n===== 条目 ${entries.entries.length} 个, leafId=${entries.leafId} =====`);
    for (const e of entries.entries) {
      const summary =
        e.type === "message"
          ? `role=${e.message.role}`
          : JSON.stringify(e).slice(0, 120);
      console.log(`  ${e.id} parent=${e.parentId} type=${e.type} ${summary}`);
    }
  } catch (err) {
    console.error("\n失败:", err.message);
    process.exitCode = 1;
  } finally {
    await bridge.stop();
  }
})();
