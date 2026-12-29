# wechat-bridge-mcp

**简体中文** | [English](./README.en.md)

[![CI](https://github.com/limomx/wechat-bridge-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/limomx/wechat-bridge-mcp/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/wechat-bridge-mcp.svg)](https://www.npmjs.com/package/wechat-bridge-mcp)
[![npm downloads](https://img.shields.io/npm/dm/wechat-bridge-mcp.svg)](https://www.npmjs.com/package/wechat-bridge-mcp)
[![Node.js >= 20](https://img.shields.io/badge/node-%3E%3D20-brightgreen.svg)](https://nodejs.org)
[![License: Custom](https://img.shields.io/badge/License-Custom-orange.svg)](./LICENSE)

零依赖微信 ClawBot（iLink Bot）MCP Server 与 CLI，为本地 AI Coding Agent 提供**主动进度推送（`wechat_notify`）**与**双向远程确认（`wechat_ask`）**能力。

## 特性

- **零依赖、无中转**：基于 Node.js `>= 20` 原生实现，直连微信官方网关 `ilinkai.weixin.qq.com`，凭据仅保存在本机 `~/.trae-wechat-bridge/`（`0700` / `0600`）。
- **单向主动推送**：任务完工、阶段里程碑或命令阻塞报错时，主动推送摘要到微信。
- **双向远程审批**：高风险节点暂停等待，你在微信直接回复选项或意见，结果即时回传给当前任务。
- **防掉线机制**：推送失败自动同步刷新 `context_token` 并重试；内置 macOS `launchd` 静默心跳安装命令。

## 快速开始

### 1. 扫码绑定并激活

```bash
npx -y wechat-bridge-mcp login
```

1. 使用手机微信扫描终端二维码（或打开 `~/.trae-wechat-bridge/bind-qrcode.png` / `bind-qrcode.svg`）并确认绑定。
2. 在微信打开新绑定的「微信 ClawBot」对话窗，发送一句 `hi` 完成首次会话激活。

> 单个微信号同时只能绑定 1 个 ClawBot。若主号已绑定 Trae 原生「TRAE宝」，建议使用副号扫码以物理隔离。

### 2. 配置 MCP 客户端

支持 **Google Antigravity、Trae / Trae CN、Cursor、OpenAI Codex、WorkBuddy、Qoder** 等标准 MCP 客户端。

通用 stdio 配置：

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

<details>
<summary>各客户端原生插件 / 快捷接入方式</summary>

- **Google Antigravity**（原生插件，含 MCP、规则与 `/wechat-setup` 技能）：
  ```bash
  agy plugin install https://github.com/limomx/wechat-bridge-mcp
  ```
- **Trae / Trae CN**（复制到浏览器地址栏一键导入，或写入 `User/mcp.json`）：
  - 国内版：`trae-cn://trae.ai-ide/mcp-import?type=stdio&name=wechat-bridge&config=eyJjb21tYW5kIjoibnB4IiwiYXJncyI6WyIteSIsIndlY2hhdC1icmlkZ2UtbWNwIiwibWNwIl19`
  - 国际版：`trae://trae.ai-ide/mcp-import?type=stdio&name=wechat-bridge&config=eyJjb21tYW5kIjoibnB4IiwiYXJncyI6WyIteSIsIndlY2hhdC1icmlkZ2UtbWNwIiwibWNwIl19`
- **OpenAI Codex**（仓库已内置 `.codex-plugin/plugin.json` 与 `.agents/plugins/marketplace.json`）：
  ```bash
  codex plugin marketplace add limomx/wechat-bridge-mcp
  ```
  或在 `~/.codex/config.toml` 中添加：
  ```toml
  [mcp_servers.wechat-bridge]
  command = "npx"
  args = ["-y", "wechat-bridge-mcp", "mcp"]
  ```
- **Cursor**：在 `.cursor/mcp.json` 中使用上方通用配置。
- **WorkBuddy**：仓库内置 `.codebuddy-plugin/` 与 `connector-meta.json`，或直接写入 `~/.workbuddy/mcp.json`。
- **Qoder / Qoder CN**：仓库内置 `.qoder-plugin/plugin.json`，或直接写入 `~/.qoder-cn/mcp.json`。

</details>

*(可选：将 [`rules/AGENTS.md`](./rules/AGENTS.md) 加入你的全局规则，让 Agent 在里程碑和阻塞时自动汇报。)*

### 3. 开启静默心跳（推荐）

微信 ClawBot 长时间无同步可能回收会话上下文。macOS 可一键安装每 6 小时自动同步的静默心跳（不发微信消息）：

```bash
npx -y wechat-bridge-mcp heartbeat install 6
```

## MCP 工具一览

| 工具名 | 说明 | 主要参数 |
|---|---|---|
| `wechat_status` | 查看绑定与 `context_token` 激活状态 | — |
| `wechat_notify` | 主动推送通知（失败时自动刷新上下文重试） | `title`, `message`, `project?`, `status?` |
| `wechat_ask` | 发送问题并阻塞等待微信回复 | `question`, `title?`, `project?`, `timeoutSeconds?` |
| `wechat_bind_start` | 生成扫码绑定二维码（直接返回高清 PNG 图片 + 本地 PNG/SVG 文件） | — |
| `wechat_bind_wait` | 轮询扫码结果并保存凭据 | `qrcode?`, `timeoutSeconds?`, `waitForActivationSeconds?` |
| `wechat_heartbeat` | 对话内查看/一键安装/卸载 macOS 定时保活心跳或立即静默同步 | `action?`, `intervalHours?` |
| `wechat_unbind` | 清除本地保存的凭据 | — |

## CLI 用法

```bash
wechat-bridge-mcp login                         # 扫码绑定并等待首次激活
wechat-bridge-mcp status                        # 查看状态
wechat-bridge-mcp notify "标题" "正文" "项目" success
wechat-bridge-mcp ask "是否继续发布？回复 1/2" 180
wechat-bridge-mcp heartbeat                     # 立即静默同步一次上下文
wechat-bridge-mcp heartbeat install [小时数]    # 安装 macOS launchd 定时心跳（默认 6h）
wechat-bridge-mcp heartbeat status              # 查看定时心跳状态
wechat-bridge-mcp heartbeat uninstall           # 卸载定时心跳
wechat-bridge-mcp unbind                        # 解绑本地凭据
```

## 隐私与安全

- 仅直连微信官方网关 `https://ilinkai.weixin.qq.com`，无第三方中转。
- 本地凭据目录默认 `~/.trae-wechat-bridge`（可通过 `WECHAT_BRIDGE_DIR` 覆盖），严格 `0700` / `0600` 权限。
- 绝不读取宿主 IDE 的私有存储目录。

## 开发与变更记录

```bash
npm test
```

版本变更详见 [CHANGELOG.md](./CHANGELOG.md)。

## License

详见 [LICENSE](./LICENSE)。
