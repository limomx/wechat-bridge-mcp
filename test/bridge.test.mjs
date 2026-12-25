import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { renderLaunchdPlist } from "../src/heartbeat.mjs";
import { extractInboundText } from "../src/ilink.mjs";
import { encodeQrMatrix, renderQrSvg, renderQrTerminal } from "../src/qrcode.mjs";
import { formatNotifyText, notifyWechat, syncWechatHeartbeat } from "../src/service.mjs";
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
    ];
    for (const r of reqs) {
      child.stdin.write(JSON.stringify(r) + "\n");
    }
    child.stdin.end();

    await new Promise((resolve, reject) => {
      child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`exit ${code}`))));
    });

    assert.equal(lines.length, 3);
    assert.equal(lines[0].result.serverInfo.name, "wechat-bridge-mcp");
    assert.equal(lines[0].result.serverInfo.version, PKG_VERSION);
    assert.equal(lines[1].result.tools.length, 6);
    const statusPayload = JSON.parse(lines[2].result.content[0].text);
    assert.equal(statusPayload.bound, false);
    assert.equal(statusPayload.mode, "unbound");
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
