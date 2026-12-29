---
name: wechat-setup
description: >-
  引导用户通过微信扫码绑定并首次激活独立微信 ClawBot 机器人，或排查微信通知收不到的问题。当用户要求绑定微信、连接 ClawBot、配置微信通知或运行 /wechat-setup 时调用。
---

# 微信 ClawBot 扫码绑定与首次激活流程

按以下四步完成全流程对话内一键配置（全程无需终端命令）：

1. **检查当前状态**：
   先调用 `wechat_status` 查看 `bound` 与 `activated` 状态。若两者均为 `true`，直接告知用户已就绪，并顺带检查第 4 步的静默保活心跳状态。

2. **扫码绑定独立 ClawBot**：
   - 调用 `wechat_bind_start`，该工具会直接在对话中返回高清 PNG 二维码图片（同时提供本地 `qrPngPath` / `qrSvgPath` 与 `qrcodeUrl` 作为兜底）。
   - 引导用户直接用手机微信扫描二维码并确认绑定，提醒：**单个微信号同时只能绑定 1 个 ClawBot**（若主力微信已绑定其他工具如「TRAE宝」，请使用副号微信扫码）。
   - 调用 `wechat_bind_wait`（可设 `timeoutSeconds: 120`）等待用户微信扫码确认。

3. **首次发消息激活会话（关键必做）**：
   - 扫码确认后，提醒用户打开微信里的「微信 ClawBot」聊天窗**主动发送一句 `hi`**（在用户发第一句话前，微信网关会静默拦截机器人的首推消息）。
   - 调用一次 `wechat_ask`（例如 `question: "请在微信回复 hi 完成首次激活"`，`timeoutSeconds: 120`）接住首条消息并自动缓存 `context_token`。
   - 收到回复后再调用一次 `wechat_notify` 发送欢迎回执，确认双向链路打通。

4. **一键开启静默保活心跳（macOS 推荐）**：
   - 调用 `wechat_heartbeat`（`action: "status"`）检查定时心跳状态。
   - 若当前为 macOS 且尚未安装，询问用户是否开启每 6 小时静默保活（同意后直接调用 `wechat_heartbeat` 传入 `action: "install", intervalHours: 6` 一键完成安装）。
