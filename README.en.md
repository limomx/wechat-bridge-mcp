# wechat-bridge-mcp

[简体中文](./README.md) | **English**

[![CI](https://github.com/limomx/wechat-bridge-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/limomx/wechat-bridge-mcp/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/wechat-bridge-mcp.svg)](https://www.npmjs.com/package/wechat-bridge-mcp)
[![npm downloads](https://img.shields.io/npm/dm/wechat-bridge-mcp.svg)](https://www.npmjs.com/package/wechat-bridge-mcp)
[![Node.js >= 20](https://img.shields.io/badge/node-%3E%3D20-brightgreen.svg)](https://nodejs.org)
[![License: Custom](https://img.shields.io/badge/License-Custom-orange.svg)](./LICENSE)

A zero-dependency WeChat ClawBot (iLink Bot) MCP Server & CLI that gives local AI Coding Agents **proactive progress notifications (`wechat_notify`)** and **live two-way remote approvals (`wechat_ask`)**.

## Features

- **Zero dependencies, no relay server**: Built purely on Node.js `>= 20`, connecting directly to WeChat's official gateway `ilinkai.weixin.qq.com`. Credentials stay strictly on your local machine under `~/.trae-wechat-bridge/` (`0700` / `0600`).
- **Proactive one-way notifications**: Automatically push milestone summaries, build/release completions, or blocking errors straight to your WeChat.
- **Two-way remote approvals**: Pause before high-risk steps and wait for your reply directly in WeChat, then return your decision live to the running agent.
- **Session resilience & long-message safety**: Automatically refreshes expired `context_token` and retries on failure for both `wechat_notify` and `wechat_ask`; safely splits oversized messages without breaking emoji surrogate pairs; includes a one-command macOS `launchd` silent heartbeat with automatic log trimming.

## Quick Start

### 1. Scan QR Code to Bind & Activate

```bash
npx -y wechat-bridge-mcp login
```

1. Scan the terminal QR code (or open `~/.trae-wechat-bridge/bind-qrcode.png` / `bind-qrcode.svg`) with WeChat on your phone and confirm binding.
2. Open the newly bound **WeChat ClawBot** chat in WeChat and send `hi` once to activate the session.

> Each WeChat account can bind only 1 ClawBot at a time. If your primary WeChat account is already bound to another ClawBot (such as Trae's built-in bot), scan with a secondary WeChat account to keep them isolated.

### 2. Connect Your MCP Client

Works with **Google Antigravity, Trae / Trae CN, Cursor, OpenAI Codex, WorkBuddy, Qoder**, and any standard stdio MCP client.

Standard stdio config:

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
<summary>Native plugin & one-click setup by client</summary>

- **Google Antigravity** (native plugin with MCP, rules, and `/wechat-setup` skill):
  ```bash
  agy plugin install https://github.com/limomx/wechat-bridge-mcp
  ```
- **Trae / Trae CN** (paste into your browser address bar for one-click import, or add to `User/mcp.json`):
  - Trae CN: `trae-cn://trae.ai-ide/mcp-import?type=stdio&name=wechat-bridge&config=eyJjb21tYW5kIjoibnB4IiwiYXJncyI6WyIteSIsIndlY2hhdC1icmlkZ2UtbWNwIiwibWNwIl19`
  - Trae Global: `trae://trae.ai-ide/mcp-import?type=stdio&name=wechat-bridge&config=eyJjb21tYW5kIjoibnB4IiwiYXJncyI6WyIteSIsIndlY2hhdC1icmlkZ2UtbWNwIiwibWNwIl19`
- **OpenAI Codex** (includes `.codex-plugin/plugin.json` and `.agents/plugins/marketplace.json`):
  ```bash
  codex plugin marketplace add limomx/wechat-bridge-mcp
  ```
  Or add to `~/.codex/config.toml`:
  ```toml
  [mcp_servers.wechat-bridge]
  command = "npx"
  args = ["-y", "wechat-bridge-mcp", "mcp"]
  ```
- **Cursor**: Add the standard stdio config above to `.cursor/mcp.json`.
- **WorkBuddy**: Includes `.codebuddy-plugin/` and `connector-meta.json`, or add to `~/.workbuddy/mcp.json`.
- **Qoder / Qoder CN**: Includes `.qoder-plugin/plugin.json`, or add to `~/.qoder-cn/mcp.json`.

</details>

*(Optional: Add [`rules/AGENTS.md`](./rules/AGENTS.md) to your global agent rules so your coding agent proactively sends WeChat updates on milestones, builds, releases, and blockers.)*

### 3. Enable Silent Heartbeat (Recommended)

WeChat ClawBot may reclaim inactive sessions over time. On macOS, install a silent background heartbeat (syncs every 6 hours without spamming messages):

```bash
npx -y wechat-bridge-mcp heartbeat install 6
```

## MCP Tools

| Tool | Description | Key Parameters |
|---|---|---|
| `wechat_status` | Inspect binding status, `context_token` freshness, and last sync time | — |
| `wechat_notify` | Push a WeChat notification (auto-refreshes context on failure & splits long text) | `title`, `message`, `project?`, `status?` |
| `wechat_ask` | Send a question to WeChat and wait for the user's reply | `question`, `title?`, `project?`, `timeoutSeconds?` |
| `wechat_bind_start` | Generate QR code for binding (inline PNG image + local PNG/SVG files) | — |
| `wechat_bind_wait` | Poll QR scan confirmation and save credentials | `qrcode?`, `timeoutSeconds?`, `waitForActivationSeconds?` |
| `wechat_heartbeat` | Inspect, install, uninstall macOS scheduled heartbeat, or sync immediately in chat | `action?`, `intervalHours?` |
| `wechat_unbind` | Remove locally stored credentials | — |

## CLI Usage

```bash
wechat-bridge-mcp login                         # Bind via QR code and wait for first activation
wechat-bridge-mcp status                        # Check binding & context_token freshness
wechat-bridge-mcp notify "Title" "Body" "Proj" success
wechat-bridge-mcp ask "Continue release? Reply 1/2" 180
wechat-bridge-mcp heartbeat                     # Run a single silent sync immediately
wechat-bridge-mcp heartbeat install [hours]     # Install macOS launchd heartbeat (default 6h)
wechat-bridge-mcp heartbeat status              # Check scheduled heartbeat status
wechat-bridge-mcp heartbeat uninstall           # Remove scheduled heartbeat
wechat-bridge-mcp unbind                        # Clear local credentials
```

## Privacy & Security

- Connects directly to WeChat's official gateway `https://ilinkai.weixin.qq.com` with no third-party relay.
- Local credentials are stored under `~/.trae-wechat-bridge` (override via `WECHAT_BRIDGE_DIR`) with strict `0700` / `0600` permissions.
- Never reads or scans any host IDE's private storage directories.

## Development & Changelog

```bash
npm test
```

See [CHANGELOG.md](./CHANGELOG.md) for release history.

## License

See [LICENSE](./LICENSE).
