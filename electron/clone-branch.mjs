import { existsSync } from "node:fs";
import { SessionManager } from "@earendil-works/pi-coding-agent";

export default function cloneBranch(pi) {
  pi.registerCommand("everyonecoding-clone-branch", {
    description: "保存当前分支的独立副本，不切换会话",
    handler: (_args, ctx) => {
      const current = ctx.sessionManager;
      const source = current.getSessionFile();
      const leaf = current.getLeafId();
      if (!leaf || !source || !existsSync(source)) {
        ctx.ui.notify("当前还没有已保存的对话可供克隆。", "warning");
        return;
      }
      try {
        // 只在独立的管理器上分叉。ctx.fork 和原生 clone 都会替换正在运行的会话。
        const copy = SessionManager.open(source, current.getSessionDir());
        const file = copy.createBranchedSession(leaf);
        if (!file || !existsSync(file)) throw new Error("当前分支还没有已保存的消息。");
        ctx.ui.notify("已克隆分支，仍在原会话。可从会话列表打开副本。", "info");
      } catch (error) {
        ctx.ui.notify(`克隆失败：${error.message}`, "error");
      }
    },
  });
}
