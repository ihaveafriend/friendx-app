# FriendX 官网 App 接手评估

检查时间：2026-12-30 约 17:24–17:27（新加坡时间）。本轮只做只读排查，VPS 上仅新增本接手文档；未改代码、配置、服务或界面。

## 结论

要接手的是 **FriendX 一站式手机 App**：把整个 FriendX 官网已有产品收进一个 App，共用现有后端、账户和内容。当前是 V3 候选版，**尚未部署、未编译、未发布**。依赖的官网、产品目录和新闻服务在线正常，但五个主入口中只有 News 能用。

## 识别依据与其他候选

| 候选 | 依据 | 判断 |
|---|---|---|
| FriendX 一站式 App | 今天 17:08 生成的交接包 `/home/box/friendx-app-handoff-20261230/` 明确写明：老板今天 17:05 要求停止原方 App 开发，把全部源码和需求归档到公司 VPS，交给其指定的原负责人接手。产品定义就是封装整个官网。 | **确定目标** |
| Friend Day1 | 官网主推的原生 iOS AI 教练，官网标注 v0.5.1 TestFlight。后端 `/opt/friend-day1/backend`，systemd `friend-day1`，端口 3920，运行中。 | 独立产品；是官网 App 要接入的默认对话入口 |
| Friend Voice | 官网展示的 iOS 语音输入法，官网标注 TestFlight 内测即将开启。代码 `/opt/friend-voice`，接口服务 `friend-voice-api` 运行中；介绍页 `https://voice.friendx.top/` 返回 200。 | 独立产品 |
| Friend Drive | 官网介绍为手机优先的自托管网页相册，代码 `/opt/frienddrive`。 | 独立网页产品 |
| FriendX 官网本身 | `/opt/friend-web`，`https://friendx.top/` 返回 200。首页只提到 Day1 和 Voice 的 TestFlight，没有 FriendX 统一 App 的下载或安装入口。 | App 封装的对象，不是 App 本身 |

## 维护人与最近变更

- 最后维护并交接：交接文档署名 **小Dot #29**，日期为今天（2026-12-30）。文档写明原开发方已停止开发。Live 生产另由「备CTO」负责，后续只联调，不擅自改 Live。
- 项目没有 Git 历史，以下时间依据文件修改时间和文档：
  - 14:16–14:25：生成 iOS、PWA、预览和统一 API 候选。
  - 14:22：保留初版压缩包 `FriendX-App-Source-Candidate.zip`，与当前文件有 9 处不同，属于旧版本。
  - 14:25：生成 V3 压缩包 `FriendX-App-V3-Source-Candidate.zip`，其内容与当前文件一致。
  - 15:29 之后：补充免触、静音保持、贴耳防误触、锁屏和后台双向语音需求，尚未实现。
  - 17:08：冻结交接快照。

## 代码与完整性

- 交接基线：`/home/box/friendx-app-handoff-20261230/`。同目录旁有完整包 `/home/box/friendx-app-handoff-20261230.zip`。
  - `00-交接入口.md`、`01-完整需求.md`、`02-现状与验收.md`。
- 原工作目录：
  - `/home/box/friendx-app-wrapper/`：iOS 客户端、PWA、预览、测试。
  - `/home/box/friendx-app-api-candidate/`：统一 API 候选。
- 已校验：`SHA256SUMS` 87/87 通过；两个原工作目录与交接快照完全一致；外部 ZIP 未损坏，88 个文件与快照一致。本文件不在原校验清单内。
- 最新设计参考：`friendx-app-wrapper/preview/FriendX-App-V3-Day1-390.png`、`FriendX-App-V3-Menu-390.png`。白底、紧凑布局、左侧完整产品菜单、底部悬浮半透明五图标栏。后续保持这一设计，未经确认不改整体视觉。

## 技术栈、构建与部署

