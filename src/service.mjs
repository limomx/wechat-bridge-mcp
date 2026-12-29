import {
  DEFAULT_BASE_URL,
  extractInboundText,
  fetchQrCode,
  getUpdates,
  pollQrStatus,
  sendTextMessage,
} from "./ilink.mjs";
import { renderQrPng, renderQrSvg, renderQrTerminal } from "./qrcode.mjs";
import {
  clearIndependentAccount,
  describeAccountSafe,
  loadSyncState,
  resolveActiveAccount,
  saveIndependentAccount,
  saveSyncState,
  writeQrPngFile,
  writeQrSvgFile,
} from "./store.mjs";

const STATUS_ICON = {
  success: "✅",
  info: "📌",
  warning: "⚠️",
  error: "❌",
};

export const MAX_MESSAGE_CHARS = 1800;
export const MAX_MESSAGE_CHUNKS = 5;

const TRUNCATION_NOTICE = "\n\n…（内容过长，已自动截断）";

const pendingQrSessions = new Map();

function safeSliceByCodeUnits(str, maxLen) {
  if (str.length <= maxLen) return str;
  let end = maxLen;
  const code = str.charCodeAt(end - 1);
  // 避免在 UTF-16 高代理项处截断，破坏 emoji 等字符
  if (code >= 0xd800 && code <= 0xdbff && end > 1) {
    end -= 1;
  }
  return str.slice(0, end);
}

/**
 * 将超长文本安全拆分为多段，避免触发微信单条文本上限或截断 emoji
 */
export function splitMessageChunks(
  text,
  { maxChars = MAX_MESSAGE_CHARS, maxChunks = MAX_MESSAGE_CHUNKS } = {}
) {
  const str = String(text ?? "");
  const limit = Math.max(64, Number(maxChars) || MAX_MESSAGE_CHARS);
  const chunkCap = Math.max(1, Number(maxChunks) || MAX_MESSAGE_CHUNKS);

  if (str.length <= limit) {
    return [str];
  }

  // 为分页前缀 "[1/5]\n" 预留安全余量
  const headerReserve = chunkCap > 1 ? 12 : 0;
  const bodyLimit = Math.max(32, limit - headerReserve);

  const rawChunks = [];
  let cursor = 0;
  let truncated = false;

  while (cursor < str.length) {
    if (rawChunks.length === chunkCap) {
      truncated = true;
      break;
    }

    const remaining = str.length - cursor;
    if (remaining <= bodyLimit) {
      rawChunks.push(str.slice(cursor));
      cursor = str.length;
      break;
    }

    let slice = safeSliceByCodeUnits(str.slice(cursor, cursor + bodyLimit + 1), bodyLimit);
    const minBreak = Math.floor(bodyLimit * 0.5);
    const newlineIdx = slice.lastIndexOf("\n");
    if (newlineIdx >= minBreak) {
      slice = slice.slice(0, newlineIdx);
      cursor += slice.length + 1;
    } else {
      cursor += slice.length;
    }
    rawChunks.push(slice);
  }

  if (truncated && rawChunks.length > 0) {
    const lastIdx = rawChunks.length - 1;
    const allowedLast = Math.max(0, bodyLimit - TRUNCATION_NOTICE.length);
    rawChunks[lastIdx] = `${safeSliceByCodeUnits(rawChunks[lastIdx], allowedLast)}${TRUNCATION_NOTICE}`;
  }

  if (rawChunks.length <= 1) {
    return rawChunks;
  }

  const total = rawChunks.length;
  return rawChunks.map((chunk, i) => `[${i + 1}/${total}]\n${chunk}`);
}

export function getBridgeStatus() {
  const acct = resolveActiveAccount();
  const sync = loadSyncState();
  const contextTokenUpdatedAt = sync.contextTokenUpdatedAt || null;
  let contextTokenAgeHours = null;
  if (sync.contextToken && contextTokenUpdatedAt) {
    const elapsedMs = Date.now() - Date.parse(contextTokenUpdatedAt);
    if (Number.isFinite(elapsedMs) && elapsedMs >= 0) {
      contextTokenAgeHours = Math.round((elapsedMs / 3600000) * 10) / 10;
    }
  }
  return {
    ...describeAccountSafe(acct),
    activated: Boolean(sync.contextToken),
    hasCachedContextToken: Boolean(sync.contextToken),
    contextTokenUpdatedAt,
    contextTokenAgeHours,
    lastSyncAt: sync.updatedAt,
  };
}

