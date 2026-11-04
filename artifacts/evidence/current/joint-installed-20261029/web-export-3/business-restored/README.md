# Generated React Web

固定 React 19.3.0 / TS 6.0.3 / Vite 8.3.4。首次安装运行 pnpm install（无 lifecycle 安装脚本）；pnpm build 校验类型和生产构建，pnpm dev 启动本机。接口位于 src/generated/model.ts；API 使用真实 fetch，没有模拟服务。没有接口配置的设计仅运行本地状态。

节点按稳定 ID 保存到 src/generated/nodes；可在生成 JSX 之外添加业务代码。再次应用须审核差异；同属性手改、复杂表达式或结构冲突阻止覆盖。请保留 .everyonecode/web-codegen.json 基线和生成日志，失败后在桌面设计模型入口读取/恢复。
