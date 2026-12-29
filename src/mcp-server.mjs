#!/usr/bin/env node
import readline from "node:readline";
import {
  getHeartbeatStatus,
  installHeartbeat,
  uninstallHeartbeat,
} from "./heartbeat.mjs";
import {
  askWechat,
  getBridgeStatus,
  notifyWechat,
  startIndependentBind,
  syncWechatHeartbeat,
  unbindIndependent,
  waitIndependentBind,
} from "./service.mjs";
import { PKG_NAME, PKG_VERSION } from "./version.mjs";

const SERVER_INFO = {
  name: PKG_NAME,
  version: PKG_VERSION,
};

const TOOLS = [
  {
    name: "wechat_status",
    description:
      "查看当前微信 ClawBot 通道绑定与激活状态（bound / activated / canNotify / canReceiveReplies）。",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "wechat_notify",
    description:
      "主动发送一条微信通知消息。适合在本地 AI 编程任务关键里程碑完成、构建部署结束或异常阻塞时主动推给用户微信。",
    inputSchema: {
      type: "object",
      properties: {
        title: {
          type: "string",
          description: "简短标题，例如：接口重构完成 / 官网构建失败",
        },
        message: {
          type: "string",
          description: "通知正文，简明扼要说明结果、改动文件或下一步建议",
        },
        project: {
          type: "string",
          description: "可选项目名标签，例如：my-webapp / backend-api",
        },
        status: {
          type: "string",
          enum: ["success", "info", "warning", "error"],
          description: "状态图标，默认 info",
        },
      },
      required: ["title", "message"],
      additionalProperties: false,
    },
  },
  {
    name: "wechat_ask",
    description:
      "向微信发送确认问题并阻塞等待用户直接在微信回复（用于高风险操作授权、发布确认或方案选型拍板）。",
    inputSchema: {
      type: "object",
      properties: {
        question: {
          type: "string",
          description: "需要用户在微信确认或回复的具体问题（建议给出简短选项，如回复 1/2）",
        },
        title: {
          type: "string",
          description: "可选标题，默认：任务等待你的确认",
        },
        project: {
          type: "string",
          description: "可选项目名标签",
        },
        timeoutSeconds: {
          type: "number",
          description: "最长等待秒数，默认 180 秒",
        },
      },
      required: ["question"],
      additionalProperties: false,
    },
  },
  {
    name: "wechat_bind_start",
    description:
      "生成独立微信 ClawBot 扫码绑定二维码（直接返回可扫描的高清 PNG 二维码图片，同时提供本地 qrPngPath / qrSvgPath 文件路径与原始链接）。",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "wechat_bind_wait",
    description:
      "等待用户在微信扫描 wechat_bind_start 生成的二维码并保存凭据；可通过 waitForActivationSeconds 顺带监听用户首条微信消息（如 hi）完成首次激活。",
    inputSchema: {
      type: "object",
      properties: {
        qrcode: {
          type: "string",
          description: "wechat_bind_start 返回的 qrcode 标识（可省略，默认取最近一次）",
        },
        timeoutSeconds: {
          type: "number",
          description: "等待扫码确认的最长秒数，默认 120 秒",
        },
        waitForActivationSeconds: {
          type: "number",
          description: "可选：扫码确认后继续等待用户在微信发首条消息激活的秒数，默认 0（不额外等待）",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "wechat_unbind",
    description: "清除本地保存的独立微信 ClawBot 凭据。",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "wechat_heartbeat",
    description:
      "管理微信 ClawBot 静默保活心跳：支持查看状态（status）、一键安装 macOS launchd 定时心跳（install，默认每 6 小时）、卸载定时心跳（uninstall）或立即静默同步一次上下文（sync）。",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["status", "install", "uninstall", "sync"],
          description:
            "操作类型：status（查看定时心跳状态）、install（安装 macOS 定时心跳）、uninstall（卸载定时心跳）、sync（立即静默同步一次），默认 status",
        },
        intervalHours: {
          type: "number",
          description: "仅 action=install 时生效：心跳间隔小时数（1–24，默认 6）",
        },
      },
      additionalProperties: false,
    },
  },
];

function sendJson(obj) {
  process.stdout.write(JSON.stringify(obj) + "\n");
}

function sendResult(id, result) {
  sendJson({ jsonrpc: "2.0", id, result });
}

function sendError(id, code, message) {
  sendJson({ jsonrpc: "2.0", id, error: { code, message } });
}

async function handleToolCall(name, args = {}) {
  switch (name) {
    case "wechat_status":
      return getBridgeStatus();
    case "wechat_notify":
      return await notifyWechat(args);
    case "wechat_ask":
      return await askWechat(args);
    case "wechat_bind_start":
      return await startIndependentBind();
    case "wechat_bind_wait":
      return await waitIndependentBind(args);
    case "wechat_unbind":
      return unbindIndependent();
    case "wechat_heartbeat": {
      const action = args?.action || "status";
      if (action === "install") {
        return installHeartbeat({ intervalHours: args?.intervalHours });
      }
      if (action === "uninstall") {
        return uninstallHeartbeat();
      }
      if (action === "sync") {
        return await syncWechatHeartbeat({ timeoutMs: 3000 });
      }
      return getHeartbeatStatus();
    }
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

async function handleRequest(msg) {
  const { id, method, params } = msg || {};

  if (id === undefined || id === null) {
    return;
  }

  try {
    if (method === "initialize") {
      sendResult(id, {
        protocolVersion: params?.protocolVersion || "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: SERVER_INFO,
      });
      return;
    }

    if (method === "ping") {
      sendResult(id, {});
      return;
    }

    if (method === "tools/list") {
      sendResult(id, { tools: TOOLS });
      return;
    }

    if (method === "tools/call") {
      const toolName = params?.name;
      const toolArgs = params?.arguments || {};
      try {
        const data = await handleToolCall(toolName, toolArgs);
        const content = [];
        let payload = data;
        if (toolName === "wechat_bind_start" && data?.qrPngBase64) {
          const { qrPngBase64, ...rest } = data;
          content.push({
            type: "image",
            data: qrPngBase64,
            mimeType: "image/png",
          });
          payload = rest;
        }
        content.push({ type: "text", text: JSON.stringify(payload, null, 2) });
        sendResult(id, {
          content,
          isError: false,
        });
      } catch (err) {
        sendResult(id, {
          content: [{ type: "text", text: `错误: ${err?.message || String(err)}` }],
          isError: true,
        });
      }
      return;
    }

    sendError(id, -32601, `Method not found: ${method}`);
  } catch (err) {
    sendError(id, -32603, err?.message || String(err));
  }
}

const rl = readline.createInterface({
  input: process.stdin,
  crlfDelay: Infinity,
});

rl.on("line", (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let parsed;
  try {
    parsed = JSON.parse(trimmed);
  } catch (err) {
    process.stderr.write(`[wechat-bridge-mcp] Invalid JSON: ${err.message}\n`);
    return;
  }
  handleRequest(parsed).catch((err) => {
    process.stderr.write(`[wechat-bridge-mcp] Unhandled error: ${err?.stack || err}\n`);
  });
});