export function formatNotifyText({ title, message, project, status = "info" }) {
  const icon = STATUS_ICON[status] || STATUS_ICON.info;
  const header = project ? `${icon} [${project}] ${title}` : `${icon} ${title}`;
  return message ? `${header}\n\n${message}` : header;
}

async function sendSingleMessageWithRetry({ acct, text, sync }) {
  let curSync = sync;
  try {
    const res = await sendTextMessage({
      baseUrl: acct.baseUrl,
      token: acct.token,
      toUserId: acct.userId,
      text,
      contextToken: curSync?.contextToken || undefined,
    });
    return { res, sync: curSync };
  } catch (firstErr) {
    // 若发送失败（常见如 contextToken 过期导致 ret=-2），尝试同步一次最新上下文并重试
    if (acct.source !== "independent") {
      throw firstErr;
    }
    try {
      await syncWechatHeartbeat({ timeoutMs: 3000 });
      curSync = loadSyncState();
      const res = await sendTextMessage({
        baseUrl: acct.baseUrl,
        token: acct.token,
        toUserId: acct.userId,
        text,
        contextToken: curSync?.contextToken || undefined,
      });
      return { res, sync: curSync };
    } catch (retryErr) {
      throw new Error(
        `${retryErr?.message || firstErr?.message}（已尝试自动刷新会话仍失败，请先在微信给 Bot 发一句 hi 或重新扫码绑定）`
      );
    }
  }
}

async function sendTextWithProtection({ acct, text, sync }) {
  const chunks = splitMessageChunks(text);
  let curSync = sync;
  let lastRes = null;

  for (const chunk of chunks) {
    const out = await sendSingleMessageWithRetry({ acct, text: chunk, sync: curSync });
    lastRes = out.res;
    curSync = out.sync;
  }

  return {
    res: lastRes,
    chunksSent: chunks.length,
    sync: curSync,
  };
}

export async function syncWechatHeartbeat({ timeoutMs = 2500 } = {}) {
  const acct = resolveActiveAccount();
  if (!acct) {
    return { ok: false, skipped: true, reason: "not_bound" };
  }
  if (!acct.canReceiveReplies || acct.source !== "independent") {
    return { ok: false, skipped: true, reason: "readonly_account" };
  }

  let sync = loadSyncState();
  const prevContextToken = sync.contextToken || "";
  const prevBuf = sync.getUpdatesBuf || "";

  const updates = await getUpdates({
    baseUrl: acct.baseUrl,
    token: acct.token,
    getUpdatesBuf: prevBuf,
    timeoutMs,
  });

  const patch = {};
  if (updates.get_updates_buf && updates.get_updates_buf !== prevBuf) {
    patch.getUpdatesBuf = updates.get_updates_buf;
  }

  let latestContextToken = "";
  const msgs = Array.isArray(updates.msgs) ? updates.msgs : [];
  for (const m of msgs) {
    if (m?.message_type !== 1) continue;
    if (m?.from_user_id && acct.userId && m.from_user_id !== acct.userId) continue;
    if (m?.context_token) {
      latestContextToken = m.context_token;
    }
  }
  if (latestContextToken) {
    patch.contextToken = latestContextToken;
  }

  // 即使没有新消息，也写入同步时间，记录本次心跳正常
  sync = saveSyncState(patch);
  return {
    ok: true,
    accountId: acct.accountId,
    syncedMessages: msgs.length,
    contextTokenRefreshed: Boolean(latestContextToken && latestContextToken !== prevContextToken),
    hasCachedContextToken: Boolean(sync.contextToken),
    lastSyncAt: sync.updatedAt,
  };
}

export async function notifyWechat({ title, message, project, status = "info" }) {
  const acct = resolveActiveAccount();
  if (!acct) {
    throw new Error(
      "尚未绑定微信 ClawBot。请先调用 wechat_bind_start（或运行 npx wechat-bridge-mcp login）扫码绑定。"
    );
  }

  let sync = acct.source === "independent" ? loadSyncState() : null;
  if (acct.source === "independent" && !sync?.contextToken) {
    try {
      await syncWechatHeartbeat({ timeoutMs: 2500 });
      sync = loadSyncState();
    } catch {
      // 忽略预同步错误，后续发送逻辑会统一处理
    }
  }

  const text = formatNotifyText({ title, message, project, status });
  const { res, chunksSent, sync: latestSync } = await sendTextWithProtection({
    acct,
    text,
    sync,
  });
  sync = latestSync;

  return {
    ok: true,
    mode: acct.source,
    activated: Boolean(sync?.contextToken),
    messageId: res.messageId,
    clientId: res.clientId,
    ...(chunksSent > 1 ? { chunksSent } : {}),
    sentText: text,
    ...(acct.source === "independent" && !sync?.contextToken
      ? {
          activationHint:
            "注意：当前尚未缓存 context_token。如果这是新扫码绑定的机器人且微信未弹出消息，请先在微信给机器人发一句 hi，并调用一次 wechat_ask 完成首次激活。",
        }
      : {}),
  };
}

