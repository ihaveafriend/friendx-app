# FriendX App Staging（第二步 · 里程碑 A）

完全隔离的本机 staging 环境，**不改动线上 Friend ID (:3935)、线上 Day1 (:3920)、Nginx 或任何视觉样式**。

## 组成与本机端口
- **Friend ID Staging**（`127.0.0.1:14035`）：`staging/friend-id-staging/server.mjs`
  - 新增公开原生客户端 `friendx-app`（Authorization Code + 强制 PKCE S256，无 client_secret）
  - 支持 `refresh_token`（30 天轮换，旧令牌重用自动撤销整个授权）与 `/token/revocation`
  - 新增仅本机鉴权的 `/internal/introspect` 供 App API 校验不透明访问令牌
  - 使用独立配置与数据库副本 `/var/lib/friendx-app-staging/friend-id-staging.sqlite`
- **Day1 多用户 Worker**（`127.0.0.1:14020`）：`staging/day1-tenant/service.py`
  - 只读复用 `/opt/friend-day1/backend/app/advisor.py` 模型调用链路，不读全局 `friend_day1.db` 或老板表格
  - 仅接受内部服务令牌，禁止客户端传 `custom_provider` / `custom_api_key`
- **FriendX App 统一 API**（`127.0.0.1:14003`）：`friendx-app-api-candidate/staging-server.mjs`
  - `GET /v1/me` 首次登录按 `(issuer, sub)` 自动创建个人工作区
  - 会话、消息、记忆全部按 `(issuer, workspace_id, owner_sub)` 隔离在 `/var/lib/friendx-app-staging/day1-tenants.sqlite`
  - 强制鉴权（无令牌 401）、每用户限流与单并发保护
- **App Wrapper 预览与 iOS 接入**（`127.0.0.1:14004`）：
  - 默认视觉和占位行为 100% 保持 V3 不变
  - 浏览器访问 `http://127.0.0.1:14004/app/preview.html?staging=1` 即可体验登录与文字对话
  - iOS 工程可通过 `Info.plist`（`FriendXStagingEnabled=true`）或环境变量 `FRIENDX_STAGING_API_BASE` / `FRIENDX_STAGING_ID_BASE` 开启

## 启动与试用
1. 在 VPS 上运行：
   ```bash
   /opt/friendx-app/staging/run-staging.sh
   ```
2. 从本机通过 SSH 端口转发体验：
   ```bash
   ssh -i <key> -p 8443 -L 14004:127.0.0.1:14004 -L 14003:127.0.0.1:14003 -L 14035:127.0.0.1:14035 root@107.174.108.41
   ```
   打开 `http://127.0.0.1:14004/app/preview.html?staging=1`，用已有 Friend Chat 真人账号登录测试。

## 运行自动化测试
```bash
cd /opt/friendx-app/friendx-app-api-candidate && node test_api.mjs
cd /opt/friendx-app/friendx-app-wrapper && python3 tests/static_checks.py
cd /opt/friendx-app/staging && node --test test_staging_e2e.mjs
```
