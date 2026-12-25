import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resolveStateDir } from "./store.mjs";

export const DEFAULT_HEARTBEAT_LABEL = "com.wechat-bridge-mcp.heartbeat";
export const DEFAULT_HEARTBEAT_HOURS = 6;

function escapeXml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function getHeartbeatPlistPath(label = DEFAULT_HEARTBEAT_LABEL) {
  return path.join(os.homedir(), "Library", "LaunchAgents", `${label}.plist`);
}

export function renderLaunchdPlist({
  label = DEFAULT_HEARTBEAT_LABEL,
  nodePath = process.execPath,
  cliPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "cli.mjs"),
  intervalSeconds = DEFAULT_HEARTBEAT_HOURS * 3600,
  logPath = path.join(resolveStateDir(), "heartbeat.log"),
  stateDir = process.env.WECHAT_BRIDGE_DIR || "",
} = {}) {
  const envEntries = [
    `    <key>PATH</key>\n    <string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin</string>`,
  ];
  if (stateDir) {
    envEntries.push(
      `    <key>WECHAT_BRIDGE_DIR</key>\n    <string>${escapeXml(stateDir)}</string>`
    );
  }

  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${escapeXml(label)}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${escapeXml(nodePath)}</string>
    <string>${escapeXml(cliPath)}</string>
    <string>heartbeat</string>
  </array>
  <key>StartInterval</key>
  <integer>${Math.max(300, Math.round(Number(intervalSeconds) || DEFAULT_HEARTBEAT_HOURS * 3600))}</integer>
  <key>RunAtLoad</key>
  <true/>
  <key>StandardOutPath</key>
  <string>${escapeXml(logPath)}</string>
  <key>StandardErrorPath</key>
  <string>${escapeXml(logPath)}</string>
  <key>EnvironmentVariables</key>
  <dict>
${envEntries.join("\n")}
  </dict>
</dict>
</plist>
`;
}

export function installHeartbeat({ intervalHours = DEFAULT_HEARTBEAT_HOURS } = {}) {
  if (process.platform !== "darwin") {
    const cliPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "cli.mjs");
    return {
      ok: false,
      platform: process.platform,
      message: "自动安装目前仅支持 macOS (launchd)。Linux 可直接加入 crontab：",
      cronExample: `0 */${DEFAULT_HEARTBEAT_HOURS} * * * ${process.execPath} ${cliPath} heartbeat >> ${path.join(resolveStateDir(), "heartbeat.log")} 2>&1`,
    };
  }

  const hours = Math.max(1, Math.min(24, Number(intervalHours) || DEFAULT_HEARTBEAT_HOURS));
  const plistPath = getHeartbeatPlistPath();
  const logPath = path.join(resolveStateDir(), "heartbeat.log");

  fs.mkdirSync(path.dirname(plistPath), { recursive: true });
  fs.mkdirSync(resolveStateDir(), { recursive: true, mode: 0o700 });

  // 若已加载旧配置，先卸载避免重复
  if (fs.existsSync(plistPath)) {
    try {
      execFileSync("launchctl", ["unload", plistPath], { stdio: "ignore" });
    } catch {
      // 忽略未加载时的报错
    }
  }

  const xml = renderLaunchdPlist({
    intervalSeconds: hours * 3600,
    logPath,
  });
  fs.writeFileSync(plistPath, xml, "utf-8");
  execFileSync("launchctl", ["load", "-w", plistPath], { stdio: "pipe" });

  return {
    ok: true,
    label: DEFAULT_HEARTBEAT_LABEL,
    intervalHours: hours,
    plistPath,
    logPath,
  };
}

export function uninstallHeartbeat() {
  if (process.platform !== "darwin") {
    return { ok: false, platform: process.platform, message: "仅 macOS 支持 launchd 自动卸载。" };
  }

  const plistPath = getHeartbeatPlistPath();
  const existed = fs.existsSync(plistPath);
  if (existed) {
    try {
      execFileSync("launchctl", ["unload", "-w", plistPath], { stdio: "ignore" });
    } catch {
      // 忽略已卸载情况
    }
    fs.unlinkSync(plistPath);
  }

  return {
    ok: true,
    removed: existed,
    label: DEFAULT_HEARTBEAT_LABEL,
    plistPath,
  };
}

export function getHeartbeatStatus() {
  if (process.platform !== "darwin") {
    return { supported: false, platform: process.platform };
  }

  const plistPath = getHeartbeatPlistPath();
  const installed = fs.existsSync(plistPath);
  let loaded = false;
  if (installed) {
    try {
      const out = execFileSync("launchctl", ["list"], { encoding: "utf-8" });
      loaded = out.includes(DEFAULT_HEARTBEAT_LABEL);
    } catch {
      loaded = false;
    }
  }

  return {
    supported: true,
    label: DEFAULT_HEARTBEAT_LABEL,
    installed,
    loaded,
    plistPath,
    logPath: path.join(resolveStateDir(), "heartbeat.log"),
  };
}
