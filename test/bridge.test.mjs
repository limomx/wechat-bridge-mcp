import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import zlib from "node:zlib";
import {
  isEphemeralNpxPath,
  renderLaunchdPlist,
  trimHeartbeatLog,
} from "../src/heartbeat.mjs";
import { extractInboundText } from "../src/ilink.mjs";
import { encodeQrMatrix, renderQrPng, renderQrSvg, renderQrTerminal } from "../src/qrcode.mjs";
import {
  askWechat,
  formatNotifyText,
  getBridgeStatus,
  notifyWechat,
  splitMessageChunks,
  startIndependentBind,
  syncWechatHeartbeat,
} from "../src/service.mjs";
import { saveIndependentAccount, saveSyncState } from "../src/store.mjs";
import { PKG_VERSION } from "../src/version.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MCP_SERVER_PATH = path.resolve(__dirname, "../src/mcp-server.mjs");

test("formatNotifyText builds clean status header and body", () => {
  const txt = formatNotifyText({
    title: "构建通过",
    message: "耗时 12s",
    project: "my-app",
    status: "success",
  });
  assert.equal(txt, "✅ [my-app] 构建通过\n\n耗时 12s");
});

test("extractInboundText supports text and voice transcription", () => {
  assert.equal(
    extractInboundText({ item_list: [{ type: 1, text_item: { text: "  同意发布  " } }] }),
    "同意发布"
  );
  assert.equal(
    extractInboundText({ item_list: [{ type: 3, voice_item: { text: "回复一" } }] }),
    "回复一"
  );
  assert.equal(extractInboundText({ item_list: [] }), "");
});

test("QR encoder generates valid matrix, terminal string, and SVG", () => {
  const url = "https://liteapp.weixin.qq.com/q/7GiQu1?qrcode=00000000000000000000000000000000&bot_type=3";
  const matrix = encodeQrMatrix(url);
  assert.equal(matrix.version, 5);
  assert.equal(matrix.size, 37);

  const term = renderQrTerminal(url);
  assert.ok(term.split("\n").length >= 20);

  const svg = renderQrSvg(url);
  assert.ok(svg.startsWith("<svg"));
  assert.ok(svg.includes("</svg>"));

  const png = renderQrPng(url, { scale: 4, border: 2 });
  assert.deepEqual(
    [...png.subarray(0, 8)],
    [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
    "valid PNG signature"
  );
  // IHDR width & height = (37 + 2*2) * 4 = 164
  assert.equal(png.subarray(12, 16).toString("ascii"), "IHDR");
  assert.equal(png.readUInt32BE(16), 164);
  assert.equal(png.readUInt32BE(20), 164);
  // 校验 IDAT 可被 zlib 正常解压且尺寸匹配 (1 + 164) * 164
  assert.equal(png.subarray(37, 41).toString("ascii"), "IDAT");
  const idatLen = png.readUInt32BE(33);
  const inflated = zlib.inflateSync(png.subarray(41, 41 + idatLen));
  assert.equal(inflated.length, (1 + 164) * 164);
  assert.equal(png.subarray(png.length - 8, png.length - 4).toString("ascii"), "IEND");
});

test("MCP stdio server completes initialize, tools/list, and isolated wechat_status", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "wx-bridge-test-"));
  try {
    const child = spawn(process.execPath, [MCP_SERVER_PATH], {
      env: { ...process.env, WECHAT_BRIDGE_DIR: tmpDir },
      stdio: ["pipe", "pipe", "pipe"],
    });

    const lines = [];
    let buffer = "";
    child.stdout.on("data", (chunk) => {
      buffer += chunk.toString("utf-8");
      let idx;
      while ((idx = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, idx).trim();
        buffer = buffer.slice(idx + 1);
        if (line) lines.push(JSON.parse(line));
      }
    });

    const reqs = [
      {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "t", version: "1" } },
      },
      { jsonrpc: "2.0", id: 2, method: "tools/list" },
      { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "wechat_status", arguments: {} } },
      {
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: { name: "wechat_heartbeat", arguments: { action: "sync" } },
      },
    ];
    for (const r of reqs) {
      child.stdin.write(JSON.stringify(r) + "\n");
    }
    child.stdin.end();

    await new Promise((resolve, reject) => {
      child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`exit ${code}`))));
    });

    assert.equal(lines.length, 4);
    assert.equal(lines[0].result.serverInfo.name, "wechat-bridge-mcp");
    assert.equal(lines[0].result.serverInfo.version, PKG_VERSION);
    assert.equal(lines[1].result.tools.length, 7);
    assert.ok(lines[1].result.tools.some((t) => t.name === "wechat_heartbeat"));
    const statusPayload = JSON.parse(lines[2].result.content[0].text);
    assert.equal(statusPayload.bound, false);
    assert.equal(statusPayload.mode, "unbound");
    const hbPayload = JSON.parse(lines[3].result.content[0].text);
    assert.equal(hbPayload.ok, false);
    assert.equal(hbPayload.skipped, true);
    assert.equal(hbPayload.reason, "not_bound");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("manifest versions stay aligned with package.json", () => {
  const root = path.resolve(__dirname, "..");
  const files = [
    "package.json",
    "plugin.json",
    "connector-meta.json",
    ".codex-plugin/plugin.json",
    ".codebuddy-plugin/plugin.json",
    ".qoder-plugin/plugin.json",
  ];
  for (const rel of files) {
    const data = JSON.parse(fs.readFileSync(path.join(root, rel), "utf-8"));
    assert.equal(data.version, PKG_VERSION, `${rel} version mismatch`);
  }
});

