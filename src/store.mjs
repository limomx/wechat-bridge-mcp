import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DEFAULT_BASE_URL } from "./ilink.mjs";

export function resolveStateDir() {
  return (
    process.env.WECHAT_BRIDGE_DIR ||
    process.env.TRAE_WECHAT_BRIDGE_DIR ||
    path.join(os.homedir(), ".trae-wechat-bridge")
  );
}

function accountFilePath() {
  return path.join(resolveStateDir(), "account.json");
}

function syncFilePath() {
  return path.join(resolveStateDir(), "sync.json");
}

export function qrSvgFilePath() {
  return path.join(resolveStateDir(), "bind-qrcode.svg");
}

export function qrPngFilePath() {
  return path.join(resolveStateDir(), "bind-qrcode.png");
}

function ensureStateDir() {
  fs.mkdirSync(resolveStateDir(), { recursive: true, mode: 0o700 });
}

function readJsonSafe(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, "utf-8"));
  } catch {
    return null;
  }
}

function writeJsonSecure(filePath, obj) {
  ensureStateDir();
  fs.writeFileSync(filePath, JSON.stringify(obj, null, 2) + "\n", {
    encoding: "utf-8",
    mode: 0o600,
  });
}

export function writeQrSvgFile(svgContent) {
  ensureStateDir();
  const filePath = qrSvgFilePath();
  fs.writeFileSync(filePath, svgContent, { encoding: "utf-8", mode: 0o600 });
  return filePath;
}

export function writeQrPngFile(pngBuffer) {
  ensureStateDir();
  const filePath = qrPngFilePath();
  fs.writeFileSync(filePath, pngBuffer, { mode: 0o600 });
  return filePath;
}

/**
 * 保存独立扫码绑定的 ClawBot 账号（自动重置旧会话游标）
 */
export function saveIndependentAccount({ accountId, token, userId, baseUrl }) {
  const record = {
    source: "independent",
    accountId,
    token,
    userId,
    baseUrl: baseUrl || DEFAULT_BASE_URL,
    savedAt: new Date().toISOString(),
  };
  writeJsonSecure(accountFilePath(), record);
  const syncPath = syncFilePath();
  if (fs.existsSync(syncPath)) {
    fs.unlinkSync(syncPath);
  }
  return record;
}

export function clearIndependentAccount() {
  for (const p of [accountFilePath(), syncFilePath(), qrSvgFilePath(), qrPngFilePath()]) {
    if (fs.existsSync(p)) fs.unlinkSync(p);
  }
}

export function loadSyncState() {
  const data = readJsonSafe(syncFilePath());
  if (!data) {
    return {
      getUpdatesBuf: "",
      contextToken: "",
      contextTokenUpdatedAt: null,
      updatedAt: null,
    };
  }
  return {
    getUpdatesBuf: data.getUpdatesBuf || "",
    contextToken: data.contextToken || "",
    contextTokenUpdatedAt: data.contextTokenUpdatedAt ?? null,
    updatedAt: data.updatedAt ?? null,
  };
}

export function saveSyncState(patch = {}) {
  const cur = loadSyncState();
  const now = new Date().toISOString();
  const next = { ...cur, ...patch, updatedAt: now };
  if (patch.contextToken) {
    next.contextTokenUpdatedAt = now;
  } else if (next.contextTokenUpdatedAt === undefined) {
    next.contextTokenUpdatedAt = null;
  }
  writeJsonSecure(syncFilePath(), next);
  return next;
}

/**
 * 可选高级用法：仅当用户显式通过 WECHAT_BRIDGE_READONLY_ACCOUNT_FILE（或旧名 TRAE_WX_LOCAL_ACCOUNT_FILE）
 * 指定了一个已有的只读账号 JSON 文件路径时，才允许只读加载（严格不扫描任何宿主 IDE 私有目录）。
 */
function loadExplicitReadonlyAccount() {
  const explicitFile =
    process.env.WECHAT_BRIDGE_READONLY_ACCOUNT_FILE ||
    process.env.TRAE_WX_LOCAL_ACCOUNT_FILE;
  if (!explicitFile) return null;

  const data = readJsonSafe(explicitFile);
  if (data?.token && data?.userId) {
    return {
      source: "external-readonly",
      accountId: data.accountId || path.basename(explicitFile, ".json"),
      token: data.token,
      userId: data.userId,
      baseUrl: data.baseUrl || DEFAULT_BASE_URL,
      savedAt: data.savedAt || null,
    };
  }
  return null;
}

/**
 * 解析当前生效账号：优先独立绑定账号，其次用户显式指定的只读账号文件
 */
export function resolveActiveAccount() {
  const independent = readJsonSafe(accountFilePath());
  if (independent?.token && independent?.userId) {
    return {
      ...independent,
      source: "independent",
      canReceiveReplies: true,
    };
  }
  const external = loadExplicitReadonlyAccount();
  if (external) {
    return {
      ...external,
      source: "external-readonly",
      canReceiveReplies: false,
    };
  }
  return null;
}

export function describeAccountSafe(acct) {
  if (!acct) {
    return {
      bound: false,
      mode: "unbound",
      canNotify: false,
      canReceiveReplies: false,
      stateDir: resolveStateDir(),
      hint: "尚未绑定微信 ClawBot。请调用 wechat_bind_start（或运行 npx wechat-bridge-mcp login）扫码绑定，并在微信给机器人发一句 hi 完成首次激活。",
    };
  }
  return {
    bound: true,
    mode: acct.source,
    accountId: acct.accountId,
    baseUrl: acct.baseUrl,
    canNotify: true,
    canReceiveReplies: Boolean(acct.canReceiveReplies),
    savedAt: acct.savedAt || null,
    stateDir: resolveStateDir(),
    note:
      acct.source === "independent"
        ? "独立 ClawBot 模式：支持主动推送（wechat_notify）与双向问答确认（wechat_ask）。首次扫码绑定后请在微信发一句 hi 完成会话激活。"
        : "外部只读账号模式：仅支持单向主动推送（wechat_notify），已禁用入站轮询以免与其他客户端冲突。",
  };
}