- iOS：SwiftUI + WKWebView，Swift 5，最低 iOS 16，仅 iPhone。工程 `friendx-app-wrapper/ios/FriendX.xcodeproj`。版本 0.1（build 1），候选 Bundle ID `top.friendx.wrapper`，文档称尚未注册。
- 构建：需在 Mac 上用 Xcode。未签名模拟器构建命令：
  ```sh
  xcodebuild -project ios/FriendX.xcodeproj -scheme FriendX -sdk iphonesimulator -configuration Debug CODE_SIGNING_ALLOWED=NO build
  ```
  VPS 是 Linux，没有 Xcode；尚未编译、签名，没有 IPA，也没有 TestFlight 或 App Store 版本。
- PWA：`friendx-app-wrapper/pwa/app/`，静态 HTML/CSS/JS。计划部署到同域 `https://friendx.top/app/`。manifest 的 `start_url` 为 `/#day1`，没有 service worker。`preview.html` 仅供评审，不应部署。
- 统一 API：Node.js 原生 HTTP 服务（VPS Node v24.24.0），`friendx-app-api-candidate/server.mjs`，附 OpenAPI 3.1 文档。文档中的本地启动方式为 `node server.mjs 14003`，只绑定 `127.0.0.1`。
- 测试：API 目录下 `node test_api.mjs`、`node test_real_public.mjs`；客户端 `tests/static_checks.py`、`tests/browser_snapshots.cjs`。本次没有启动服务或运行会写入文件的测试。
- 没有正式部署流程、systemd 服务或 Nginx 配置关联到这个 App。VPS 未安装或未运行 pm2。

## 运行与线上状态

| 检查项 | 结果 |
|---|---|
| App / 统一 API 进程、端口 | 无运行进程；14003 未监听 |
| `https://friendx.top/app/`、`/app/manifest.webmanifest` | 404 |
| `app.friendx.top`、`api.friendx.top` | 无 DNS 解析；App 没有正式域名 |
| `https://friendx.top/` | 200 |
| `https://friendx.top/agent/catalog.json` | 200，19 项，仍缺 Friend Model |
| `https://news.friendx.top/`、`/feed` | 200；当前 18 条新闻、3 条 statements、10 条 radar |
| `https://id.friendx.top/.well-known/openid-configuration` | 200 |
| `https://day1.friendx.top/` | 404；同域 `/health` 返回 200 |
| `https://day1.friendx.top/api/tasks`（未登录） | 401 |
| `https://live.friendx.top/` | 308 跳转到 `/live/`，最终 200 |

本次直接调用 API 候选代码中的数据规范化函数读取线上公开数据，目录和新闻都能正常解析，说明公开数据源目前与候选 API 兼容。

## Git 与 GitHub

- 交接包和两个原工作目录都不是 Git 仓库，没有远程地址。
- 检查了 GitHub `ihaveafriend` 下可见的 31 个公开和私有仓库，没有名为 FriendX App 的仓库。代码搜索未找到该 App 的 Bundle ID。今天有推送的只有 `friendx-free`、`friend-skill`、`friend-day1`。因此判断 **App 代码目前只存在于 VPS 和交接压缩包中**，但本地未逐个比对所有仓库的所有分支。
- 对比：Day1 和 Voice 已有 GitHub 仓库 `ihaveafriend/friend-day1`、`ihaveafriend/friend-voice`。

## 功能缺口

1. **Day1**：需求是打开就进入真实对话。当前显示「Day1 对话待接入」，输入框不可用。
2. **News**：已连接真实的 `https://news.friendx.top/`。
3. **Ideas、Tasks、Agents**：三个入口均禁用，缺少按用户授权的正式数据接口。
4. **菜单**：左侧动态目录可用。预览菜单 20 项，会临时从官网首页补上 Model；原生菜单只读官方目录，缺少 Model，但保留「官网全部产品」入口。
5. **身份与隐私**：统一 API 的认证、成员关系和私有数据适配器都未配置。私有接口默认拒绝，Day1 对话固定返回 503。尚未实现 Friend ID 的 OAuth PKCE 登录。
6. **通话**：免触通话、静音保持、贴耳防误触、锁屏和后台双向语音均未实现。`Info.plist` 没有后台音频配置。
7. **上架**：账户删除、推送、真机权限与前后台恢复、苹果审核均未完成。纯网页封装有被苹果按 4.2 最低功能要求拒绝的风险。

## 日志（过去 24 小时）

