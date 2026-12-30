# FriendX App API v1 · 统一接口候选
本机候选可运行且已实测真实公开数据源。**未部署公网，无正式 API 域名。**

## 已可用
- APP 默认 Day1 对话界面（后台未授权时显示明确状态，不跳官网介绍，不凭空答复）。底栏 News、Ideas、Tasks、Agents；完整产品目录在菜单中。
- 一个 REST/OpenAPI 入口，所有用户及第三方 Agent 能使用公共目录和 News。产品身份用 Friend ID 和独立工作区成员关系；各产品独立数据库，不复制公司数据。
- GET /v1/catalog ⇢ https://friendx.top/agent/catalog.json ，实际200，19项，v1.0.2。
- GET /v1/news ⇢ https://news.friendx.top/feed ，未登录200，今日18新闻/3 statements/10 radar。
- GET /openapi.json、GET /v1/capabilities 公开，公共 CORS 任意来源，不支持凭据cookie。官网首页确有 Friend Model 链接，但目录源未列该产品；应由目录维护人补齐源头，不在App硬编码另一份目录。
- 公开源30秒缓存，严格白名单输出字段和源地址/读取时间。上游不可用/结构非法返回502，不编造数据；不返回News的csrf、编辑身份、阅读历史、内部字段。
- 私有契约：GET /v1/workspaces/{workspaceId}/{day1|ideas|tasks|agents} 对应 day1:read 等scope；POST /v1/workspaces/{workspaceId}/day1/chat/stream 对应 day1:chat。无token 401，绑定缺失503，无scope/成员权限403。合法用户也不得看别人private data。Day1 chat硬503，不向原Advisor发送推理。

## Day1 真实现状与最小接入
现有 FastAPI POST /api/advisor/chat、POST /api/advisor/chat/stream（SSE进度+done），Nginx配置把day1域名相关路由指向本机3920。只核验源码，不登录、不读存储。
1. app/auth.py 检查全局静态 friend_day1_api_token；未配置token时直接允许访问，默认必须改为拒绝。未检查实际私有token/环境，不能断言在线配置状态。
2. run_advisor_chat 使用全局 get_agent_store()，读取active memories、knowledge、intel，并可能自动写memory和小任务，未证明按immutable sub/workspace隔离。旧Tasks get_task_source()面向全局老板表格，禁止App代理读取。不能把公司token放进App或用shared token冒充多租户会话。
3. 先补真实授权存储：每次Advisor必须从可信API access token及服务端成员关系提取issuer/sub/workspace，memory/task/knowledge/会话读写按同一workspace+owner隔离，显式共享须ACL和角色；个人默认不共享。旧数据保持独立，仅owner经验证可授权迁移。禁用空token放行及全局回退store。Ideas 尚无经核可授权源；Tasks不读老板Sheet；Agents不公开员工状态和私有指令；各产品做好用户级的真实读取接口再绑定。
4. 新SSE chat门面客户端只传messages，不自报身份/权限、provider/secret；门面验证scope、当前成员、会话权限、模型资格、余额/预算、并发及长度后，用独立最小权限服务凭据调用Day1新租户接口，后端再次验证；继续使用已审SSE progress/done/error，过滤异常/提示词/密钥。断开要取消任务，所有写入按用户空间，失败不虚构回答。

## 正式身份 / API key
- OAuth Authorization Code + PKCE S256；原生APP走系统浏览器及受控回跳，公开客户端无内置client_secret。API消费access token而非ID token，精确issuer=https://id.friendx.top、audience=friendx-app-api，验证签名/JWKS/算法allowlist/exp/iat/nbf/scope/撤销；若现有Friend ID不能签该受众/范围，先审正式客户端与授权服务，不能冒用别产品token。opaque token须正式introspection及活跃状态检验。
- 第三方Agent/API key由用户主动授权workspace、最小scope、到期与额度；高熵只展示一次，后端存不可逆digest+前缀+元数据，立即撤销、轮换、限流、审计。密钥不写日志/浏览器storage/App源码/共享表格。候选未真实生成key或注册身份。
- 可信authenticate和getMembership缺一不可，每次独立服务端成员核验；不信客户端x-user/x-role/x-workspace或query token，不用cookie跨站共享。数据适配器接精确subject/workspace/role/scope；发现跨workspace返回拒绝整个响应502，私人数据仅本人，显式共享只向允许角色。原生或同源访问无跨域障碍，私人跨站仅HTTPS登记origin。
- 短TTL、成员/角色撤销，日志不记凭据/提示/个人ID。候选120次/分钟每连接来源IP、认证主体40次/分钟、公开源30秒缓存且合并并发读取。部署到反代后配置可信代理限流策略；当前不信客户端X-Forwarded-For，代理可能共享一个IP。真实chat还需每用户/空间预算硬闸与并发、长度限制，超额关闭。
- 不改变任何现有产品/ID/DNS。正式独立API地址/服务/TLS待审批与验收。

## 开发与验收
启动 node server.mjs 14003 ，只绑定127.0.0.1，默认无身份/数据适配器。openapi.json 为OpenAPI 3.1契约。app-example.mjs 为接入示例（App根tab Day1、公共目录/News、授权私有读取以及真实聊天未配置时明确失败；不生成假对话）。
运行 node test_api.mjs 和 node test_real_public.mjs 。已在真实公司VPS随机localhost端口通过16/16假数据/假身份隔离测试：公共响应白名单、非匿名源拒绝、上游故障、OpenAPI、scope/角色/空间负测、跨workspace返回整体拒绝、伪造头拒绝、429、Day1 chat禁用。另经候选实际向两个公开源GET成功，目录19，News18/3/10，OpenAPI 200，未授权的私有/Day1 chat 401。未访问真实私有数据、未添加账号/凭据、无真实模型调用。
