"use strict";
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const exec = promisify(execFile);
async function run(cwd, args) {
  return (await exec("git", ["--no-pager", "--literal-pathspecs", ...args], { cwd, windowsHide: true, timeout: 30000, maxBuffer: 4 * 1024 * 1024, env: { ...process.env, LC_ALL: "C", GIT_TERMINAL_PROMPT: "0" } })).stdout;
}
module.exports = async function gitPanel(cwd, action, input = {}) {
  let root;
  try { root = (await run(cwd, ["rev-parse", "--show-toplevel"])).trimEnd(); }
  catch (e) {
    if (/not a git repository/.test(e.stderr || "")) {
      if (action === "status") return { missing: true, cwd };
      if (action === "init" && input.root === cwd) return run(cwd, ["init"]);
    }
    throw new Error(e.code === "ENOENT" ? "找不到 Git，请安装 Git 并重启工作台。" : e.stderr || e.message);
  }
  if (action === "init") throw new Error("该目录已在 Git 仓库内，请刷新。");
  const status = await run(root, ["status", "--porcelain=v1", "--no-renames", "-z", "-uall"]);
  const files = status.split("\0").filter(Boolean).map(s => ({ x: s[0], y: s[1], path: s.slice(3) }));
  if (action === "status") {
    let branch;
    try { branch = (await run(root, ["symbolic-ref", "--short", "HEAD"])).trim(); }
    catch { branch = "分离 HEAD · " + (await run(root, ["rev-parse", "--short", "HEAD"])).trim(); }
    const names = (await run(root, ["remote"])).split(/\r?\n/);
    let origin = null;
    if (names.includes("origin")) {
      const raw = (await run(root, ["remote", "get-url", "origin"])).trim();
      origin = raw.replace(/(\/\/)[^/]*@/, "$1").split(/[?#]/)[0];
    }
    return { root, branch, files, origin };
  }
  if (input.root !== root) throw new Error("仓库已切换，请刷新。");
  if (action === "setOrigin") {
    const url = typeof input.url === "string" ? input.url.trim() : "";
    let valid = /^[\w.-]+@[\w.-]+:[^\s:][^\s]*$/.test(url);
    if (/^(https|ssh):\/\//i.test(url)) {
      try { const u = new URL(url); valid = !!u.hostname && u.pathname.length > 1 && !u.password && (u.protocol === "ssh:" || !u.username); } catch { valid = false; }
    }
    if (!valid || /[\x00-\x20\x7f?#\\]/.test(url) || url.length > 4096) throw new Error("请输入不含密码、令牌或查询参数的 HTTPS 或 SSH 仓库地址。");
    const exists = (await run(root, ["remote"])).split(/\r?\n/).includes("origin");
    return run(root, ["remote", exists ? "set-url" : "add", "origin", url]);
  }
  if (action === "commit") {
    if (typeof input.message !== "string" || !input.message.trim()) throw new Error("请输入提交说明。");
    return run(root, ["commit", "-m", input.message.trim()]);
  }
  const file = files.find(f => f.path === input.path);
  if (!file) throw new Error("文件状态已变化，请刷新。");
  const args = ["--", file.path];
  if (action === "stage") return run(root, ["add", ...args]);
  if (action === "unstage") {
    let unborn = false;
    try { await run(root, ["rev-parse", "--verify", "--quiet", "HEAD"]); } catch (e) { if (e.code !== 1) throw e; unborn = true; }
    return run(root, unborn ? ["rm", "--cached", ...args] : ["restore", "--staged", ...args]);
  }
  if (action === "diff") {
    const opts = ["diff", "--no-color", "--no-ext-diff", "--no-textconv"];
    if (file.x === "?") {
      try { return await run(root, [...opts, "--no-index", "--", "/dev/null", file.path]); }
      catch (e) { if (e.code === 1) return e.stdout; throw e; }
    }
    return run(root, [...opts, ...(input.staged ? ["--cached"] : []), ...args]);
  }
  throw new Error("不支持此 Git 操作。");
};
