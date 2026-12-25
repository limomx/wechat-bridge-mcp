import crypto from "node:crypto";
import { PKG_VERSION } from "./version.mjs";

export const DEFAULT_BASE_URL = "https://ilinkai.weixin.qq.com";
export const DEFAULT_BOT_TYPE = "3";

const CHANNEL_VERSION = PKG_VERSION;

function normalizeBaseUrl(baseUrl) {
  const raw = (baseUrl || DEFAULT_BASE_URL).trim();
  return raw.endsWith("/") ? raw : `${raw}/`;
}

function randomUinHeader() {
  const num = crypto.randomBytes(4).readUInt32BE(0);
  return Buffer.from(String(num), "utf-8").toString("base64");
}

function makeClientId() {
  return `trae-wx-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`;
}

function baseHeaders() {
  return {
    "iLink-App-Id": "",
    "iLink-App-ClientVersion": "1",
  };
}

async function ilinkGet(baseUrl, endpoint, timeoutMs = 15000) {
  const url = new URL(endpoint, normalizeBaseUrl(baseUrl));
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const resp = await fetch(url.toString(), {
      method: "GET",
      headers: baseHeaders(),
      signal: ctrl.signal,
    });
    const text = await resp.text();
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}: ${text.slice(0, 200)}`);
    }
    return text ? JSON.parse(text) : {};
  } finally {
    clearTimeout(timer);
  }
}

async function ilinkPost(baseUrl, endpoint, token, bodyObj, timeoutMs = 15000) {
  const url = new URL(endpoint, normalizeBaseUrl(baseUrl));
  const body = JSON.stringify({
    ...bodyObj,
    base_info: { channel_version: CHANNEL_VERSION },
  });
  const headers = {
    "Content-Type": "application/json",
    AuthorizationType: "ilink_bot_token",
    "Content-Length": String(Buffer.byteLength(body, "utf-8")),
    "X-WECHAT-UIN": randomUinHeader(),
    ...baseHeaders(),
  };
  if (token && token.trim()) {
    headers.Authorization = `Bearer ${token.trim()}`;
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const resp = await fetch(url.toString(), {
      method: "POST",
      headers,
      body,
      signal: ctrl.signal,
    });
    const text = await resp.text();
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}: ${text.slice(0, 200)}`);
    }
    if (!text) return {};
    const parsed = JSON.parse(text);
    if (parsed?.ret !== undefined && Number(parsed.ret) !== 0) {
      throw new Error(`iLink error ret=${parsed.ret} errmsg=${parsed.errmsg || "(none)"}`);
    }
    return parsed;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 获取独立 ClawBot 微信扫码登录二维码
 */
export async function fetchQrCode({ baseUrl = DEFAULT_BASE_URL, botType = DEFAULT_BOT_TYPE } = {}) {
  const data = await ilinkGet(
    baseUrl,
    `ilink/bot/get_bot_qrcode?bot_type=${encodeURIComponent(botType)}`,
    10000
  );
  return {
    qrcode: data.qrcode,
    qrcodeUrl: data.qrcode_img_content || "",
    baseUrl: normalizeBaseUrl(baseUrl),
  };
}

/**
 * 轮询扫码确认状态
 */
export async function pollQrStatus({ baseUrl = DEFAULT_BASE_URL, qrcode }) {
  try {
    return await ilinkGet(
      baseUrl,
      `ilink/bot/get_qrcode_status?qrcode=${encodeURIComponent(qrcode)}`,
      35000
    );
  } catch (err) {
    if (err?.name === "AbortError") {
      return { status: "wait" };
    }
    throw err;
  }
}

/**
 * 发送文本消息到微信
 */
export async function sendTextMessage({ baseUrl, token, toUserId, text, contextToken }) {
  const clientId = makeClientId();
  const msg = {
    from_user_id: "",
    to_user_id: toUserId,
    client_id: clientId,
    message_type: 2, // BOT
    message_state: 2, // FINISH
    item_list: [{ type: 1, text_item: { text: String(text) } }],
  };
  if (contextToken) {
    msg.context_token = contextToken;
  }
  const res = await ilinkPost(baseUrl, "ilink/bot/sendmessage", token, { msg }, 15000);
  return {
    clientId,
    messageId: res.message_id || res.msg_id || clientId,
    raw: res,
  };
}

/**
 * 拉取入站消息（仅允许独立绑定的 Bot 调用，严禁对 Trae 本机复用账号调用！）
 */
export async function getUpdates({ baseUrl, token, getUpdatesBuf = "", timeoutMs = 35000 }) {
  try {
    return await ilinkPost(
      baseUrl,
      "ilink/bot/getupdates",
      token,
      { get_updates_buf: getUpdatesBuf },
      timeoutMs
    );
  } catch (err) {
    if (err?.name === "AbortError") {
      return { ret: 0, msgs: [], get_updates_buf: getUpdatesBuf };
    }
    throw err;
  }
}

/**
 * 提取微信入站消息里的纯文本（支持文字与语音转文字）
 */
export function extractInboundText(msg) {
  const items = msg?.item_list;
  if (!Array.isArray(items)) return "";
  for (const item of items) {
    if (item?.type === 1 && item.text_item?.text != null) {
      return String(item.text_item.text).trim();
    }
    if (item?.type === 3 && item.voice_item?.text) {
      return String(item.voice_item.text).trim();
    }
  }
  return "";
}
