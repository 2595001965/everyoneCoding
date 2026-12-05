"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

function loadProxyMode(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"))?.mode === "direct" ? "direct" : "system";
  } catch (error) {
    if (error.code !== "ENOENT") console.warn("无法读取代理设置，使用默认模式。", error.code || error.name);
    return "system";
  }
}

function saveProxyMode(file, mode) {
  if (mode !== "system" && mode !== "direct") throw new Error("无效的代理模式。");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify({ mode }) + "\n", "utf8");
  fs.renameSync(temporary, file);
}

function httpProxyUrl(value) {
  if (!value) return undefined;
  try {
    const url = new URL(value.includes("://") ? value : `http://${value}`);
    if (!["http:", "https:"].includes(url.protocol) || !url.hostname ||
        url.username || url.password || url.pathname !== "/" || url.search || url.hash) return undefined;
    return url.origin;
  } catch { return undefined; }
}

function parseWindowsProxy(output) {
  const values = {};
  for (const line of output.split(/\r?\n/)) {
    const match = /^\s*(ProxyEnable|ProxyServer|ProxyOverride)\s+REG_\w+\s+(.+?)\s*$/i.exec(line);
    if (match) values[match[1].toLowerCase()] = match[2];
  }
  if (Number(values.proxyenable) !== 1 || !values.proxyserver) return null;
  const rules = new Map(values.proxyserver.split(";").map(entry => entry.trim().split(/\s*=\s*/, 2)));
  const general = values.proxyserver.includes("=") ? undefined : httpProxyUrl(values.proxyserver);
  const http = general || httpProxyUrl(rules.get("http"));
  const https = general || httpProxyUrl(rules.get("https"));
  if (!http && !https) return null;
  const bypass = (values.proxyoverride || "").split(";").map(entry => entry.trim())
    .filter(entry => /^(?:\*\.)?[\w.-]+(?::\d+)?$/u.test(entry));
  return { http, https, bypass };
}

function readWindowsProxy() {
  if (process.platform !== "win32" || !process.env.SystemRoot) return null;
  try {
    const output = execFileSync(path.join(process.env.SystemRoot, "System32", "reg.exe"), [
      "query", "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings",
    ], { encoding: "utf8", windowsHide: true, timeout: 2000, stdio: ["ignore", "pipe", "ignore"] });
    return parseWindowsProxy(output);
  } catch { return null; }
}

function piProxyEnvironment(mode, inherited = process.env, windowsProxy = readWindowsProxy) {
  const env = { ...inherited };
  const proxy = mode === "system" ? windowsProxy() : null;
  if (mode === "direct" || proxy) {
    for (const key of Object.keys(env)) {
      if (/^(?:(?:npm_config_|global_agent_)?(?:http|https|all|no)_proxy|node_use_env_proxy)$/i.test(key)) delete env[key];
    }
    // Pi 的用户级 httpProxy 设置只在这些变量不存在时填充；空值明确阻止回填。
    env.HTTP_PROXY = proxy?.http || "";
    env.HTTPS_PROXY = proxy?.https || "";
  }
  const inheritedBypass = inherited.no_proxy ?? Object.entries(inherited)
    .find(([key]) => key.toLowerCase() === "no_proxy")?.[1];
  for (const key of Object.keys(env)) if (key.toLowerCase() === "no_proxy") delete env[key];
  env.NO_PROXY = mode === "direct" ? "*" : [...new Set([
    ...(proxy?.bypass || []), ...(inheritedBypass || "").split(",").map(item => item.trim()).filter(Boolean),
    "localhost", "127.0.0.1", "[::1]", "::1",
  ])].join(",");
  return env;
}

module.exports = { loadProxyMode, saveProxyMode, parseWindowsProxy, piProxyEnvironment };
