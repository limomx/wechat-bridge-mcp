#!/usr/bin/env node
import path from "node:path";
import {
  getHeartbeatStatus,
  installHeartbeat,
  trimHeartbeatLog,
  uninstallHeartbeat,
} from "./heartbeat.mjs";
import {
  askWechat,
  getBridgeStatus,
  notifyWechat,
  startIndependentBind,
  syncWechatHeartbeat,
  unbindIndependent,
  waitFirstActivation,
  waitIndependentBind,
} from "./service.mjs";
import { resolveStateDir } from "./store.mjs";

const [, , cmd, ...rest] = process.argv;

function usage() {
  console.log(`wechat-bridge-mcp — AI Coding Agent 微信进度通知与远程确认桥接器

用法:
  wechat-bridge-mcp login                          扫码绑定独立微信 ClawBot 并完成首次激活
  wechat-bridge-mcp status                         查看当前绑定与激活状态
  wechat-bridge-mcp notify "<标题>" "<内容>" [项目名] [success|info|warning|error]
  wechat-bridge-mcp ask "<需要确认的问题>" [超时秒数]
  wechat-bridge-mcp activate [超时秒数]             监听微信首条消息（如 hi）完成首次激活
  wechat-bridge-mcp heartbeat [install|uninstall|status]  静默保活心跳（或安装/卸载 macOS 定时心跳）
  wechat-bridge-mcp unbind                         解绑本地保存的微信机器人凭据
  wechat-bridge-mcp mcp                            以 MCP stdio 模式启动（供 IDE / Agent 调用）

环境变量:
  WECHAT_BRIDGE_DIR                     自定义凭据存储目录（默认 ~/.trae-wechat-bridge）
  WECHAT_BRIDGE_READONLY_ACCOUNT_FILE   高级可选：显式指定外部只读账号 JSON 文件路径（仅单向通知）
`);
}

async function main() {
  if (!cmd || cmd === "-h" || cmd === "--help") {
    usage();
    return;
  }

  if (cmd === "mcp") {
    await import("./mcp-server.mjs");
    return;
  }

  if (cmd === "status") {
    console.log(JSON.stringify(getBridgeStatus(), null, 2));
    return;
  }

  if (cmd === "notify") {
    const [title, message = "", project = "", status = "info"] = rest;
    if (!title) {
      console.error('请提供标题: wechat-bridge-mcp notify "标题" "正文"');
      process.exit(1);
    }
    const res = await notifyWechat({
      title,
      message,
      project: project || undefined,
      status,
    });
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  if (cmd === "login") {
    const qr = await startIndependentBind();
    console.log("\n请使用手机微信扫描下方二维码绑定独立「微信 ClawBot」：\n");
    console.log(qr.qrTerminal);
    console.log(`\n矢量二维码已保存至: ${qr.qrSvgPath}`);
    console.log(`原始链接: ${qr.qrcodeUrl}`);
    console.log("\n提示：单个微信号同时只能绑定 1 个 ClawBot（若主号已绑「TRAE宝」，建议用副号微信扫码）。");
    console.log("正在等待微信扫码确认（最长 120 秒）...");

    const result = await waitIndependentBind({ qrcode: qr.qrcode, timeoutSeconds: 120 });
    if (!result.connected) {
      console.error(JSON.stringify(result, null, 2));
      process.exit(1);
    }
    console.log("\n✅ 扫码绑定成功！accountId:", result.account.accountId);
    console.log("\n👉 最后一步（首次激活必做）：请现在打开微信里的「微信 ClawBot」聊天窗，发送一句 hi ...");
    const act = await waitFirstActivation({ timeoutSeconds: 120 });
    if (act.activated) {
      console.log("🎉 首次激活完成！微信端已收到确认回执，双向通知与远程审批已就绪。");
    } else {
      console.log("⚠️ 暂未收到首次激活消息，稍后可运行 `wechat-bridge-mcp activate` 完成激活。");
    }
    return;
  }

  if (cmd === "activate") {
    const [timeoutStr = "120"] = rest;
    console.log("请在微信打开「微信 ClawBot」发送一句 hi 完成激活...");
    const res = await waitFirstActivation({ timeoutSeconds: Number(timeoutStr) || 120 });
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  if (cmd === "ask") {
    const [question, timeoutStr = "180"] = rest;
    if (!question) {
      console.error('请提供问题: wechat-bridge-mcp ask "是否继续发布？"');
      process.exit(1);
    }
    const res = await askWechat({
      question,
      timeoutSeconds: Number(timeoutStr) || 180,
    });
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  if (cmd === "heartbeat") {
    const [sub, arg] = rest;
    if (sub === "install") {
      console.log(JSON.stringify(installHeartbeat({ intervalHours: arg }), null, 2));
      return;
    }
    if (sub === "uninstall") {
      console.log(JSON.stringify(uninstallHeartbeat(), null, 2));
      return;
    }
    if (sub === "status") {
      console.log(JSON.stringify(getHeartbeatStatus(), null, 2));
      return;
    }
    const res = await syncWechatHeartbeat({ timeoutMs: 3000 });
    console.log(JSON.stringify({ at: new Date().toISOString(), ...res }));
    try {
      trimHeartbeatLog(path.join(resolveStateDir(), "heartbeat.log"));
    } catch {
      // 忽略日志裁剪异常，避免影响心跳本身
    }
    return;
  }

  if (cmd === "unbind") {
    console.log(JSON.stringify(unbindIndependent(), null, 2));
    return;
  }

  console.error(`未知命令: ${cmd}`);
  usage();
  process.exit(1);
}

main().catch((err) => {
  console.error("执行失败:", err?.message || err);
  process.exit(1);
});
