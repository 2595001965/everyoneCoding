const fs = require("node:fs");
const path = require("node:path");
const { spawn, execFileSync } = require("node:child_process");
const runs = new Map();
const win = process.platform === "win32";

function running(cwd) { return runs.has(cwd); }
async function start(cwd) {
  if (running(cwd)) throw new Error("该项目已经启动。");
  const manifest = path.join(cwd, "package.json");
  if (!fs.existsSync(manifest)) throw new Error("当前目录没有 package.json，请切换到项目目录。");
  const { scripts = {} } = JSON.parse(fs.readFileSync(manifest, "utf8"));
  const script = ["dev", "start"].find(key => typeof scripts[key] === "string" && scripts[key].trim());
  if (!script) throw new Error("package.json 未配置 dev 或 start 脚本。");
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(win ? path.join(process.env.SystemRoot, "System32", "cmd.exe") : "npm", win ? ["/d", "/c", "npm.cmd", "run", script] : ["run", script], { cwd, env, detached: !win, windowsHide: true, stdio: "ignore" });
  runs.set(cwd, child);
  const forget = () => { if (runs.get(cwd) === child) runs.delete(cwd); };
  child.once("exit", forget);
  await new Promise((resolve, reject) => { child.once("error", error => { forget(); reject(error); }); child.once("spawn", resolve); });
  return `npm run ${script}`;
}
function stop(cwd) {
  const child = runs.get(cwd);
  if (!child || !child.pid) return;
  if (win) execFileSync(path.join(process.env.SystemRoot, "System32", "taskkill.exe"), ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore", timeout: 5000 });
  else process.kill(-child.pid, "SIGTERM");
}
function stopAll() { for (const cwd of runs.keys()) { try { stop(cwd); } catch (error) { console.warn(error.message); } } }
module.exports = { running, start, stop, stopAll };
