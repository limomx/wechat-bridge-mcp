import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { extractInboundText } from "../src/ilink.mjs";
import { encodeQrMatrix, renderQrSvg, renderQrTerminal } from "../src/qrcode.mjs";
import { formatNotifyText } from "../src/service.mjs";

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
    assert.equal(lines[1].result.tools.length, 6);
    const statusPayload = JSON.parse(lines[2].result.content[0].text);
    assert.equal(statusPayload.bound, false);
    assert.equal(statusPayload.mode, "unbound");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