export async function askWechat({
  question,
  title = "任务等待你的确认",
  project,
  timeoutSeconds = 180,
}) {
  const acct = resolveActiveAccount();
  if (!acct) {
    throw new Error("尚未绑定独立微信机器人。请先调用 wechat_bind_start 扫码绑定。");
  }
  if (!acct.canReceiveReplies || acct.source !== "independent") {
    throw new Error(
      "当前处于外部只读账号模式，为避免抢占其他客户端连接，仅支持单向 wechat_notify；如需双向问答 wechat_ask，请扫码绑定独立 ClawBot。"
    );
  }

  let sync = loadSyncState();

  // 首次无游标或尚未缓存 contextToken 时先快进一次，避免误消费历史积压消息并顺带刷新上下文
  if (!sync.getUpdatesBuf || !sync.contextToken) {
    try {
      await syncWechatHeartbeat({ timeoutMs: 3000 });
      sync = loadSyncState();
    } catch {
      // 忽略预同步异常，后续发送阶段会统一处理与重试
    }
  }

  const promptText = formatNotifyText({
    title,
    project,
    status: "warning",
    message: `${question}\n\n（请直接在微信回复，最长等待 ${timeoutSeconds} 秒）`,
  });

  const { res: sent, sync: latestSync } = await sendTextWithProtection({
    acct,
    text: promptText,
    sync,
  });
  sync = latestSync;

  const deadline = Date.now() + Math.max(15, Number(timeoutSeconds) || 180) * 1000;
  let buf = sync.getUpdatesBuf || "";

  while (Date.now() < deadline) {
    const remaining = deadline - Date.now();
    const pollTimeout = Math.min(30000, Math.max(3000, remaining));
    const updates = await getUpdates({
      baseUrl: acct.baseUrl,
      token: acct.token,
      getUpdatesBuf: buf,
      timeoutMs: pollTimeout,
    });

    if (updates.get_updates_buf && updates.get_updates_buf !== buf) {
      buf = updates.get_updates_buf;
      saveSyncState({ getUpdatesBuf: buf });
    }

    const msgs = Array.isArray(updates.msgs) ? updates.msgs : [];
    for (const m of msgs) {
      if (m?.message_type !== 1) continue;
      if (m?.from_user_id && acct.userId && m.from_user_id !== acct.userId) continue;
      if (m?.context_token) {
        saveSyncState({ contextToken: m.context_token });
      }
      const replyText = extractInboundText(m);
      if (replyText) {
        return {
          ok: true,
          replied: true,
          reply: replyText,
          askedMessageId: sent.messageId,
          receivedAt: new Date().toISOString(),
        };
      }
    }
  }

  return {
    ok: false,
    replied: false,
    reason: "timeout",
    askedMessageId: sent.messageId,
    message: `在 ${timeoutSeconds} 秒内未收到微信回复。`,
  };
}

export async function startIndependentBind({ baseUrl = DEFAULT_BASE_URL, botType = "3" } = {}) {
  const qr = await fetchQrCode({ baseUrl, botType });
  if (!qr.qrcode || !qr.qrcodeUrl) {
    throw new Error("获取微信 ClawBot 登录二维码失败（未返回有效 qrcode）。");
  }
  const qrSvgPath = writeQrSvgFile(renderQrSvg(qr.qrcodeUrl));
  const qrPngBuffer = renderQrPng(qr.qrcodeUrl);
  const qrPngPath = writeQrPngFile(qrPngBuffer);
  const qrPngBase64 = qrPngBuffer.toString("base64");
  const qrTerminal = renderQrTerminal(qr.qrcodeUrl);

  pendingQrSessions.set(qr.qrcode, {
    qrcode: qr.qrcode,
    qrcodeUrl: qr.qrcodeUrl,
    qrSvgPath,
    qrPngPath,
    baseUrl: qr.baseUrl,
    createdAt: Date.now(),
  });

  return {
    qrcode: qr.qrcode,
    qrcodeUrl: qr.qrcodeUrl,
    qrPngPath,
    qrPngBase64,
    qrSvgPath,
    qrTerminal,
    baseUrl: qr.baseUrl,
    hint: "请直接用微信扫描上方二维码图片（或打开 qrPngPath / qrSvgPath）并确认绑定，然后调用 wechat_bind_wait 等待绑定完成。绑定后记得在微信给机器人发一句 hi 完成首次激活！",
  };
}

