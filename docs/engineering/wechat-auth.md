# 微信网站应用登录与绑定（T010）

Windows 桌面采用浏览器中的微信**网站应用**扫码授权；桌面登录接入由 T011 负责。此处的可运行入口是平台门户中的“微信登录与绑定”。服务端使用微信自身的 `qrconnect`、`sns/oauth2/access_token` 与 `sns/userinfo` 协议，不套用 Google/GitHub 的参数。

## 准备与运行

1. 准备已审核的微信开放平台网站应用、已登记的授权回调域与测试者控制的微信身份。AppSecret 只注入平台 API 进程或私有 `.env`，不得写入源码、报告或截图。
2. 配置 `PLATFORM_DATABASE_URL`（已授权的独立 PostgreSQL 18.6），以及 `.env.example` 的 `WECHAT_APP_ID`、`WECHAT_APP_SECRET`、`WECHAT_REDIRECT_URI`、`WECHAT_EMBEDDED_HREF`。后两者必须使用 HTTPS。回调地址使用门户同一 origin 的 `/auth/wechat/callback`；将反向代理配置为该路径返回门户 `index.html`，`/api/*` 转发平台 API。
3. `pnpm build` 后，向迁移进程注入数据库连接，执行 `pnpm migrate:platform`。CLI 会依次验证并提交账户 v1、邮箱 v2、OAuth v3、微信 v4/v5 及独立目录/账本/网关迁移；不得手改历史 checksum。迁移过程不会因启动 API 而自动执行。
4. `pnpm dev:platform` 打开门户。创建微信授权事务，点击“打开微信授权页面”，在浏览器扫码。微信回调页只把 `code/state` 通过同一 origin、以随机 state 命名的 BroadcastChannel 交回原页面，不依赖跨站导航后仍然存在 `window.opener`。查询参数立即从地址栏移除，不写入浏览器存储。
5. 原窗口展示注册/登录结果和用户 ID。“查看微信绑定”读取当前 Bearer 对应的实际绑定；唯一登录方式不能解除。“绑定其他微信到当前账户”会把这次授权的微信身份绑定到当前账户；已有他户归属时返回 409，不合并或夺取身份。桌面多种登录统一与本地身份切换仍属 T011。

生产反向代理及访问日志必须过滤回调路径的查询参数，避免记录授权码和 state。门户已有 `no-referrer` 设置。不要给回调页附加第三方分析脚本。跨设备或不同 origin 打开的回调不能通过此浏览器通道返回，应回到原窗口重新发起；高级入口可填写同一次授权实际返回的 `code/state`，本地与服务端均核验 state。

## 状态、失败与恢复

| 状态 | 含义与操作 |
| --- | --- |
| pending | 等待扫码，可查询或取消；10 分钟到期后重新发起。 |
| exchanging | 已持久化交换意图，随后才调用微信。若 API 中断，保留记录、查询状态并重新授权；不能重放旧 code。 |
| consumed | 平台已处理该授权；浏览器没有拿到会话时重新登录。状态查询不会返回或补发 token。 |
| expired / cancelled | 授权已结束，重新发起。 |
| conflict | 微信身份归属另一账户，使用原账户登录或先从原账户解绑。 |
| failed | 配置、登录态或重放检查失败，检查错误提示后重新发起。 |
| unknown | 上游结果未知，保留事务与审计；查询后重新授权，禁止重试旧 code。 |

同一 code 的指纹在数据库里串行认领，重复请求、另一事务或服务重建不会再次交换。code 和 state 不以明文持久化；只有指纹、事务状态、身份观察和结构化审计。取消等待仅取消页面等待，不能撤销已经发出的远程请求；迟到的会话不会写回页面。

绑定发起会话在认领和落库前均须有效；注销、过期或旧版本未记录 session 的绑定事务拒绝继续，重新登录授权即可。运行中的远程交换不占用数据库连接或事务锁。数据库故障时保留 `exchanging`，不猜测远程结果。

v5 保留 v4 的原始 checksum 与观察记录，把 `union_id` 从复合主键的隐式 NOT NULL 改为允许 NULL 的去重约束，支持微信只返回 openid 的情况。其他账户/邮箱/OAuth 迁移读取器使用同一已知历史链。回退前保存数据库原生备份；旧二进制会拒绝 v5，不删除历史行、不执行破坏性降级。

## 验证与真实环境验收

`pnpm verify:task -- T010` 执行静态、类型、构建、原生 PostgreSQL/HTTP/协议检查、实际 Edge 门户与前置 UI 回归。每轮写入独立 `artifacts/evidence/T010/run-*`，可设置 `EVERYONECODE_TASK_EVIDENCE_DIR` 指定目录；不会覆盖此前证据。数据库验证使用 `PLATFORM_TEST_POSTGRES_BIN` 或已缓存的固定原生 SDK，不用内存 SQL 替代。`--strict-external` 在外部验收未完成时退出 2；本地检查失败退出 1。

自动化中的微信 HTTPS 传输替身只验证协议、并发与异常处理。其成功不代表真实微信登录成功，当前本机未配置网站应用，真实注册/再次登录为 **not_run**。

获得应用与测试身份后，使用实际 HTTPS 门户完成：首次注册即 active、再次授权复用相同用户、绑定/冲突/唯一方式保护、取消/过期/重放拒绝。保存脱敏的请求 ID、事务状态、用户 ID 对照、实际操作截图；不要保存 code/state、AppSecret、上游 token 或平台访问/刷新 token。全部任务卡验收通过后才能将 T010 改为 done。T045／T066 按 windows-web-android-v1 当前纳入独立子项与有效证据验收，真实微信授权仍必验；Apple 专属项单独暂停，不计本次阻塞也不记 passed。

协议参考为[微信开放平台网站应用登录文档](https://developers.weixin.qq.com/doc/oplatform/Website_App/WeChat_Login/Wechat_Login.html)。2026-10-25 本轮工具访问该官方页面失败，未用第三方文章替代官方协议确认；沿用已有官方端点实现与协议验证，真实目标应用的资格、授权和回调配置仍待实际核验。
