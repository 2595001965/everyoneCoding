# 桌面账户与本地身份（T011）

> 当前范围 windows-web-android-v1（2026-10-26）以[发布范围](../releases/windows-web-android-scope.md)及[机器清单](../releases/windows-web-android-scope.json)为准。下文保留原模块契约、格式和历史验证机制；旧“三端同期／全部前置 done”门槛由当前独立验收子项与有效证据替代。Apple 专属执行暂停且后台拒绝，原资料与证据可读／导出保留；所有非 Apple 和共享逻辑完整验收。

桌面与网站复用 T007～T010 的 PlatformAccount / PlatformSession 及真实 PostgreSQL 账户服务。邮件与 Google/GitHub/微信授权并入同一账户，绑定证明、冲突、最后一种有效登录方式由平台判定。相同邮箱不会自动合并账户。

## 启动与操作

1. 使用现有平台配置准备授权测试库，执行 `pnpm build`、`pnpm migrate:platform`、`pnpm dev:platform`。
2. 桌面环境设置 `EVERYONECODE_PLATFORM_API_URL`、`EVERYONECODE_PORTAL_URL` 为 origin；线上必须 HTTPS，本机开发允许 loopback HTTP。`EVERYONECODE_LOCAL_MODE=enabled` 为默认，`disabled` 要求登录后才能进行资料操作。配置错误、断网、缺凭据不会把本地独立模式变成登录门禁。
3. 三家供应商的固定 redirect URI 设置为门户 origin + `/auth/desktop`。服务端保管 client_secret/AppSecret。打开 `pnpm dev:desktop` → **账户设置**；邮箱可登录、注册/重发/恢复；邮件链接可以在网站验证后再回桌面登录，也可在桌面填写自己的邮件验证凭据。
4. 第三方登录或绑定打开系统浏览器，完成后自动返回；等待可取消，失败/过期重新发起。需要先登录才能绑定。读取登录方式后可解绑，服务端事务拒绝删除唯一有效方式。
5. 登录后选择“使用独立账户资料”，或审阅清单后“确认清单并迁移本地身份”。迁移改变现有身份的账户归属，项目 ID、源码目录、历史、五类记忆与密钥引用保留；此后需要该账户登录访问。不会上传或自动合并另一身份。已有独立资料的账户要合并第二个本地身份时，使用现有公开导出/恢复流程。

## 边界、持久化和失败

- `packages/identity` 复用已有 identity 的 mode/accountId，不建立第二套对象 ID。账户键固定到 API origin + tenantId + userId。迁移清单含所有当前及归档对象和项目，最多 5000 个对象；超限拒绝部分清单。清单指纹包含版本和各 scope revision，SQLite 写事务内再次核对后更新归属。
- `AuthHost` 仅在主进程使用 SecretVault 和 Electron 44.7.0 safeStorage。refresh/access token 加密存于 `userData/secrets/accounts`，指针位于 `userData/auth/session.json`。renderer 收到严格校验的账户摘要，不收到会话 token、上游 secret 或浏览器授权 state。邮件密码和验证凭据只经受控 IPC/HTTPS 提交，不写资料、导出或日志。
- 系统浏览器先到门户固定落地页，在同一标签的 sessionStorage 保存一次性返回地址/state（10 分钟），随后进入官方授权地址；回调匹配后清除 URL 和存储，把本页 referrer 策略设为仅 origin（避免 Chromium 的 Origin:null），通过 HTML form POST 把 code/state 送到桌面已经绑定的 `127.0.0.1` 随机端口和 256 位随机路径。主进程验证 Host、Origin、state、字段/长度，再关闭监听并调用既有服务端交换接口。回调不返回会话 token；来源错误不能消耗事务。关闭、取消和过期均关闭监听。浏览器未返回/浏览器进程重启时重新发起。
- 账户切换/退出重新加载所有本应用窗口，清除旧预览、调用订阅和窗口会话缓存；后台任务继续保留原身份记录，不把旧任务转给新账户。其他窗口的未保存草稿须先保存，手工账户切换有原生提示。同一身份的正常刷新保持窗口和草稿；后台轮换不弹出确认。
- 本地存储 worker 检查授权身份，拒绝 renderer 直接选择未登录平台身份；身份下拉也过滤未授权账户。失效 token 的账户操作撤回到本地身份；access token 到期后数据 IPC 拒绝，账户面板自动刷新。服务端撤销可在下一次账户校验或 token 到期时被发现。
- 刷新前持久移除旧指针，然后轮换并保存新密文。崩溃、取消、失联或丢失响应时重新登录，不重放旧 refresh token。重启默认进入本地身份，通过“刷新或恢复已保存登录”显式恢复。退出先移除本机凭据并切回本地，再请求服务器撤销；断网时明确显示远端结果未知。
- 数据库归属更新与安全文件系统保存不构成一个原子事务。归属已更新而加密文件/指针写入失败时，原数据与历史仍在；修复系统凭据/目录权限后使用同一账户重新登录即可恢复访问。加密孤立文件可保留，不自动复用或恢复未知刷新结果。

safeStorage 使用本机操作系统保护；Windows 同一系统用户下的其他应用不属于此隔离边界。[Electron safeStorage](https://www.electronjs.org/docs/latest/api/safe-storage)、[IPC 与远程内容安全建议](https://www.electronjs.org/docs/latest/tutorial/security)。沿用锁定的 44.7.0 API，没有为本任务升级 Electron。

## 验证与尚未通过项

`pnpm verify:task -- T011` 执行静态检查、构建、真实 PostgreSQL/SQLite/HTTP、Electron 与 Edge 界面验收及前置契约回归。`--strict-external` 在缺真实外部证明时退出 2。协议测试会明确标注邮件/供应商模拟边界，不能代替真实 SMTP 投递、Google/GitHub/微信身份授权。当前外部手工验收仍需逐家完成首次/重复登录、绑定冲突、取消和回调异常，并保存脱敏请求 ID、运行环境和截图。

继承 T008～T010 的真实邮件和第三方应用/测试身份缺失；其他模块既有的真实模型端点、远程 macOS/Xcode/iOS/签名、Git 远端推送、Windows 安装/更新、导入工具真实版本样本及部署/恢复等外部待验项仍由对应任务记录。三端同期首发、T045/T066 所有前置 done 的门槛保持。