test("renderLaunchdPlist generates valid launchd configuration", () => {
  const xml = renderLaunchdPlist({
    label: "com.wechat-bridge-mcp.heartbeat",
    nodePath: "/opt/homebrew/bin/node",
    cliPath: "/tmp/cli.mjs",
    intervalSeconds: 21600,
    logPath: "/tmp/heartbeat.log",
  });
  assert.ok(xml.includes("<string>com.wechat-bridge-mcp.heartbeat</string>"));
  assert.ok(xml.includes("<string>heartbeat</string>"));
  assert.ok(xml.includes("<integer>21600</integer>"));
});

test("notifyWechat auto-refreshes expired contextToken on ret=-2 and retries", async () => {
  let sendAttempts = 0;
  let receivedTokens = [];

  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      const body = raw ? JSON.parse(raw) : {};
      res.setHeader("Content-Type", "application/json");
      if (req.url === "/ilink/bot/sendmessage") {
        sendAttempts += 1;
        const tok = body?.msg?.context_token || "";
        receivedTokens.push(tok);
        if (tok === "stale-token") {
          res.end(JSON.stringify({ ret: -2, errmsg: "prepare failed" }));
          return;
        }
        res.end(JSON.stringify({ ret: 0, message_id: "msg-ok-1" }));
        return;
      }
      if (req.url === "/ilink/bot/getupdates") {
        res.end(
          JSON.stringify({
            ret: 0,
            get_updates_buf: "buf-2",
            msgs: [
              {
                message_type: 1,
                from_user_id: "user-1",
                context_token: "fresh-token",
                item_list: [{ type: 1, text_item: { text: "hi" } }],
              },
            ],
          })
        );
        return;
      }
      res.statusCode = 404;
      res.end("{}");
    });
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}/`;

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "wx-bridge-retry-"));
  const prevDir = process.env.WECHAT_BRIDGE_DIR;
  process.env.WECHAT_BRIDGE_DIR = tmpDir;

  try {
    saveIndependentAccount({
      accountId: "test@im.bot",
      token: "bot-token",
      userId: "user-1",
      baseUrl,
    });
    saveSyncState({ contextToken: "stale-token", getUpdatesBuf: "buf-1" });

    const res = await notifyWechat({ title: "测试通知", message: "正文", status: "success" });
    assert.equal(res.ok, true);
    assert.equal(res.messageId, "msg-ok-1");
    assert.equal(sendAttempts, 2);
    assert.deepEqual(receivedTokens, ["stale-token", "fresh-token"]);

    const hb = await syncWechatHeartbeat({ timeoutMs: 2000 });
    assert.equal(hb.ok, true);
    assert.equal(hb.hasCachedContextToken, true);
  } finally {
    if (prevDir === undefined) delete process.env.WECHAT_BRIDGE_DIR;
    else process.env.WECHAT_BRIDGE_DIR = prevDir;
    fs.rmSync(tmpDir, { recursive: true, force: true });
    await new Promise((resolve) => server.close(resolve));
  }
});

test("renderLaunchdPlist falls back to npx when invoked from ephemeral _npx cache", () => {
  const npxCli = "/Users/example/.npm/_npx/abcd1234/node_modules/wechat-bridge-mcp/src/cli.mjs";
  assert.equal(isEphemeralNpxPath(npxCli), true);
  assert.equal(isEphemeralNpxPath("/Users/example/projects/wechat-bridge-mcp/src/cli.mjs"), false);

  const xml = renderLaunchdPlist({
    nodePath: "/Users/example/.nvm/versions/node/v24.0.0/bin/node",
    cliPath: npxCli,
    npxPath: "/Users/example/.nvm/versions/node/v24.0.0/bin/npx",
    intervalSeconds: 21600,
    logPath: "/tmp/heartbeat.log",
  });
  assert.ok(xml.includes("<string>/Users/example/.nvm/versions/node/v24.0.0/bin/npx</string>"));
  assert.ok(xml.includes("<string>-y</string>"));
  assert.ok(xml.includes("<string>wechat-bridge-mcp</string>"));
  assert.ok(xml.includes("<string>heartbeat</string>"));
  assert.ok(!xml.includes("_npx"));
  assert.ok(xml.includes("/Users/example/.nvm/versions/node/v24.0.0/bin:"));
});

test("trimHeartbeatLog caps oversized log files to recent lines", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "wx-bridge-log-"));
  const logFile = path.join(tmpDir, "heartbeat.log");
  try {
    const lines = Array.from({ length: 50 }, (_, i) => `{"seq":${i},"ok":true}`);
    fs.writeFileSync(logFile, lines.join("\n") + "\n", "utf-8");

    const res = trimHeartbeatLog(logFile, { maxLines: 10, maxBytes: 4096 });
    assert.equal(res.trimmed, true);
    assert.equal(res.lines, 10);

    const remaining = fs.readFileSync(logFile, "utf-8").trim().split("\n");
    assert.equal(remaining.length, 10);
    assert.equal(remaining[0], '{"seq":40,"ok":true}');
    assert.equal(remaining[9], '{"seq":49,"ok":true}');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("splitMessageChunks splits long text safely and preserves emoji surrogate pairs", () => {
  assert.deepEqual(splitMessageChunks("短消息", { maxChars: 100 }), ["短消息"]);

  const longLines = Array.from({ length: 20 }, (_, i) => `第 ${i + 1} 行：${"🚀".repeat(10)}`).join("\n");
  const chunks = splitMessageChunks(longLines, { maxChars: 120, maxChunks: 3 });
  assert.equal(chunks.length, 3);
  assert.ok(chunks[0].startsWith("[1/3]\n"));
  assert.ok(chunks[2].startsWith("[3/3]\n"));
  assert.ok(chunks[2].includes("内容过长，已自动截断"));
  for (const c of chunks) {
    assert.ok(c.length <= 120, `chunk exceeded maxChars: ${c.length}`);
    // 确保没有孤立的 UTF-16 代理项
    assert.equal(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(c), false);
  }
});

test("getBridgeStatus tracks contextTokenUpdatedAt independently from heartbeat lastSyncAt", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "wx-bridge-status-"));
  const prevDir = process.env.WECHAT_BRIDGE_DIR;
  process.env.WECHAT_BRIDGE_DIR = tmpDir;
  try {
    saveIndependentAccount({
      accountId: "test@im.bot",
      token: "bot-token",
      userId: "user-1",
    });

    const staleIso = new Date(Date.now() - 3.5 * 3600 * 1000).toISOString();
    fs.writeFileSync(
      path.join(tmpDir, "sync.json"),
      JSON.stringify({
        getUpdatesBuf: "buf-1",
        contextToken: "tok-1",
        contextTokenUpdatedAt: staleIso,
        updatedAt: staleIso,
      })
    );

    // 模拟一次未收到新消息的心跳同步：仅更新 updatedAt，不覆盖 contextTokenUpdatedAt
    saveSyncState({ getUpdatesBuf: "buf-2" });
    const status = getBridgeStatus();
    assert.equal(status.hasCachedContextToken, true);
    assert.equal(status.contextTokenUpdatedAt, staleIso);
    assert.ok(status.contextTokenAgeHours >= 3.4 && status.contextTokenAgeHours <= 3.7);
    assert.notEqual(status.lastSyncAt, staleIso);

    // 当真正写入新 contextToken 时，contextTokenUpdatedAt 应随之刷新
    saveSyncState({ contextToken: "tok-2" });
    const refreshed = getBridgeStatus();
    assert.notEqual(refreshed.contextTokenUpdatedAt, staleIso);
    assert.ok(refreshed.contextTokenAgeHours <= 0.1);
  } finally {
    if (prevDir === undefined) delete process.env.WECHAT_BRIDGE_DIR;
    else process.env.WECHAT_BRIDGE_DIR = prevDir;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("askWechat auto-refreshes expired contextToken on ret=-2 and captures reply", async () => {
  let sendAttempts = 0;
  let updatesCalls = 0;

  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      const body = raw ? JSON.parse(raw) : {};
      res.setHeader("Content-Type", "application/json");
      if (req.url === "/ilink/bot/sendmessage") {
        sendAttempts += 1;
        if (body?.msg?.context_token === "stale-token") {
          res.end(JSON.stringify({ ret: -2, errmsg: "prepare failed" }));
          return;
        }
        res.end(JSON.stringify({ ret: 0, message_id: "ask-msg-1" }));
        return;
      }
      if (req.url === "/ilink/bot/getupdates") {
        updatesCalls += 1;
        if (updatesCalls === 1) {
          res.end(
            JSON.stringify({
              ret: 0,
              get_updates_buf: "buf-2",
              msgs: [
                {
                  message_type: 1,
                  from_user_id: "user-1",
                  context_token: "fresh-ask-token",
                  item_list: [{ type: 1, text_item: { text: "hi" } }],
                },
              ],
            })
          );
          return;
        }
        res.end(
          JSON.stringify({
            ret: 0,
            get_updates_buf: "buf-3",
            msgs: [
              {
                message_type: 1,
                from_user_id: "user-1",
                context_token: "fresh-ask-token-2",
                item_list: [{ type: 1, text_item: { text: "1" } }],
              },
            ],
          })
        );
        return;
      }
      res.statusCode = 404;
      res.end("{}");
    });
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}/`;

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "wx-bridge-ask-retry-"));
  const prevDir = process.env.WECHAT_BRIDGE_DIR;
  process.env.WECHAT_BRIDGE_DIR = tmpDir;

  try {
    saveIndependentAccount({
      accountId: "test@im.bot",
      token: "bot-token",
      userId: "user-1",
      baseUrl,
    });
    saveSyncState({ contextToken: "stale-token", getUpdatesBuf: "buf-1" });

    const res = await askWechat({
      question: "确认继续发布？回复 1/2",
      timeoutSeconds: 15,
    });
    assert.equal(res.ok, true);
    assert.equal(res.replied, true);
    assert.equal(res.reply, "1");
    assert.equal(res.askedMessageId, "ask-msg-1");
    assert.equal(sendAttempts, 2);
  } finally {
    if (prevDir === undefined) delete process.env.WECHAT_BRIDGE_DIR;
    else process.env.WECHAT_BRIDGE_DIR = prevDir;
    fs.rmSync(tmpDir, { recursive: true, force: true });
    await new Promise((resolve) => server.close(resolve));
  }
});

