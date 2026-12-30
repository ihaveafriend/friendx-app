# 第二步设计：Friend ID 登录与按用户隔离的 Day1

状态：仅设计，尚未实现或部署。编写于 2026-12-30。

## 1. 现状

### Friend ID
- 服务：`friend-id.service`，代码 `/opt/friend-id/server.mjs`、`bridge.mjs`、`storage.mjs`、`account-center.mjs`；Node + oidc-provider，监听 `127.0.0.1:3935`。配置和 SQLite 在 `/var/lib/friend-id/`（`config.json`、`friend-id.sqlite`）。
- 账号：复用 Friend Chat（`127.0.0.1:3910`）的账号。Friend ID 调用 Chat 的 `POST /api/login` 和 `GET /api/me` 验证真人用户，`sub` 就是 Chat 的稳定账号 ID。Friend ID 不保存密码。注册也通过 Chat 完成，当前注册开放，但有名额限制（检查时 71/1024）。
- 协议：issuer 为 `https://id.friendx.top`。授权 `/auth`，换取令牌 `/token`，用户信息 `/me`，JWKS `/jwks`（RS256），退出 `/session/end`。使用授权码 + 强制 PKCE S256。
- 客户端：已配置 Live、News、Skill、Experience、Office，另有账号中心内部客户端。生产配置只允许 `client_secret_basic` 机密客户端，回调地址也只允许现有批准域名，不能直接把 App 注册进去。
- 权限与时限：仅 `openid`、`profile`，授权码兑换；授权码 60 秒，访问令牌和 ID 令牌 5 分钟，授权 1 小时，Friend ID 会话 30 分钟。没有刷新令牌、令牌内省接口、撤销接口，也没有工作区或团队成员表。浏览器登录使用 HttpOnly、Secure、SameSite=Lax Cookie；ID 令牌由 RSA 签名，默认访问令牌为不透明令牌。
- 已知限制：已登录的 Friend ID 会话不会持续检查 Chat 账号是否被封禁。

### Day1
- 服务：`friend-day1.service`，FastAPI，代码 `/opt/friend-day1/backend/app/`，监听 `127.0.0.1:3920`。
- 认证：`auth.py` 只校验一个全局静态令牌；令牌未配置时会直接放行。当前线上已配置该令牌。
- 存储：单一 SQLite 文件 `/opt/friend-day1/backend/data/friend_day1.db`（目录和文件可被其他本机用户读取）。表为 `memories`、`small_tasks`、`knowledge_items`、`intel_items`、`tasks`，均无用户或工作区字段。任务可另接老板的 Google Sheets（`storage/factory.py`）。
- 对话：`advisor.py` 的 `run_advisor_chat()` 通过 `get_agent_store()` 读取全局记忆、知识和情报，并自动写入全局记忆和小任务。历史消息由客户端在请求中传入，现有数据库没有独立的会话和消息表。SSE 先发送进度，最后返回完整回复，不是逐字输出。
- 其他：`/media` 以静态目录挂载；请求允许客户端指定模型和自带密钥。默认模型优先使用 Gemini，面向普通用户前要按已确定的厂商选择策略改为服务端指定可用的付费模型。

## 2. 登录方案

采用原生 App 直接登录 Friend ID，只为新客户端扩展所需能力，现有网页客户端保持原配置。

1. 在 Friend ID 注册公开客户端 `friendx-app`，`token_endpoint_auth_method=none`，强制 PKCE S256。App 内不放 client secret。仅放行该客户端的精确回调；其他客户端仍必须是机密客户端。
2. iOS 用 `ASWebAuthenticationSession` 打开系统登录页。由于最低支持 iOS 16，首版回调可用与 Bundle ID 对应的私有协议 `top.friendx.wrapper:/oauth/callback`；以后可升级为 Universal Links。同步更新 Friend ID 的回调白名单和 CSP `form-action`。
3. App 生成随机 `state`、`nonce`、PKCE verifier。请求 `resource=friendx-app-api` 及经过同意的 `openid profile day1:read day1:chat`。修改 `loadExistingGrant()`，对 App 的新增权限展示用户同意页；拒绝未知 scope。
4. Friend ID 为该客户端签发 5 分钟访问令牌，绑定 client、`sub`、audience `friendx-app-api` 和 scope。增加仅供该客户端使用的轮换刷新令牌，例如 30 天；重复使用旧刷新令牌时撤销整个授权。
5. 统一 API 不接受 ID 令牌作为 API 凭据。Friend ID 增加仅限本机、需服务认证的内省接口，返回令牌是否有效、issuer、subject、client、audience、scope、过期时间和授权状态。统一 API 每次或最多缓存 10 秒调用它。内省不可用时拒绝请求。这样也兼容当前的不透明访问令牌。
6. iOS 令牌存 Keychain。退出登录时撤销 App 授权并清除 Keychain 和当前用户的本地缓存。Friend ID 的全局退出应同时撤销对应 App 授权；内省时检查账号是否被停用或封禁。

统一 API 的正式域名尚未确定。可选方案是使用 `https://friendx.top/app-api/`，避免新增域名和证书；需确认路径不会与现有路由冲突后再配置。本轮不改 Nginx。

## 3. 用户与工作区

