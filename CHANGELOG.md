# Changelog

All notable changes to this project will be documented in this file.

## [0.1.2] - 2026-12-29

### Added
- `wechat_bind_start` 支持零依赖生成高清 PNG 二维码，通过 MCP 标准 `image` 内容块直接在对话窗渲染扫码图（同时保存本地 `bind-qrcode.png` / `bind-qrcode.svg` 作为兜底）。
- 新增 `wechat_heartbeat` MCP 工具（支持 `status` / `install` / `uninstall` / `sync`），并更新 `/wechat-setup` 技能，实现从扫码、激活到开启定时保活的全流程对话内零终端引导。
- `wechat_status` 新增 `contextTokenUpdatedAt` 与 `contextTokenAgeHours` 字段，独立追踪 `context_token` 最近一次由用户入站消息刷新的真实时间，与心跳 `lastSyncAt` 解耦。
- 新增超长消息自动分段与截断保护（`splitMessageChunks`），避免大段报错堆栈或长摘要触发微信单条文本上限或截断 emoji 代理对。
- 新增 `heartbeat.log` 自动裁剪轮转（`trimHeartbeatLog`），防止定时心跳日志长期无限增长。
- 新增英文文档 `README.en.md`，并在中英文 README 顶部提供语言切换入口。

### Fixed
- 修复通过 `npx -y wechat-bridge-mcp heartbeat install` 安装 macOS `launchd` 定时心跳时，plist 写入临时 `_npx` 缓存路径导致缓存清理后心跳失效的问题（自动回退为稳定的 `npx -y wechat-bridge-mcp heartbeat` 并在 `PATH` 中补齐当前 `node` 目录）。
- 为 `askWechat` 补齐与 `notifyWechat` 一致的过期 `context_token` 自动刷新重试与超长消息分段发送能力。

### Changed
- 强化 `rules/AGENTS.md` 自动汇报触发条件，明确覆盖版本与研发完工、打包构建部署、应用提审、修复闭环、长时间/高消耗任务及阻塞异常。
- 升级 GitHub Actions（`actions/checkout@v6`、`actions/setup-node@v6`），消除 Node 20 运行时弃用警告。

## [0.1.1] - 2026-12-25

### Added
- 新增 `heartbeat` CLI 子命令：支持单次静默同步微信游标与 `context_token`（`wechat-bridge-mcp heartbeat`），以及 macOS `launchd` 定时心跳一键安装/卸载/状态查询（`heartbeat install [小时数]` / `uninstall` / `status`）。
- 新增 GitHub Actions CI 工作流（`.github/workflows/ci.yml`），在每次 push 和 PR 时于 Node 20 / 22 / 24 上自动运行单元测试。
- 新增 `src/version.mjs`，将运行时版本号与 `package.json` 统一为单一数据源。

### Fixed
- `notifyWechat` 在缺少 `context_token` 或推送返回错误（如会话过期导致 `iLink error ret=-2`）时，自动执行一次 `getUpdates` 刷新最新上下文并重试发送。

### Changed
- 重构 `README.md` 结构，精简接入文档并新增心跳保活说明。
- 更新 `LICENSE` 与 `package.json` 许可声明。

### Tests
- 补充 `notifyWechat` 过期上下文自动刷新重试测试、`renderLaunchdPlist` 测试，以及各平台 manifest 版本号一致性校验。

## [0.1.0] - 2026-12-20

### Added
- 首个公开版本：零依赖微信 ClawBot（iLink Bot）MCP Server 与 CLI，支持 `wechat_notify` 主动推送与 `wechat_ask` 双向远程确认。
- 内置多平台插件清单（Antigravity、Trae、Cursor、Codex、WorkBuddy、Qoder）及 npm OIDC Trusted Publishing 自动发版流程。