export async function waitIndependentBind({
  qrcode,
  timeoutSeconds = 120,
  waitForActivationSeconds = 0,
} = {}) {
  let session = qrcode ? pendingQrSessions.get(qrcode) : null;
  if (!session && pendingQrSessions.size > 0) {
    session = [...pendingQrSessions.values()].at(-1);
  }
  if (!session) {
    throw new Error("未找到待扫码会话，请先调用 wechat_bind_start 获取二维码。");
  }

  let currentBaseUrl = session.baseUrl || DEFAULT_BASE_URL;
  const deadline = Date.now() + Math.max(15, Number(timeoutSeconds) || 120) * 1000;

  while (Date.now() < deadline) {
    const res = await pollQrStatus({ baseUrl: currentBaseUrl, qrcode: session.qrcode });
    const status = res?.status;
    if (status === "scaned_but_redirect" && res.redirect_host) {
      currentBaseUrl = `https://${res.redirect_host}`;
      continue;
    }
    if (status === "confirmed") {
      pendingQrSessions.delete(session.qrcode);
      if (!res.ilink_bot_id || !res.bot_token) {
        throw new Error("微信已确认但未返回完整的 bot_token 或 ilink_bot_id。");
      }
      const saved = saveIndependentAccount({
        accountId: res.ilink_bot_id,
        token: res.bot_token,
        userId: res.ilink_user_id || "",
        baseUrl: res.baseurl || currentBaseUrl,
      });

      let activated = false;
      if (Number(waitForActivationSeconds) > 0) {
        const actRes = await waitFirstActivation({
          timeoutSeconds: Number(waitForActivationSeconds),
        });
        activated = Boolean(actRes.activated);
      }

      return {
        ok: true,
        connected: true,
        activated,
        account: describeAccountSafe({ ...saved, canReceiveReplies: true }),
        nextStep: activated
          ? "已完成首次消息激活并缓存 context_token，双向收发已就绪！"
          : "绑定成功！重要下一步：请在微信打开新绑定的「微信 ClawBot」发一句 hi，并调用一次 wechat_ask 完成首次会话激活（激活前微信服务端会静默拦截机器人首推消息）。",
      };
    }
    if (status === "expired") {
      pendingQrSessions.delete(session.qrcode);
      return { ok: false, connected: false, status: "expired", message: "二维码已过期，请重新生成。" };
    }
    await new Promise((r) => setTimeout(r, 1000));
  }

  return { ok: false, connected: false, status: "timeout", message: "等待微信扫码确认超时。" };
}

/**
 * 监听用户在微信发出的第一句话（如 hi），缓存 context_token 并立即回推激活成功通知
 */
export async function waitFirstActivation({ timeoutSeconds = 120 } = {}) {
  const acct = resolveActiveAccount();
  if (!acct || acct.source !== "independent") {
    throw new Error("请先完成独立 ClawBot 扫码绑定。");
  }
  const deadline = Date.now() + Math.max(10, Number(timeoutSeconds) || 120) * 1000;
  let buf = loadSyncState().getUpdatesBuf || "";

  while (Date.now() < deadline) {
    const remaining = deadline - Date.now();
    const updates = await getUpdates({
      baseUrl: acct.baseUrl,
      token: acct.token,
      getUpdatesBuf: buf,
      timeoutMs: Math.min(25000, Math.max(3000, remaining)),
    });
    if (updates.get_updates_buf && updates.get_updates_buf !== buf) {
      buf = updates.get_updates_buf;
      saveSyncState({ getUpdatesBuf: buf });
    }
    for (const m of updates.msgs || []) {
      if (m?.message_type !== 1) continue;
      if (m?.from_user_id && acct.userId && m.from_user_id !== acct.userId) continue;
      if (m?.context_token) {
        saveSyncState({ contextToken: m.context_token });
      }
      const text = extractInboundText(m);
      if (text || m?.context_token) {
        await sendTextMessage({
          baseUrl: acct.baseUrl,
          token: acct.token,
          toUserId: acct.userId,
          text: "✅ [wechat-bridge] 微信机器人首次激活成功！双向进度通知与远程审批已全线打通。",
          contextToken: m?.context_token || undefined,
        });
        return { ok: true, activated: true, firstMessage: text };
      }
    }
  }
  return { ok: false, activated: false, reason: "timeout" };
}

export function unbindIndependent() {
  clearIndependentAccount();
  return { ok: true, message: "已解绑独立微信机器人配置。" };
}
