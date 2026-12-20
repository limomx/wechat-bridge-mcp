---
name: wechat-setup
description: >-
  引导用户通过微信扫码绑定并首次激活独立微信 ClawBot 机器人，或排查微信通知收不到的问题。当用户要求绑定微信、连接 ClawBot、配置微信通知或运行 /wechat-setup 时调用。
---

# 微信 ClawBot 扫码绑定与首次激活流程

按以下三步完成绑定与双向激活：

1. **检查当前状态**：
   先调用 `wechat_status` 查看 `bound` 与 `activated` 状态。若两者均为 `true`，直接告知用户已就绪，无需重复绑定。

2. **扫码绑定独立 ClawBot**：
   - 调用 `wechat_bind_start`，获取返回的 `qrSvgPath`（本地矢量二维码文件）与 `qrcodeUrl`。
   - 将 `qrSvgPath` 展示给用户，提醒：**单个微信号同时只能绑定 1 个 ClawBot**（若主力微信已绑定其他工具如「TRAE宝」，请使用副号微信扫码）。
   - 调用 `wechat_bind_wait`（可设 `timeoutSeconds: 120`）等待用户微信扫码确认。

3. **首次发消息激活会话（关键必做）**：
   - 扫码确认后，提醒用户打开微信里的「微信 ClawBot」聊天窗**主动发送一句 `hi`**（在用户发第一句话前，微信网关会静默拦截机器人的首推消息）。
   - 调用一次 `wechat_ask`（例如 `question: "请在微信回复 hi 完成首次激活"`，`timeoutSeconds: 120`）接住首条消息并自动缓存 `context_token`。
   - 收到回复后再调用一次 `wechat_notify` 发送欢迎回执，确认双向链路打通。
