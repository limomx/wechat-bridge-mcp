# Changelog

All notable changes to this project will be documented in this file.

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
