# FriendX App 生产环境文档（Milestone B）

更新时间：2026-12-30（UTC+8）

## 1. 生产入口地址（零 DNS 变更、零新证书）

| 用途 | 生产 URL | 后端 / 静态目录 |
|---|---|---|
| Web App（PWA 入口） | `https://friendx.top/app/` | `/opt/friend-web/app/`（由 `/opt/friendx-app/friendx-app-wrapper/pwa/app/` 发布） |
| OAuth2 PKCE 回调 | `https://friendx.top/app/callback` | `/opt/friend-web/app/callback.html` |
| PWA Manifest | `https://friendx.top/app/manifest.webmanifest` | `/opt/friend-web/app/manifest.webmanifest` |
| 统一 App API | `https://friendx.top/app-api/` | Nginx 反向代理至 `127.0.0.1:3965/`（关闭 `proxy_buffering` 以支持 SSE） |
| 能力探针（匿名） | `https://friendx.top/app-api/v1/capabilities` | 公开只读 |
| 当前用户与默认工作区 | `https://friendx.top/app-api/v1/me` | 需 Friend ID Bearer Token（`day1:read` 或 `day1:chat`） |
| 多用户 Day1 流式对话 | `POST https://friendx.top/app-api/v1/workspaces/{ws}/day1/chat/stream` | 需 Bearer Token（`day1:chat`）+ 工作区成员校验 |
| 对话列表 / 消息 / 记忆 | `GET/DELETE https://friendx.top/app-api/v1/workspaces/{ws}/day1/{conversations,memories}` | 需 Bearer Token（`day1:read`）+ 工作区成员校验 |
| Friend ID（公共原生客户端） | `https://id.friendx.top` | `client_id=friendx-app`，PKCE S256，Refresh Rotation，`/token/revocation` |

## 2. 生产服务与端口清单

| Systemd 服务 | 监听地址 | 代码路径 | 数据 / 配置路径（仅路径，不含密钥） |
|---|---|---|---|
| `friendx-app-api.service` | `127.0.0.1:3965` | `/opt/friendx-app/friendx-app-api-candidate/prod-server.mjs` | DB: `/var/lib/friendx-app/day1-tenants.sqlite`；Introspect Token: `/var/lib/friendx-app/friend-id-introspect.token`（600） |
| `friendx-day1-tenant.service` | `127.0.0.1:3966` | `/opt/friendx-app/staging/day1-tenant/service.py` | Env: `/var/lib/friendx-app/day1-tenant.env`（600）；仅只读复用 `/opt/friend-day1/backend/app/advisor.py`，不访问旧 Day1 数据或 Google Sheets |
| `friend-id.service` | `127.0.0.1:3935` | `/opt/friend-id/server.mjs` | Config: `/var/lib/friend-id/config.json`；DB: `/var/lib/friend-id/friend-id.sqlite` |
| `friend-day1.service`（旧单人版） | `127.0.0.1:3920` | `/opt/friend-day1/backend/app/auth.py` | 已改为 fail-closed（未配置 token 返回 503，使用 `hmac.compare_digest`），原 iOS Day1 持有 token 正常访问 |

## 3. 安全边界

- **Friend ID 内部自省**：`/internal/introspect` 同时在 Nginx（`/etc/nginx/sites-available/friendx-id` 中 `location ^~ /internal/ { return 404; }`）与 Express 层拦截公网与任何携带代理头（`x-forwarded-*` / `forwarded` / `x-real-ip`）的请求，仅允许本机直连（`127.0.0.1`）并校验 `X-Friend-ID-Introspect-Token`。
- **多租户隔离**：所有 `/v1/me` 与 `/v1/workspaces/{ws}/...` 接口均强制校验 Bearer Token、`iss`、`aud`、`scope` 与 SQLite 成员表；跨用户访问返回 `403`。
- **限流**：`friendx-app-api` 启用 `trustLoopbackProxy: true`，基于 Nginx 传递的 `X-Real-IP` 按真实客户端 IP 与用户主体（subject）双维度限流。
- **旧 Day1 隔离**：多用户 Day1 使用独立数据库 `/var/lib/friendx-app/day1-tenants.sqlite`，永不读取旧 Day1 数据库或 Google Sheets；旧 Day1 `:3920` 未配置 token 时 fail-closed（返回 `503`）。
- **视觉规范**：`https://friendx.top/app/` 保持 V3 视觉风格完全不变，仅在 `https://friendx.top` 域名下默认开启真实 Friend ID 登录与 `/app-api` 连接（可通过 `?staging=0` 临时切回静态预览）。

## 4. 一键回滚路径

迁移前完整备份与回滚脚本位于：
`/root/backups/milestone-b-pre-20261230-174933/`（权限 `700`）

包含：
- `friend-id-src.tar.gz`、`friend-id-config.json`、`friend-id.sqlite`（SQLite 一致性热备）
- `day1-auth.py`（旧 Day1 认证原文件）
- `nginx-friendx-web`、`nginx-friendx-id.file`（Nginx 原配置）
- `rollback.sh`（可执行一键回滚脚本）

执行回滚：
```bash
bash /root/backups/milestone-b-pre-20261230-174933/rollback.sh
```
脚本会自动停止并禁用 `friendx-app-api` 与 `friendx-day1-tenant`，恢复 `friend-id` 源码/配置/数据库、旧 Day1 `auth.py`、Nginx 配置并重载，清理 `/opt/friend-web/app/`。

## 5. iOS 真机 / TestFlight 构建所需条件（需 Mac）

当前 Linux 服务器无法编译或签名 iOS 二进制，`/opt/friendx-app/friendx-app-wrapper/ios/` 工程已预填生产端点（`FriendXStagingAPIBase = https://friendx.top/app-api`，`FriendXStagingIDBase = https://id.friendx.top`，回调 URL Scheme `top.friendx.wrapper:/oauth/callback` 已在生产 Friend ID 白名单中注册）。

在 Mac 上打包真机 / TestFlight 需要：
1. **硬件与软件**：一台 macOS 机器 + Xcode 16+（含 iOS SDK）。
2. **源码拉取**：将 VPS `/opt/friendx-app/friendx-app-wrapper/ios/` 目录同步至 Mac。
3. **开启生产登录开关**：在 `ios/FriendX/Info.plist` 中将 `FriendXStagingEnabled` 从 `false` 改为 `true`（API/ID 基址已预填为生产地址）。
4. **签名与证书**：在 Xcode 登录 Apple Developer Program 个人账号，选择对应 Team ID，为 Bundle ID `top.friendx.wrapper` 配置自动签名（Automatically manage signing）与真机 Provisioning Profile。
5. **真机编译与验证**：
   - 真机运行（Product -> Run）验证 `ASWebAuthenticationSession` 唤起 `https://id.friendx.top` 登录 -> 回调 `top.friendx.wrapper:/oauth/callback` -> Keychain 存储令牌 -> Day1 对话与切后台刷新正常。
   - 归档上传（Product -> Archive -> Distribute App -> TestFlight & App Store）。