- App 本身没有部署，因此没有 App 运行日志。
- Day1：6 条错误相关日志，分别在 12-29 20:05、12-29 21:05、12-30 10:05、12-30 15:05（2 条，含一次重试）、12-30 17:05，均为 Gemini 返回 503 导致的模型调用失败。
- News、Friend ID、Nginx 的 systemd 日志未发现匹配的错误；Live 和 Voice API 在 systemd journal 中没有记录，不能据此断定这两个服务无错误。
- Nginx access.log：全站 1 次 500。error.log：71 条 error、1 条 alert，其中 friendx.top 缺失文件 56 条；Live 有 3 条上游连接中断（14:08、16:57 两次）。今天 11:16 有一条 Friend Model 介绍页路径类似重复拼接 `index.htmlindex.html` 的日志，与本 App 无直接关系。

## 密钥与敏感信息

- 扫描了交接包、两个原工作目录及其中和外部的 ZIP 压缩包，未发现真实密钥、密码或所有者个人信息。
- `friendx-app-api-candidate/test_api.mjs` 第 20 行有一个疑似测试用的令牌字面量（原目录、交接目录和 ZIP 中各有一份），未发现其被用于生产。
- 依赖的 Day1 后端有明文凭据文件 `/opt/friend-day1/backend/.env`，权限 600，属于 box。该文件不在 App 包内，不能放进 App。
- API 候选文件权限为 600。客户端目录对其他用户可读，但上级目录 `/home/box` 权限为 750，普通其他用户无法进入。

## 主要风险（按优先级）

1. **核心功能不可用**：默认的 Day1 对话以及 Ideas、Tasks、Agents 都未接通，不能作为可用产品发布。
2. **多用户数据隔离**：Day1 现有后端使用单一全局令牌，对话、记忆和任务使用全局存储。当前运行进程已配置该令牌，匿名读取任务返回 401；但 `/opt/friend-day1/backend/app/auth.py` 在令牌为空时会直接放行。不能把这个后端或老板的令牌直接接给 App 用户。
3. **只有 VPS 上的文件拷贝，没有版本控制**：未纳入 Git，也未发现推送到 GitHub，后续多人修改容易丢失或覆盖。
4. **无法在 VPS 编译和真机验收**：需要 Mac 编译和 iPhone 验证；WebView 内不支持 Google 登录，跳到系统浏览器后登录状态不一定同步回 App。另有苹果审核风险。
5. **客户端与 API 尚未打通，公开目录不完整**：原生 iOS 代码直接请求官网目录和网页，还没有调用统一 API。官方目录仍缺 Friend Model。PWA 启动页指向 Day1 介绍页。反向代理部署前还需配置可信代理限流。
6. **依赖服务偶发故障**：Day1 过去 24 小时出现多次上游模型 503。

## 建议的接手顺序

1. 以今天 17:08 的交接快照为基线，保留冻结副本，另建工作副本并纳入 Git，做一份 VPS 以外的备份。上传 GitHub 前先确定仓库可见性，不改动现有仓库的公开设置。
2. 先定并实现 Friend ID 登录和按用户、工作区隔离的数据接口，优先接通真实 Day1 文字、语音和附件对话；同时修正 Day1 空令牌放行的问题，不开放旧的全局存储。
3. 由官网目录维护方补齐 Friend Model 等缺失产品。再依次接 Ideas、Tasks、Agents 的真实授权数据，并把原生客户端接到统一 API。
4. 与 Live 维护方联调后台通话，不改动 Live 生产服务，除非另行协调。
5. 尽早在 Mac 上做一次未签名编译，用两个不同用户验证隔离，再在 iPhone 真机验收。发布、签名和付费操作另行确认。

## 产品要求摘要

完整要求以交接包 `01-完整需求.md` 为准：面向普通用户和 Agent；与网页共用真实后端；五个入口顺序为 Day1、News、Ideas、Tasks、Agents；左侧菜单使用官网唯一的动态产品目录；使用 Friend ID，个人与团队工作区隔离；禁止伪造业务数据或共享老板凭据；PWA 只是预览，最终验收以真实用户和 iPhone 真机为准。