- 用户唯一标识为 `(issuer, sub)`，不按昵称识别或合并账号。
- 统一 API 新建自己的 SQLite 身份映射库：`users(issuer, sub, status, created_at)`、`workspaces(id, type, owner_issuer, owner_sub)`、`memberships(workspace_id, issuer, sub, role, scopes, active)`。
- 首次登录自动创建一个个人工作区。新增 `GET /v1/me`，返回当前用户及其工作区。
- 首版只启用个人工作区。表结构预留团队工作区和 ACL，团队共享另行实现。
- 将 `server.mjs` 的 `authenticate`、`getMembership`、`loadPrivate` 接到上述实现。每次请求都验证 scope 和成员关系；不信任客户端传来的用户或角色字段。认证配置缺失时继续返回 503。
- 第三方 Agent 以后使用单独授权的 API key；本阶段先不开放。

## 4. Day1 多用户接口

```text
iOS App → FriendX 统一 API → 本机 Day1 新接口 /internal/v1/tenant/...
                 ↓
        Day1 新数据库 day1_tenants.db
```

- Day1 新建独立数据库，例如 `/var/lib/friend-day1/day1_tenants.db`，目录 700、文件 600。所有用户数据表都包含 `issuer`、`workspace_id`、`owner_sub`：
  - `conversations`、`messages`：会话与消息，外键同时绑定所有者和工作区。
  - `memories`、`small_tasks`、`missions`、`knowledge_items`：用户自己的记忆、任务和知识。
  - `attachments`：私有附件元数据，文件路径按用户分开，下载时再次鉴权。
  - `usage`：按用户记录请求次数和用量。
- 所有读写 SQL 都带完整的所有者条件。跨用户访问统一返回 404。
- 新增租户接口：创建和列出会话、读取会话消息、发起流式对话、读取和修改记忆、删除用户数据。统一 API 保留现有 `GET /v1/workspaces/{workspaceId}/day1` 和 `POST /v1/workspaces/{workspaceId}/day1/chat/stream`，并在 OpenAPI 中补充会话接口。
- 统一 API 调用 Day1 时使用独立的服务凭据，并转发用户访问令牌；Day1 自己再次验证用户令牌和工作区，不能只凭统一 API 传来的用户 ID 信任请求。新内部接口不经过 Nginx 暴露到公网。
- 给 `run_advisor_chat()` 增加显式的存储和提示词上下文参数。新接口必须传入租户存储；旧接口继续使用旧存储。新接口缺少存储时直接报错，禁止回退到全局存储。
- 服务端从数据库读取历史消息。兼容现有契约时，只接受最后一条 user 消息作为新消息，忽略或拒绝用客户端历史覆盖服务端记录；可新增可选的 `conversation_id`。禁止客户端传 `custom_provider`、`custom_api_key`。
- 新用户从空白数据开始。旧数据库、旧知识库、旧情报和老板的 Google Sheets 都不自动复制给新用户；只有审核过、明确公开的内容才能作为公共知识。旧数据迁移必须由所有者单独授权。
- 新用户的提示词改为面向普通用户的称呼，提示模型选择改为服务端配置。旧 Day1 App 继续使用原接口。
- 删除：用户可清除自己的 App 数据。正式上架前还要提供删除整个 Friend ID 账号的流程，需要协调 Chat 账号，本阶段先实现 App 内数据删除和删除申请入口。
- 记忆删除仍由用户勾选后执行，不自动删除。

## 5. 限额、旧接口与客户端

- 限制消息长度；每个用户同一时间只允许一个进行中的对话，并设置每用户每日额度及全局预算。超额返回 429。断开连接时取消尚未完成的生成，成功完成后在事务中保存回复。使用请求幂等 ID 防止重试产生重复消息。
- SSE 保持 `status`、`done`、`error` 格式，过滤内部错误和提示词。部署反向代理时只信任本机代理并据此限流。
- 修改旧 `auth.py`：未配置令牌时返回 503，保留现有 Day1 App 使用的已配置令牌。收紧 Day1 旧数据目录权限前，先确认没有其他进程依赖。
- iOS 默认进入 Day1 对话页，保持 V3 视觉。先接通文字对话和会话历史，再接语音转写与图片附件；语音和附件也必须走租户接口。
- Ideas、Tasks、Agents 和 Live 后台通话不在本阶段范围内。

## 6. 验收与发布

1. 两个测试用户分别登录，各自看到并继续自己的对话；互相读取、修改、删除会话、记忆和附件均失败。
2. 错误的 state、PKCE、回调地址、audience、过期或撤销的令牌均被拒绝；其他产品的 Friend ID 令牌不能调用 App API。
3. 新用户的提示词和回复中不出现旧 Day1 数据；缺少认证或存储配置时拒绝服务。
4. 原有 Live、News 等网页登录和旧 Day1 App 回归正常。
5. 先在隔离环境测试，备份三个相关数据库和配置后再部署。保留旧接口，出现问题时关闭新接口即可回滚。最后在 Mac 编译并在 iPhone 上验收。

## 7. 工作量估算

预计 **6–8 个工作日**，单人完成后端和 iOS 基本接入：
- Friend ID 原生客户端、scope、刷新与撤销：1.5–2 天。
- 统一 API 身份与工作区：1 天。
- Day1 租户数据库、对话接口和限额：2–3 天。
- iOS 登录与文字对话：1 天。
- 隔离测试、回归和真机联调：1 天。

若首版只做本机隔离环境中的登录和文字对话，约 4–5 个工作日。团队空间、完整账号删除、语音附件和后台通话另计。
