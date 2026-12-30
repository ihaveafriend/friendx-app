# Changelog

## v0.1（Build 由 CI 运行号生成，2026-12-30）— FriendX iOS 首个 TestFlight 候选

- **开启生产登录**：iOS 工程 `Info.plist` 中 `FriendXStagingEnabled` 改为 `true`，App 默认连接生产 Friend ID `https://id.friendx.top` 与统一 API `https://friendx.top/app-api`（地址此前已预填）。
- **登录方式**：Friend ID 公共原生客户端 `friendx-app`，Authorization Code + PKCE S256，回调 `top.friendx.wrapper:/oauth/callback`，支持 refresh token 轮换与退出吊销。
- **多用户 Day1**：登录后按用户自动创建独立工作区，Day1 对话走 `/app-api/v1/workspaces/{ws}/day1/chat/stream`。
- **出口合规**：`Info.plist` 写入 `ITSAppUsesNonExemptEncryption = false`（仅使用系统标准 HTTPS/TLS）。
- **发布流水线**：新增 `.github/workflows/testflight.yml`，沿用 Friend Day1 / Friend Voice 的 GitHub Actions macOS 构建 + 手动签名 + `altool` 上传方式；先做一次无签名模拟器编译检查，再归档、导出、上传 TestFlight。
- **界面**：保持 V3 视觉不变。