test("startIndependentBind generates inline PNG base64 and writes local PNG/SVG files", async () => {
  const server = http.createServer((req, res) => {
    res.setHeader("Content-Type", "application/json");
    if (req.url?.startsWith("/ilink/bot/get_bot_qrcode")) {
      res.end(
        JSON.stringify({
          qrcode: "qr-test-123",
          qrcode_img_content: "https://liteapp.weixin.qq.com/q/7GiQu1?qrcode=qr-test-123&bot_type=3",
        })
      );
      return;
    }
    res.statusCode = 404;
    res.end("{}");
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}/`;

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "wx-bridge-qr-"));
  const prevDir = process.env.WECHAT_BRIDGE_DIR;
  process.env.WECHAT_BRIDGE_DIR = tmpDir;

  try {
    const res = await startIndependentBind({ baseUrl });
    assert.equal(res.qrcode, "qr-test-123");
    assert.ok(fs.existsSync(res.qrPngPath));
    assert.ok(fs.existsSync(res.qrSvgPath));
    assert.ok(typeof res.qrPngBase64 === "string" && res.qrPngBase64.length > 100);
    const diskPng = fs.readFileSync(res.qrPngPath);
    assert.equal(diskPng.toString("base64"), res.qrPngBase64);
    assert.deepEqual([...diskPng.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  } finally {
    if (prevDir === undefined) delete process.env.WECHAT_BRIDGE_DIR;
    else process.env.WECHAT_BRIDGE_DIR = prevDir;
    fs.rmSync(tmpDir, { recursive: true, force: true });
    await new Promise((resolve) => server.close(resolve));
  }
});
