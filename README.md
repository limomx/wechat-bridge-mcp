# WeChat Bridge (`wechat-bridge-mcp`)

[![npm version](https://img.shields.io/npm/v/wechat-bridge-mcp.svg)](https://www.npmjs.com/package/wechat-bridge-mcp)
[![npm downloads](https://img.shields.io/npm/dm/wechat-bridge-mcp.svg)](https://www.npmjs.com/package/wechat-bridge-mcp)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](./LICENSE)
[![Node.js >= 20](https://img.shields.io/badge/node-%3E%3D20-brightgreen.svg)](https://nodejs.org)

面向 **Trae / Google Antigravity / Cursor / Claude Code** 等本地 AI Coding Agent 的**零依赖微信进度通知与远程确认（审批）桥接器**。

基于微信官方 ClawBot（iLink Bot）协议，纯 Node.js（`>= 20`）原生实现，**0 第三方 npm 依赖、0 中转服务器（凭据仅保存在你本机权限 `0600` 文件中）**。

## 解决什么痛点？

1. **普通桌面任务跑完自动推微信**：例如 Trae CN 内置的「TRAE宝」默认只回推由微信发起的 IM 会话，在 IDE 桌面端新建的普通任务完成后不会推微信；挂上本 MCP 后，任何本地任务完成、报错或到达里程碑都能调用 `wechat_notify` 主动发微信。
2. **离开电脑也能手机拍板（双向阻塞问答）**：任务跑到高危节点（如发布生产、删库/删文件、多方案二选一）时，Agent 调用 `wechat_ask` 把选项推到你微信并暂停等待；你在微信直接回复 `1` 或文字意见，结果精准回到当前任务继续执行。

---

## 快速开始

### 第 1 步：扫码绑定独立微信 ClawBot（并完成首次激活）

```bash
npx -y wechat-bridge-mcp login
```
*(若在本地克隆仓库运行：`node ./src/cli.mjs login`)*

按终端提示操作两步即可：
1. **微信扫码确认**：终端会直接打印字符二维码（同时生成高清矢量图 `~/.trae-wechat-bridge/bind-qrcode.svg`），用手机微信扫码确认。
   > **提示**：单个微信号同时只能绑定 1 个 ClawBot。如果你的主力微信已绑定了 Trae 原生「TRAE宝」并希望两者同时在线，请用**副号微信**扫码绑定本插件（主力号继续给TRAE宝远程下命令，副号专属收双端进度播报与 `wechat_ask` 审批，物理隔离互不串台）。
2. **发一句 `hi` 完成首次激活（必做）**：扫码后打开微信里的「微信 ClawBot」聊天窗，主动发一句 `hi`。
   > 微信服务端防骚扰机制要求用户先主动发第一句话激活会话并下发 `context_token`，激活后工具会自动持久化 `context_token` 并回推一条「激活成功」确认消息。

---

### 第 2 步：接入你的 AI 编程工具

#### A. 在 Trae / Trae CN 中使用

**一键导入链接**（包发布到 npm 后，复制到浏览器地址栏回车即可唤起 Trae 一键导入）：
- **Trae CN 国内版**：`trae-cn://trae.ai-ide/mcp-import?type=stdio&name=wechat-bridge&config=eyJjb21tYW5kIjoibnB4IiwiYXJncyI6WyIteSIsIndlY2hhdC1icmlkZ2UtbWNwIiwibWNwIl19`
- **Trae 国际版**：`trae://trae.ai-ide/mcp-import?type=stdio&name=wechat-bridge&config=eyJjb21tYW5kIjoibnB4IiwiYXJncyI6WyIteSIsIndlY2hhdC1icmlkZ2UtbWNwIiwibWNwIl19`

或手动编辑 `~/Library/Application Support/Trae CN/User/mcp.json`（国际版为 `Trae/User/mcp.json`）：

```json
{
  "mcpServers": {
    "wechat-bridge": {
      "command": "npx",
      "args": ["-y", "wechat-bridge-mcp", "mcp"]
    }
  }
}
```
*(本地源码直接挂载可将 `command` 设为 `"node"`，`args` 设为 `["/绝对路径/src/mcp-server.mjs"]`。)*

推荐在 Trae **个人规则（User Rules）** 中加入自动汇报规则（可直接复制 [`rules/AGENTS.md`](./rules/AGENTS.md) 内容）。

#### B. 在 Google Antigravity 中作为原生插件安装

本仓库根目录已完整符合 **Antigravity Plugin 规范**（含 `plugin.json`、`mcp_config.json`、`assets/logo.svg`、`rules/AGENTS.md` 与 `/wechat-setup` 引导技能）：

```bash
# 从 GitHub 仓库或本地目录直接安装为 Antigravity 插件
agy plugin install https://github.com/limomx/wechat-bridge-mcp
```

安装后在 Antigravity 中输入 `/wechat-setup` 即可在聊天窗内引导扫码绑定与激活，且可在 **Plugins** 面板一键开关（MCP 与自动汇报规则同步启停）。

#### C. 在 Cursor / Claude Code 中使用

在 `.cursor/mcp.json` 或 `~/.claude.json` 的 `mcpServers` 中添加同样的 `npx -y wechat-bridge-mcp mcp` 配置即可。

#### D. 在 OpenAI Codex 中使用

本仓库提供了 Codex 插件清单 [`.codex-plugin/plugin.json`](./.codex-plugin/plugin.json)、共享 MCP 配置 [`.mcp.json`](./.mcp.json) 与仓库级插件目录 [`.agents/plugins/marketplace.json`](./.agents/plugins/marketplace.json)，因此整个仓库可以直接作为 Codex 的 Git 插件市场：

```bash
# 把本仓库加为 Codex 插件市场，之后在 /plugins 中安装 wechat-bridge
codex plugin marketplace add limomx/wechat-bridge-mcp
# 只想拉取市场清单时可用稀疏检出
codex plugin marketplace add limomx/wechat-bridge-mcp --sparse .agents/plugins
```

也可以只在 `~/.codex/config.toml` 中手动加入 MCP：

```toml
[mcp_servers.wechat-bridge]
command = "npx"
args = ["-y", "wechat-bridge-mcp", "mcp"]
```

#### E. 在 WorkBuddy 中使用

仓库内已包含两个清单，分别对应两种分发方式：

- **插件（本地 / 团队）**：[`.codebuddy-plugin/plugin.json`](./.codebuddy-plugin/plugin.json) + [`.mcp.json`](./.mcp.json)。把本仓库目录作为插件目录加载（CodeBuddy / WorkBuddy Code 支持 `--plugin-dir`），或在 WorkBuddy 的插件市场添加本仓库为 Git 市场。
- **连接器（官方 Connector 市场）**：[`connector-meta.json`](./connector-meta.json)，配合 `.mcp.json`、`skills/` 与 `assets/logo.svg` 打包后提交 WorkBuddy 开放平台审核。

手动接入只需在 `~/.workbuddy/mcp.json`（或 WorkBuddy 的 MCP 设置）中加入：

```json
{
  "mcpServers": {
    "wechat-bridge": { "type": "stdio", "command": "npx", "args": ["-y", "wechat-bridge-mcp", "mcp"] }
  }
}
```

#### F. 在 Qoder / Qoder CN 中使用

仓库内已按 Qoder 插件规范提供 [`.qoder-plugin/plugin.json`](./.qoder-plugin/plugin.json)（含 `skills/wechat-setup` 技能）与 [`.mcp.json`](./.mcp.json) 声明，可直接把仓库根目录打成 ZIP 后在 Qoder 扩展市场提审；本地使用只需在 `~/.qoder-cn/mcp.json` 的 `mcpServers` 中加入与上方相同的 `npx -y wechat-bridge-mcp mcp` 配置。

---

## 提供的 MCP 工具一览

| 工具名 | 用途 | 关键参数 |
|---|---|---|
| `wechat_status` | 查看当前绑定状态与 `activated`（是否已缓存 `context_token`） | 无 |
| `wechat_notify` | 非阻塞主动推送任务阶段进度、完工摘要或报错提醒 | `title`, `message`, `project?`, `status?` (`success`/`info`/`warning`/`error`) |
| `wechat_ask` | 发送问题到微信并**阻塞等待用户微信回复**，将回复文本返回给当前任务 | `question`, `title?`, `project?`, `timeoutSeconds?` (默认 `180`) |
| `wechat_bind_start` | 生成独立 ClawBot 绑定二维码（返回终端二维码与本地 `.svg` 路径） | 无 |
| `wechat_bind_wait` | 轮询扫码结果并保存凭据，支持 `waitForActivationSeconds` 一并等待首条消息激活 | `qrcode?`, `timeoutSeconds?`, `waitForActivationSeconds?` |
| `wechat_unbind` | 清除本机 `~/.trae-wechat-bridge/` 下保存的凭据 | 无 |

---

## 命令行（CLI）独立用法

除了作为 MCP Server 被 AI 调用外，也可以在任意 CI/构建脚本后直接调用：

```bash
# 查看绑定与激活状态
npx wechat-bridge-mcp status

# 构建完成后主动发一条微信
npx wechat-bridge-mcp notify "打包完成" "Release 构建通过，耗时 4m12s" "my-app" "success"

# 脚本执行高危步骤前请求微信确认
npx wechat-bridge-mcp ask "即将发布生产环境，回复 1 继续，回复 2 取消" 180
```

---

## 隐私与安全设计

- **零云端中转**：所有请求仅从你的本机直连微信官方网关 `https://ilinkai.weixin.qq.com`。
- **凭据最小权限**：本机 token 与同步游标默认保存在 `~/.trae-wechat-bridge/`（可通过 `WECHAT_BRIDGE_DIR` 覆盖），目录权限 `0700`、文件权限 `0600`。
- **严格边界隔离**：绝不扫描或读取任何宿主 IDE（如 Trae / VS Code）的私有 `globalStorage` 目录。

## 开发与测试

```bash
npm test
```

## License

[MIT](./LICENSE)
