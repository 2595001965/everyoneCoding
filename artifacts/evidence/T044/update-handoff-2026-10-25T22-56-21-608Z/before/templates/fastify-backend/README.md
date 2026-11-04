# 独立项目业务后端参考

固定 Node 24.21.0 / Fastify 5.12.5。`pnpm install --frozen-lockfile` 后可运行 `pnpm --filter @everyonecode/template-fastify-backend start`，真实健康检查是 `GET http://127.0.0.1:3100/health/live`。这只是可运行的基础服务，不表示业务接口已生成或验收。

实施引擎按已确认技术方案和业务规则生成项目自己的路由、服务、数据访问、React/Dart 绑定及测试；不得将健康检查当成业务功能。可参考 `createBusinessServer({register,origins})` 注册实际路由，使用独立路径 `openRepository(path)` 持久化业务 JSON。SQLite 仓库提供真实创建、读取、列表、版本 CAS 更新及关闭；不连接 EveryoneCode 的平台账户或余额数据库。数据库父目录由项目运行配置创建，秘密不进生成文件。

默认仅监听回环地址，浏览器 Origin 必须通过 `origins` 或 `BUSINESS_ALLOWED_ORIGINS` 明确允许。移动端需配置能访问的实际后端地址、网络权限与开发证书/HTTP策略；Android 和 iOS 分别原生验证。部署监听地址、认证与生产数据库由该项目确认的技术方案决定。未知规则先提问，不能把内存数组、固定返回值、跳过验证或 Web 运行当作三端真实联调。
